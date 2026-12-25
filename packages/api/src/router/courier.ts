import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "@opendash/db";
import {
  coop,
  courierProfile,
  delivery,
  deliveryOffer,
  MAPS_APPS,
  message,
  orderEvent,
  VEHICLES,
} from "@opendash/db/schema";
import {
  DOOR_WAIT_MINUTES,
  DRIVER_FAIL_REASONS,
  estimateTrip,
  straightLineMiles,
} from "@opendash/validators";

import type { Db, DbOrTx } from "../lib/db";
import { requireCourier } from "../lib/access";
import { doorWait, doorWaitUntil } from "../lib/door";
import {
  assignCourierLedger,
  completeDelivery,
  failDelivery,
  moveDelivery,
  moveOrder,
} from "../lib/flow";
import {
  activeDelivery,
  advanceMatching,
  claimDelivery,
} from "../lib/matching";
import { driverRatings } from "../lib/ratings";
import { driverPaused, freeDriver, operatorContact } from "../lib/standing";
import { dayLabel, startOfDay } from "../lib/time";
import { roleProcedure } from "../trpc";

async function setCourierState(
  db: DbOrTx,
  userId: string,
  state: "offline" | "available" | "busy",
) {
  await db
    .update(courierProfile)
    .set({ state, lastSeenAt: new Date() })
    .where(eq(courierProfile.userId, userId));
}

type Job = typeof delivery.$inferSelect & {
  order?: { status: string; estimatedReadyAt: Date | null } | null;
};

/** A driver's position older than this says nothing about where they are. */
const POSITION_FRESH_MS = 10 * 60 * 1000;

/** How far this driver is from places, by road, going by their last position. */
async function distanceFrom(db: Db, userId: string) {
  const p = await db.query.courierProfile.findFirst({
    where: eq(courierProfile.userId, userId),
    with: { coop: true },
  });
  const fresh =
    p?.lastSeenAt != null &&
    Date.now() - p.lastSeenAt.getTime() <= POSITION_FRESH_MS;
  return (to: { lat: number | null; lng: number | null }) => {
    if (!p || !fresh) return null;
    const miles = straightLineMiles({ lat: p.lastLat, lng: p.lastLng }, to);
    return miles == null ? null : estimateTrip(miles, p.coop).miles;
  };
}

/**
 * Everything a driver is shown before deciding: pay, tip, both addresses,
 * the distance and the time. New York City requires all of it up front.
 */
function describeJob(
  d: Job,
  milesTo: Awaited<ReturnType<typeof distanceFrom>>,
) {
  return {
    id: d.id,
    pickupName: d.pickupName,
    pickupLine1: d.pickupLine1,
    pickupCity: d.pickupCity,
    dropoffLine1: d.dropoffLine1,
    dropoffLine2: d.dropoffLine2,
    dropoffCity: d.dropoffCity,
    /** From this driver to the restaurant, or null when that isn't known. */
    pickupMiles: milesTo({ lat: d.pickupLat, lng: d.pickupLng }),
    /** Where both stops are on the map. */
    pickupPoint: { lat: d.pickupLat, lng: d.pickupLng },
    dropoffPoint: { lat: d.dropoffLat, lng: d.dropoffLng },
    miles: d.tripMiles,
    minutes: d.tripMinutes,
    basePayCents: d.basePayCents,
    tipCents: d.tipCents,
    payCents: d.courierPayCents,
    orderStatus: d.order?.status ?? null,
    estimatedReadyAt: d.order?.estimatedReadyAt ?? null,
    createdAt: d.createdAt,
  };
}

/** When a trip was over, whether or not the food arrived. */
const endedAt = sql`coalesce(${delivery.deliveredAt}, ${delivery.failedAt})`;

/** This driver's trips that paid something, delivered or not. */
function paidTrips(courierId: string, since: Date) {
  return and(
    eq(delivery.courierId, courierId),
    or(
      and(eq(delivery.status, "delivered"), gte(delivery.deliveredAt, since)),
      and(
        eq(delivery.status, "failed"),
        gt(delivery.courierPayCents, 0),
        gte(delivery.failedAt, since),
      ),
    ),
  );
}

function totals(rows: (typeof delivery.$inferSelect)[], since: Date) {
  const mine = rows.filter(
    (d) => (d.deliveredAt ?? d.failedAt ?? d.createdAt) >= since,
  );
  return {
    payCents: mine.reduce((s, d) => s + d.basePayCents, 0),
    tipCents: mine.reduce((s, d) => s + d.tipCents, 0),
    deliveries: mine.filter((d) => d.status === "delivered").length,
  };
}

/**
 * The last delivery, when it ended in the past half hour other than by this
 * driver delivering it. Without this it would just vanish from their screen.
 */
async function justEnded(db: Db, me: string) {
  const since = new Date(Date.now() - 30 * 60 * 1000);
  const last = await db.query.delivery.findFirst({
    where: and(
      eq(delivery.courierId, me),
      inArray(delivery.status, ["delivered", "failed"]),
      or(gte(delivery.deliveredAt, since), gte(delivery.failedAt, since)),
    ),
    orderBy: desc(endedAt),
    with: { order: true },
  });
  if (!last?.order) return null;
  const event = await db.query.orderEvent.findFirst({
    where: and(
      eq(orderEvent.orderId, last.order.id),
      eq(orderEvent.subject, "order"),
      eq(orderEvent.toStatus, last.order.status),
    ),
    orderBy: desc(orderEvent.createdAt),
  });
  const byMe = event?.actorId === me;
  if (last.status === "delivered" && byMe) return null;
  return {
    id: last.id,
    orderNumber: last.order.number,
    outcome:
      last.status === "delivered"
        ? ("delivered" as const)
        : last.failReason === "order_cancelled"
          ? ("cancelled" as const)
          : ("failed" as const),
    byMe,
    reason: byMe ? null : (event?.note ?? null),
    payCents: last.courierPayCents,
  };
}

export const courierRouter = {
  /** The driver's home screen: their state, today's pay, an offer and open jobs. */
  home: roleProcedure.query(async ({ ctx }) => {
    const me = ctx.session.user.id;
    const courier = requireCourier(ctx.roles);
    const now = new Date();
    if (courier.state !== "offline") {
      await ctx.db
        .update(courierProfile)
        .set({ lastSeenAt: now })
        .where(eq(courierProfile.userId, me));
      await advanceMatching(ctx.db, courier.coopId);
    }

    const [doneToday, active, ended, offer, open, contact, milesTo] =
      await Promise.all([
        ctx.db.query.delivery.findMany({
          where: paidTrips(me, startOfDay()),
        }),
        activeDelivery(ctx.db, me),
        justEnded(ctx.db, me),
        courier.state === "available" && !courier.paused
          ? ctx.db.query.deliveryOffer.findFirst({
              where: and(
                eq(deliveryOffer.courierId, me),
                eq(deliveryOffer.status, "pending"),
                gte(deliveryOffer.expiresAt, now),
              ),
              with: { delivery: { with: { order: true } } },
            })
          : Promise.resolve(undefined),
        courier.state === "offline" || courier.paused
          ? Promise.resolve([])
          : ctx.db.query.delivery.findMany({
              where: and(
                eq(delivery.coopId, courier.coopId),
                eq(delivery.status, "open"),
                or(isNull(delivery.matchFrom), lte(delivery.matchFrom, now)),
                lte(delivery.openToAllAt, now),
              ),
              orderBy: asc(delivery.createdAt),
              with: { order: true },
            }),
        courier.paused ? operatorContact(ctx.db, courier.coopId) : null,
        distanceFrom(ctx.db, me),
      ]);

    return {
      state: courier.state,
      vehicle: courier.vehicle,
      coopName: courier.coopName,
      /** Set while the operator has suspended them, with how to get in touch. */
      paused: contact,
      today: {
        earnedCents: doneToday.reduce((s, d) => s + d.courierPayCents, 0),
        payCents: doneToday.reduce((s, d) => s + d.basePayCents, 0),
        tipCents: doneToday.reduce((s, d) => s + d.tipCents, 0),
        deliveries: doneToday.filter((d) => d.status === "delivered").length,
      },
      activeDeliveryId: active?.id ?? null,
      /** What happened to a delivery that ended without them delivering it. */
      ended: active ? null : ended,
      offer:
        offer?.delivery.status === "open"
          ? {
              offerId: offer.id,
              expiresAt: offer.expiresAt,
              offeredAt: offer.createdAt,
              /** Counted here, because a phone's own clock can be wrong. */
              secondsLeft: Math.max(
                0,
                Math.ceil((offer.expiresAt.getTime() - Date.now()) / 1000),
              ),
              ...describeJob(offer.delivery, milesTo),
            }
          : null,
      open: open
        .filter((d) => d.id !== offer?.deliveryId)
        .map((d) => describeJob(d, milesTo)),
    };
  }),

  setOnline: roleProcedure
    .input(z.object({ online: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const courier = requireCourier(ctx.roles);
      const me = ctx.session.user.id;
      if (input.online && courier.paused) {
        throw await driverPaused(ctx.db, courier.coopId);
      }
      const active = await activeDelivery(ctx.db, me);
      if (active && !input.online) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Finish or hand back your delivery before going offline.",
        });
      }
      await setCourierState(
        ctx.db,
        me,
        input.online ? (active ? "busy" : "available") : "offline",
      );
      if (!input.online) {
        // Pass any offer they were holding straight to the next driver.
        await ctx.db
          .update(deliveryOffer)
          .set({ status: "declined", respondedAt: new Date() })
          .where(
            and(
              eq(deliveryOffer.courierId, me),
              eq(deliveryOffer.status, "pending"),
            ),
          );
      }
      return { ok: true };
    }),

  /** Where the driver is, sent by the app while they are online. */
  setLocation: roleProcedure
    .input(
      z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireCourier(ctx.roles);
      await ctx.db
        .update(courierProfile)
        .set({ lastLat: input.lat, lastLng: input.lng, lastSeenAt: new Date() })
        .where(eq(courierProfile.userId, ctx.session.user.id));
      // Tells the phone whether to keep tracking in the background, so it
      // stops as soon as the delivery is over.
      const on = await activeDelivery(ctx.db, ctx.session.user.id);
      return { ok: true, onDelivery: !!on };
    }),

  /** The delivery this driver is on, with what they need at each stop. */
  active: roleProcedure.query(async ({ ctx }) => {
    requireCourier(ctx.roles);
    const me = ctx.session.user.id;
    const [d, profile] = await Promise.all([
      activeDelivery(ctx.db, me),
      ctx.db.query.courierProfile.findFirst({
        where: eq(courierProfile.userId, me),
      }),
    ]);
    if (!d) return null;
    const unread = d.orderId
      ? await ctx.db.query.message.findMany({
          columns: { id: true },
          where: and(
            eq(message.orderId, d.orderId),
            eq(message.senderRole, "customer"),
            isNull(message.readAt),
            // Not what was said to a driver before them.
            d.claimedAt ? gte(message.createdAt, d.claimedAt) : undefined,
          ),
        })
      : [];
    return {
      id: d.id,
      status: d.status,
      orderId: d.orderId,
      orderNumber: d.order?.number ?? null,
      orderStatus: d.order?.status ?? null,
      estimatedReadyAt: d.order?.estimatedReadyAt ?? null,
      /** Extra minutes the kitchen asked for, while it is still cooking. */
      delayMinutes:
        d.order?.status === "accepted" ? d.order.delayMinutes : null,
      /** The wait at the door for a customer who isn't answering. */
      doorWait: await doorWait(ctx.db, d),
      payCents: d.courierPayCents,
      basePayCents: d.basePayCents,
      tipCents: d.tipCents,
      miles: d.tripMiles,
      minutes: d.tripMinutes,
      mapsApp: profile?.mapsApp ?? "apple",
      vehicle: profile?.vehicle ?? null,
      unread: unread.length,
      /** Which messages those are, so the phone alerts once for each. */
      unreadIds: unread.map((m) => m.id),
      pickup: {
        name: d.pickupName,
        phone: d.pickupPhone,
        line1: d.pickupLine1,
        city: d.pickupCity,
        lat: d.pickupLat,
        lng: d.pickupLng,
        approximate: d.pickupApproximate,
      },
      dropoff: {
        name: d.dropoffName,
        phone: d.dropoffPhone,
        line1: d.dropoffLine1,
        line2: d.dropoffLine2,
        city: d.dropoffCity,
        notes: d.dropoffNotes,
        lat: d.dropoffLat,
        lng: d.dropoffLng,
        approximate: d.dropoffApproximate,
      },
      arrivedAt: d.arrivedAt,
      pickedUpAt: d.pickedUpAt,
      items: (d.order?.items ?? []).map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
        options: i.options.map((o) => o.name),
      })),
    };
  }),

  /** Answers an offer. Declining carries no penalty. */
  respondToOffer: roleProcedure
    .input(z.object({ offerId: z.uuid(), accept: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const courier = requireCourier(ctx.roles);
      const me = ctx.session.user.id;
      await ctx.db.transaction(async (tx) => {
        const offer = await tx.query.deliveryOffer.findFirst({
          where: and(
            eq(deliveryOffer.id, input.offerId),
            eq(deliveryOffer.courierId, me),
          ),
        });
        if (!offer) throw new TRPCError({ code: "NOT_FOUND" });
        if (!input.accept) {
          await tx
            .update(deliveryOffer)
            .set({ status: "declined", respondedAt: new Date() })
            .where(
              and(
                eq(deliveryOffer.id, offer.id),
                eq(deliveryOffer.status, "pending"),
              ),
            );
          return;
        }
        if (offer.status !== "pending" || offer.expiresAt < new Date()) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "This offer ran out of time.",
          });
        }
        await claimDelivery(tx, {
          deliveryId: offer.deliveryId,
          courierId: me,
          actorId: me,
        });
        await tx
          .update(deliveryOffer)
          .set({ status: "accepted" })
          .where(eq(deliveryOffer.id, offer.id));
      });
      if (!input.accept) await advanceMatching(ctx.db, courier.coopId);
      return { ok: true };
    }),

  /** Takes a delivery from the open list. First driver to press wins. */
  claim: roleProcedure
    .input(z.object({ deliveryId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const courier = requireCourier(ctx.roles);
      const me = ctx.session.user.id;
      if (courier.state === "offline") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Go online to take deliveries.",
        });
      }
      await ctx.db.transaction(async (tx) => {
        const job = await tx.query.delivery.findFirst({
          where: and(
            eq(delivery.id, input.deliveryId),
            eq(delivery.coopId, courier.coopId),
          ),
        });
        if (!job) throw new TRPCError({ code: "NOT_FOUND" });
        if (job.status !== "open") {
          throw new TRPCError({
            code: "CONFLICT",
            message: "Another driver already took this delivery.",
          });
        }
        if (job.openToAllAt == null || job.openToAllAt > new Date()) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "This delivery is being offered to another driver first.",
          });
        }
        await claimDelivery(tx, {
          deliveryId: job.id,
          courierId: me,
          actorId: me,
        });
      });
      return { ok: true };
    }),

  /** Hands a delivery back so another driver can be found. Only before pickup. */
  release: roleProcedure
    .input(
      z.object({
        deliveryId: z.uuid(),
        reason: z.string().trim().max(200).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireCourier(ctx.roles);
      const me = ctx.session.user.id;
      await ctx.db.transaction(async (tx) => {
        const now = new Date();
        const job = await moveDelivery(tx, {
          deliveryId: input.deliveryId,
          to: "open",
          from: ["claimed"],
          courierId: me,
          actorId: me,
          note: input.reason ?? "Driver handed it back",
          // Food is already on the way, so everyone can see it at once.
          set: {
            courierId: null,
            claimedAt: null,
            arrivedAt: null,
            matchFrom: now,
            openToAllAt: now,
          },
        });
        if (job.orderId) await assignCourierLedger(tx, job.orderId, null);
        await freeDriver(tx, me);
      });
      return { ok: true };
    }),

  /** The driver is at the restaurant. The kitchen sees this. */
  markArrived: roleProcedure
    .input(z.object({ deliveryId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      requireCourier(ctx.roles);
      await ctx.db
        .update(delivery)
        .set({ arrivedAt: new Date() })
        .where(
          and(
            eq(delivery.id, input.deliveryId),
            eq(delivery.courierId, ctx.session.user.id),
            eq(delivery.status, "claimed"),
          ),
        );
      return { ok: true };
    }),

  /** Confirms pickup. The order number on the bag has to match. */
  markPickedUp: roleProcedure
    .input(
      z.object({
        deliveryId: z.uuid(),
        orderNumber: z.number().int().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireCourier(ctx.roles);
      const me = ctx.session.user.id;
      await ctx.db.transaction(async (tx) => {
        const current = await tx.query.delivery.findFirst({
          where: eq(delivery.id, input.deliveryId),
          with: { order: true },
        });
        if (current?.order?.status === "placed") {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "The restaurant has not accepted this order yet.",
          });
        }
        if (current?.order && input.orderNumber !== current.order.number) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "That number doesn't match this order. Check the bag and try again.",
          });
        }
        const now = new Date();
        const job = await moveDelivery(tx, {
          deliveryId: input.deliveryId,
          to: "picked_up",
          from: ["claimed"],
          courierId: me,
          actorId: me,
          set: { pickedUpAt: now, arrivedAt: current?.arrivedAt ?? now },
        });
        if (job.orderId) {
          await moveOrder(tx, {
            orderId: job.orderId,
            to: "picked_up",
            actorId: me,
          });
        }
      });
      return { ok: true };
    }),

  markDelivered: roleProcedure
    .input(z.object({ deliveryId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      requireCourier(ctx.roles);
      const me = ctx.session.user.id;
      await ctx.db.transaction(async (tx) => {
        await completeDelivery(tx, {
          deliveryId: input.deliveryId,
          actorId: me,
          courierId: me,
        });
      });
      return { ok: true };
    }),

  /**
   * The driver is at the door and nobody answers. The customer is told and
   * has a few minutes. Pressing it again never starts the time over.
   */
  startDoorWait: roleProcedure
    .input(z.object({ deliveryId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      requireCourier(ctx.roles);
      const [job] = await ctx.db
        .update(delivery)
        .set({
          doorWaitStartedAt: sql`coalesce(${delivery.doorWaitStartedAt}, now())`,
        })
        .where(
          and(
            eq(delivery.id, input.deliveryId),
            eq(delivery.courierId, ctx.session.user.id),
            eq(delivery.status, "picked_up"),
          ),
        )
        .returning();
      if (!job) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "This delivery has changed. Refresh and try again.",
        });
      }
      return { ok: true };
    }),

  /** Once the wait is over the food can stay at the door. It counts as delivered. */
  leaveAtDoor: roleProcedure
    .input(z.object({ deliveryId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      requireCourier(ctx.roles);
      const me = ctx.session.user.id;
      await ctx.db.transaction(async (tx) => {
        const job = await tx.query.delivery.findFirst({
          where: and(
            eq(delivery.id, input.deliveryId),
            eq(delivery.courierId, me),
          ),
        });
        if (!job) throw new TRPCError({ code: "NOT_FOUND" });
        if (
          !job.doorWaitStartedAt ||
          doorWaitUntil(job.doorWaitStartedAt) > new Date()
        ) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `Give the customer the full ${DOOR_WAIT_MINUTES} minutes to answer first.`,
          });
        }
        await completeDelivery(tx, {
          deliveryId: job.id,
          actorId: me,
          courierId: me,
          leftAtDoor: true,
          note: "Left at the door",
        });
      });
      return { ok: true };
    }),

  /** The food can't reach the customer. They pay nothing, the driver is paid. */
  cantDeliver: roleProcedure
    .input(
      z.object({
        deliveryId: z.uuid(),
        reason: z.enum(DRIVER_FAIL_REASONS),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireCourier(ctx.roles);
      const me = ctx.session.user.id;
      return ctx.db.transaction((tx) =>
        failDelivery(tx, {
          deliveryId: input.deliveryId,
          reason: input.reason,
          actorId: me,
          courierId: me,
        }),
      );
    }),

  /** Pay and tips for today, this week and this month, and past trips. */
  earnings: roleProcedure.query(async ({ ctx }) => {
    requireCourier(ctx.roles);
    const me = ctx.session.user.id;
    const [rows, ratings] = await Promise.all([
      ctx.db.query.delivery.findMany({
        where: paidTrips(me, startOfDay(30)),
        orderBy: desc(endedAt),
        with: { order: true },
      }),
      driverRatings(ctx.db, [me]),
    ]);
    // One line per day: the daily pay statement.
    const days = new Map<
      string,
      { day: Date; payCents: number; tipCents: number; deliveries: number }
    >();
    for (const d of rows) {
      const day = dayLabel(
        startOfDay(0, d.deliveredAt ?? d.failedAt ?? d.createdAt),
      );
      const key = day.toISOString();
      const entry = days.get(key) ?? {
        day,
        payCents: 0,
        tipCents: 0,
        deliveries: 0,
      };
      entry.payCents += d.basePayCents;
      entry.tipCents += d.tipCents;
      if (d.status === "delivered") entry.deliveries += 1;
      days.set(key, entry);
    }
    return {
      /** Thumbs over the last 100 deliveries. Never who gave which. */
      rating: ratings.get(me) ?? { up: 0, down: 0 },
      today: totals(rows, startOfDay()),
      week: totals(rows, startOfDay(6)),
      month: totals(rows, startOfDay(29)),
      days: [...days.values()],
      trips: rows.slice(0, 50).map((d) => ({
        id: d.id,
        pickupName: d.pickupName,
        endedAt: d.deliveredAt ?? d.failedAt,
        outcome:
          d.status === "delivered"
            ? ("delivered" as const)
            : d.failReason === "order_cancelled"
              ? ("cancelled" as const)
              : ("failed" as const),
        payCents: d.courierPayCents,
        basePayCents: d.basePayCents,
        tipCents: d.tipCents,
        miles: d.tripMiles,
        orderNumber: d.order?.number ?? null,
      })),
    };
  }),

  /** The driver's own settings. */
  profile: roleProcedure.query(async ({ ctx }) => {
    const courier = requireCourier(ctx.roles);
    const [p, c] = await Promise.all([
      ctx.db.query.courierProfile.findFirst({
        where: eq(courierProfile.userId, ctx.session.user.id),
      }),
      ctx.db.query.coop.findFirst({ where: eq(coop.id, courier.coopId) }),
    ]);
    if (!p || !c) throw new TRPCError({ code: "NOT_FOUND" });
    return {
      vehicle: p.vehicle,
      maxTripMiles: p.maxTripMiles,
      avoidBridgesTunnels: p.avoidBridgesTunnels,
      mapsApp: p.mapsApp,
      operatorName: c.name,
      rates: {
        payPerMinuteCents: c.payPerMinuteCents,
        payHandlingMinutes: c.payHandlingMinutes,
        payPerMileCents: c.payPerMileCents,
        minHourlyCents: c.minHourlyCents,
      },
    };
  }),

  updateProfile: roleProcedure
    .input(
      z.object({
        vehicle: z.enum(VEHICLES),
        maxTripMiles: z.number().min(0.5).max(50).nullable(),
        avoidBridgesTunnels: z.boolean(),
        mapsApp: z.enum(MAPS_APPS),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireCourier(ctx.roles);
      await ctx.db
        .update(courierProfile)
        .set(input)
        .where(eq(courierProfile.userId, ctx.session.user.id));
      return { ok: true };
    }),
} satisfies TRPCRouterRecord;
