import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { and, asc, desc, eq, gte, inArray, isNull } from "@opendash/db";
import {
  address,
  coop,
  coopMember,
  courierProfile,
  delivery,
  invite,
  ledgerEntry,
  order,
  orderProblem,
  restaurant,
  user,
  VEHICLES,
} from "@opendash/db/schema";
import { AddressInput, formatCents } from "@opendash/validators";

import type { Db, Tx } from "../lib/db";
import { requireAdminCoop } from "../lib/access";
import { doorWaitUntil } from "../lib/door";
import {
  assignCourierLedger,
  completeDelivery,
  failDelivery,
  moveDelivery,
  refundAndClose,
  refundPart,
} from "../lib/flow";
import { advanceMatching, claimDelivery, isOnline } from "../lib/matching";
import { FINAL_STATUSES } from "../lib/money";
import { locate, requireCityZip, spotOf } from "../lib/places";
import { describeProblem } from "../lib/problems";
import { sweepUnanswered } from "../lib/tick";
import { roleProcedure } from "../trpc";

function slugify(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** A driver who has had the food this long may need help. */
const LONG_TRIP_MS = 60 * 60 * 1000;

/** Why the operator should look at an order after pickup, or null. */
function troubleWith(d: typeof delivery.$inferSelect | null) {
  if (d?.status === "failed" && d.failReason !== "order_cancelled") {
    return d.failedAt && !d.failSeenAt ? ("failed" as const) : null;
  }
  if (d?.status !== "picked_up") return null;
  if (d.doorWaitStartedAt) return "door_wait" as const;
  return d.pickedUpAt && Date.now() - d.pickedUpAt.getTime() > LONG_TRIP_MS
    ? ("late" as const)
    : null;
}

/** The delivery of one of this operator's orders. */
async function deliveryOf(db: Db, coopId: string, orderId: string) {
  const job = await db.query.delivery.findFirst({
    where: and(eq(delivery.orderId, orderId), eq(delivery.coopId, coopId)),
  });
  if (!job) throw new TRPCError({ code: "NOT_FOUND" });
  return job;
}

/** Closes an open report. Only the first of two people to answer gets through. */
async function resolveProblem(
  tx: Tx,
  input: {
    problemId: string;
    coopId: string;
    actorId: string;
    status: "refunded" | "closed";
    refundCents: number;
    reply: string;
  },
) {
  const found = await tx.query.orderProblem.findFirst({
    where: eq(orderProblem.id, input.problemId),
    with: { order: { columns: { coopId: true } } },
  });
  if (found?.order.coopId !== input.coopId) {
    throw new TRPCError({ code: "NOT_FOUND" });
  }
  const [updated] = await tx
    .update(orderProblem)
    .set({
      status: input.status,
      refundCents: input.refundCents,
      reply: input.reply,
      resolvedBy: input.actorId,
      resolvedAt: new Date(),
    })
    .where(
      and(
        eq(orderProblem.id, input.problemId),
        eq(orderProblem.status, "open"),
      ),
    )
    .returning();
  if (!updated) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Someone already answered this report.",
    });
  }
  return updated;
}

export const adminRouter = {
  /** Live orders: counts at the top and the last day of orders below. */
  overview: roleProcedure.query(async ({ ctx }) => {
    const coopId = requireAdminCoop(ctx.roles);
    await advanceMatching(ctx.db, coopId);
    await sweepUnanswered(ctx.db, coopId);
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [settings, orders, couriers, openProblems] = await Promise.all([
      ctx.db.query.coop.findFirst({ where: eq(coop.id, coopId) }),
      ctx.db.query.order.findMany({
        where: and(eq(order.coopId, coopId), gte(order.createdAt, since)),
        orderBy: desc(order.createdAt),
        limit: 100,
        with: {
          restaurant: { with: { address: true } },
          delivery: { with: { courier: true } },
        },
      }),
      ctx.db.query.courierProfile.findMany({
        where: eq(courierProfile.coopId, coopId),
      }),
      ctx.db.$count(
        orderProblem,
        and(
          eq(orderProblem.status, "open"),
          inArray(
            orderProblem.orderId,
            ctx.db
              .select({ id: order.id })
              .from(order)
              .where(eq(order.coopId, coopId)),
          ),
        ),
      ),
    ]);
    const inProgress = orders.filter((o) =>
      ["placed", "accepted", "ready", "picked_up"].includes(o.status),
    );
    if (!settings) throw new TRPCError({ code: "NOT_FOUND" });
    const unanswered = (o: (typeof orders)[number]) =>
      o.status === "placed" &&
      o.placedAt != null &&
      Date.now() - o.placedAt.getTime() >=
        settings.restaurantNoticeSeconds * 1000;
    return {
      counts: {
        inProgress: inProgress.length,
        couriersOnline: couriers.filter(isOnline).length,
        unanswered: orders.filter(unanswered).length,
        unclaimed: inProgress.filter((o) => o.delivery?.status === "open")
          .length,
        openProblems,
      },
      orders: orders.map((o) => ({
        id: o.id,
        number: o.number,
        status: o.status,
        restaurantName: o.restaurant.name,
        restaurantPhone: o.restaurant.phone,
        /** The restaurant has taken too long to accept or turn it down. */
        unanswered: unanswered(o),
        /** Something is wrong after pickup. These go at the top. */
        trouble: troubleWith(o.delivery),
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        placedAt: o.placedAt,
        totalCents: o.totalCents,
        /** Where it goes from and to, for the map. */
        pickup: spotOf(o.restaurant.address),
        dropoff: {
          lat: o.dropoffLat,
          lng: o.dropoffLng,
          approximate: o.dropoffApproximate,
        },
        delivery: o.delivery
          ? {
              id: o.delivery.id,
              status: o.delivery.status,
              courierName: o.delivery.courier?.name ?? null,
              courierPhone: o.delivery.courier?.phone ?? null,
              pickedUpAt: o.delivery.pickedUpAt,
              failReason: o.delivery.failReason,
              /** What the driver is still paid after a failed delivery. */
              payCents: o.delivery.courierPayCents,
              doorWaitUntil: o.delivery.doorWaitStartedAt
                ? doorWaitUntil(o.delivery.doorWaitStartedAt)
                : null,
              openSince: o.delivery.createdAt,
            }
          : null,
      })),
    };
  }),

  /** Fees, restaurants and couriers for the Setup page. */
  setup: roleProcedure.query(async ({ ctx }) => {
    const coopId = requireAdminCoop(ctx.roles);
    const [c, restaurants, couriers, courierInvites, activeJobs] =
      await Promise.all([
        ctx.db.query.coop.findFirst({ where: eq(coop.id, coopId) }),
        ctx.db.query.restaurant.findMany({
          where: eq(restaurant.coopId, coopId),
          orderBy: restaurant.name,
          with: {
            staff: { with: { user: true } },
            invites: { where: isNull(invite.acceptedAt) },
          },
        }),
        ctx.db.query.courierProfile.findMany({
          where: eq(courierProfile.coopId, coopId),
          with: { user: true },
        }),
        ctx.db.query.invite.findMany({
          where: and(
            eq(invite.coopId, coopId),
            eq(invite.role, "courier"),
            isNull(invite.acceptedAt),
          ),
        }),
        ctx.db.query.delivery.findMany({
          where: and(
            eq(delivery.coopId, coopId),
            inArray(delivery.status, ["claimed", "picked_up"]),
          ),
          with: { order: true },
        }),
      ]);
    if (!c) throw new TRPCError({ code: "NOT_FOUND" });
    return {
      coop: {
        id: c.id,
        name: c.name,
        city: c.city,
        serviceFeeBps: c.serviceFeeBps,
        passProcessingFee: c.passProcessingFee,
        payPerMinuteCents: c.payPerMinuteCents,
        payHandlingMinutes: c.payHandlingMinutes,
        payPerMileCents: c.payPerMileCents,
        minHourlyCents: c.minHourlyCents,
        driveAllowanceMinutes: c.driveAllowanceMinutes,
        minutesPerMile: c.minutesPerMile,
        fallbackTripTenthMiles: c.fallbackTripTenthMiles,
        maxDeliveryMiles: c.maxDeliveryMiles,
        offerSeconds: c.offerSeconds,
        openToAllSeconds: c.openToAllSeconds,
        noDriverNoticeSeconds: c.noDriverNoticeSeconds,
        restaurantNoticeSeconds: c.restaurantNoticeSeconds,
        dispatchLeadMinutes: c.dispatchLeadMinutes,
        cookAfterMatch: c.cookAfterMatch,
        cancellationPayCents: c.cancellationPayCents,
      },
      restaurants: restaurants.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        isOpen: r.isOpen,
        staffEmails: r.staff.map((s) => s.user.email),
        pendingInvites: r.invites.map((i) => i.email),
      })),
      couriers: couriers.map((p) => {
        const job = activeJobs.find((j) => j.courierId === p.userId);
        return {
          userId: p.userId,
          name: p.user.name || p.user.email,
          vehicle: p.vehicle,
          online: isOnline(p),
          activeOrderNumber: job?.order?.number ?? null,
        };
      }),
      courierInvites: courierInvites.map((i) => ({
        id: i.id,
        email: i.email,
        vehicle: i.vehicle,
      })),
    };
  }),

  /** Fees, driver pay rates and how drivers are found. */
  updateSettings: roleProcedure
    .input(
      z.object({
        serviceFeeBps: z.number().int().min(0).max(3000),
        passProcessingFee: z.boolean(),
        payPerMinuteCents: z.number().int().min(0).max(500),
        payHandlingMinutes: z.number().int().min(0).max(60),
        payPerMileCents: z.number().int().min(0).max(1000),
        minHourlyCents: z.number().int().min(0).max(10000),
        driveAllowanceMinutes: z.number().int().min(0).max(60),
        minutesPerMile: z.number().int().min(1).max(30),
        maxDeliveryMiles: z.number().min(0.5).max(30),
        offerSeconds: z.number().int().min(10).max(300),
        openToAllSeconds: z.number().int().min(0).max(3600),
        noDriverNoticeSeconds: z.number().int().min(60).max(7200),
        restaurantNoticeSeconds: z.number().int().min(60).max(3600),
        dispatchLeadMinutes: z.number().int().min(0).max(60),
        cookAfterMatch: z.boolean(),
        cancellationPayCents: z.number().int().min(0).max(5000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      await ctx.db.update(coop).set(input).where(eq(coop.id, coopId));
      return { ok: true };
    }),

  /** Adds a restaurant and invites its first staff member by email. */
  addRestaurant: roleProcedure
    .input(
      z.object({
        name: z.string().trim().min(2).max(80),
        cuisine: z.string().trim().max(60).optional(),
        phone: z.string().trim().max(20).optional(),
        address: AddressInput,
        staffEmail: z.email(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      requireCityZip(input.address.postalCode);
      const spot = await locate(input.address);
      return ctx.db.transaction(async (tx) => {
        const base = slugify(input.name) || "restaurant";
        const taken = await tx.query.restaurant.findFirst({
          where: eq(restaurant.slug, base),
        });
        const slug = taken
          ? `${base}-${crypto.randomUUID().slice(0, 4)}`
          : base;
        const [addr] = await tx
          .insert(address)
          .values({ ...input.address, ...spot })
          .returning();
        if (!addr) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        const [created] = await tx
          .insert(restaurant)
          .values({
            coopId,
            name: input.name,
            slug,
            cuisine: input.cuisine,
            phone: input.phone,
            addressId: addr.id,
            isOpen: false,
          })
          .returning();
        if (!created) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
        await tx.insert(invite).values({
          email: input.staffEmail.toLowerCase(),
          role: "restaurant_staff",
          coopId,
          restaurantId: created.id,
          invitedBy: ctx.session.user.id,
        });
        return { id: created.id, slug };
      });
    }),

  inviteCourier: roleProcedure
    .input(z.object({ email: z.email(), vehicle: z.enum(VEHICLES) }))
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      await ctx.db.insert(invite).values({
        email: input.email.toLowerCase(),
        role: "courier",
        coopId,
        vehicle: input.vehicle,
        invitedBy: ctx.session.user.id,
      });
      return { ok: true };
    }),

  /** Gives an unclaimed delivery, or one a courier is stuck on, to a courier. */
  assignCourier: roleProcedure
    .input(z.object({ deliveryId: z.uuid(), courierUserId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      await ctx.db.transaction(async (tx) => {
        const member = await tx.query.coopMember.findFirst({
          where: and(
            eq(coopMember.userId, input.courierUserId),
            eq(coopMember.coopId, coopId),
            eq(coopMember.role, "courier"),
          ),
        });
        if (!member) throw new TRPCError({ code: "BAD_REQUEST" });
        const job = await tx.query.delivery.findFirst({
          where: and(
            eq(delivery.id, input.deliveryId),
            eq(delivery.coopId, coopId),
          ),
        });
        if (!job) throw new TRPCError({ code: "NOT_FOUND" });
        if (job.status === "claimed") {
          // Take it back from the current courier first.
          await moveDelivery(tx, {
            deliveryId: job.id,
            to: "open",
            from: ["claimed"],
            actorId: ctx.session.user.id,
            note: "Reassigned by the operator",
            set: { courierId: null, claimedAt: null, arrivedAt: null },
          });
          if (job.orderId) await assignCourierLedger(tx, job.orderId, null);
          if (job.courierId) {
            await tx
              .update(courierProfile)
              .set({ state: "available" })
              .where(eq(courierProfile.userId, job.courierId));
          }
        }
        await claimDelivery(tx, {
          deliveryId: job.id,
          courierId: input.courierUserId,
          actorId: ctx.session.user.id,
          note: "Assigned by the operator",
        });
      });
      return { ok: true };
    }),

  cancelOrder: roleProcedure
    .input(
      z.object({
        orderId: z.uuid(),
        reason: z.string().trim().min(2).max(200),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      const o = await ctx.db.query.order.findFirst({
        where: and(eq(order.id, input.orderId), eq(order.coopId, coopId)),
        with: { delivery: true },
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });
      await ctx.db.transaction(async (tx) => {
        await refundAndClose(tx, {
          orderId: o.id,
          to: "cancelled",
          actorId: ctx.session.user.id,
          note: input.reason,
        });
        if (o.delivery?.courierId) {
          await tx
            .update(courierProfile)
            .set({ state: "available" })
            .where(eq(courierProfile.userId, o.delivery.courierId));
        }
      });
      return { ok: true };
    }),

  /** Marks a picked-up order delivered when the driver couldn't do it. */
  markDelivered: roleProcedure
    .input(z.object({ orderId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      const job = await deliveryOf(ctx.db, coopId, input.orderId);
      await ctx.db.transaction((tx) =>
        completeDelivery(tx, {
          deliveryId: job.id,
          actorId: ctx.session.user.id,
          note: "Marked delivered by the operator",
        }),
      );
      return { ok: true };
    }),

  /** A picked-up order that won't arrive. The customer is refunded in full. */
  failDelivery: roleProcedure
    .input(
      z.object({
        orderId: z.uuid(),
        reason: z.string().trim().min(2).max(200),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      const job = await deliveryOf(ctx.db, coopId, input.orderId);
      return ctx.db.transaction((tx) =>
        failDelivery(tx, {
          deliveryId: job.id,
          reason: "operator",
          actorId: ctx.session.user.id,
          note: input.reason,
        }),
      );
    }),

  /** Takes a failed delivery off the top of the overview. */
  clearTrouble: roleProcedure
    .input(z.object({ orderId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      const job = await deliveryOf(ctx.db, coopId, input.orderId);
      await ctx.db
        .update(delivery)
        .set({ failSeenAt: new Date() })
        .where(and(eq(delivery.id, job.id), eq(delivery.status, "failed")));
      return { ok: true };
    }),

  /** What customers reported: open ones first, oldest at the top. */
  problems: roleProcedure.query(async ({ ctx }) => {
    const coopId = requireAdminCoop(ctx.roles);
    const ofCoop = inArray(
      orderProblem.orderId,
      ctx.db
        .select({ id: order.id })
        .from(order)
        .where(eq(order.coopId, coopId)),
    );
    const shown = {
      order: {
        with: {
          items: true,
          restaurant: true,
          payments: true,
          ledger: true,
          delivery: { with: { courier: true } },
        },
      },
    } as const;
    const [open, done] = await Promise.all([
      ctx.db.query.orderProblem.findMany({
        where: and(ofCoop, eq(orderProblem.status, "open")),
        orderBy: asc(orderProblem.createdAt),
        with: shown,
      }),
      ctx.db.query.orderProblem.findMany({
        where: and(
          ofCoop,
          inArray(orderProblem.status, ["refunded", "closed"]),
        ),
        orderBy: desc(orderProblem.resolvedAt),
        limit: 50,
        with: shown,
      }),
    ]);
    return [...open, ...done].map((p) => ({
      ...describeProblem(p, p.order.items),
      order: {
        id: p.order.id,
        number: p.order.number,
        customerName: p.order.customerName,
        customerPhone: p.order.customerPhone,
        restaurantName: p.order.restaurant.name,
        restaurantPhone: p.order.restaurant.phone,
        driverName: p.order.delivery?.courier?.name ?? null,
        deliveredAt: p.order.delivery?.deliveredAt ?? null,
        leftAtDoor: p.order.delivery?.leftAtDoor ?? false,
        totalCents: p.order.totalCents,
      },
      /** The most that can still be given back. */
      refundableCents: p.order.payments
        .filter((x) => x.status === "succeeded")
        .reduce((s, x) => s + x.amountCents - x.refundedCents, 0),
      /** The most the restaurant can cover: what it still has for the food. */
      restaurantMaxCents: Math.max(
        0,
        p.order.ledger
          .filter((l) => l.recipientType === "restaurant")
          .reduce((s, l) => s + l.amountCents, 0),
      ),
    }));
  }),

  /** Answers a report by giving money back. */
  refundProblem: roleProcedure
    .input(
      z.object({
        problemId: z.uuid(),
        amountCents: z.number().int().min(1),
        paidBy: z.enum(["restaurant", "operator"]),
        reply: z.string().trim().min(2).max(500),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      await ctx.db.transaction(async (tx) => {
        const problem = await resolveProblem(tx, {
          problemId: input.problemId,
          coopId,
          actorId: ctx.session.user.id,
          status: "refunded",
          refundCents: input.amountCents,
          reply: input.reply,
        });
        await refundPart(tx, {
          orderId: problem.orderId,
          amountCents: input.amountCents,
          paidBy: input.paidBy,
          idempotencyKey: problem.id,
        });
      });
      return { ok: true };
    }),

  /** Answers a report without giving money back. */
  closeProblem: roleProcedure
    .input(
      z.object({
        problemId: z.uuid(),
        reply: z.string().trim().min(2).max(500),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      await ctx.db.transaction((tx) =>
        resolveProblem(tx, {
          problemId: input.problemId,
          coopId,
          actorId: ctx.session.user.id,
          status: "closed",
          refundCents: 0,
          reply: input.reply,
        }),
      );
      return { ok: true };
    }),

  /**
   * Money: what came in over the last 30 days, and what each restaurant and
   * driver is owed from every finished order, however old, that has not been
   * paid out yet. That is the same set markPaidOut covers.
   */
  money: roleProcedure.query(async ({ ctx }) => {
    const coopId = requireAdminCoop(ctx.roles);
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [orders, unpaid] = await Promise.all([
      ctx.db.query.order.findMany({
        where: and(
          eq(order.coopId, coopId),
          inArray(order.status, FINAL_STATUSES),
          gte(order.createdAt, since),
        ),
        with: { ledger: true },
      }),
      ctx.db
        .select({
          recipientType: ledgerEntry.recipientType,
          recipientId: ledgerEntry.recipientId,
          amountCents: ledgerEntry.amountCents,
          paidOutAt: ledgerEntry.paidOutAt,
        })
        .from(ledgerEntry)
        .innerJoin(order, eq(ledgerEntry.orderId, order.id))
        .where(
          and(
            eq(order.coopId, coopId),
            inArray(order.status, FINAL_STATUSES),
            isNull(ledgerEntry.paidOutAt),
          ),
        ),
    ]);
    const entries = orders.flatMap((o) => o.ledger);
    const sum = (type: string, list = entries) =>
      list
        .filter((l) => l.recipientType === type)
        .reduce((s, l) => s + l.amountCents, 0);

    // Everything still owed, plus what was paid out in the last 30 days.
    const payouts = [...unpaid, ...entries.filter((l) => l.paidOutAt)];
    const names = new Map<string, string>();
    const places = await ctx.db.query.restaurant.findMany({
      where: eq(restaurant.coopId, coopId),
      columns: { id: true, name: true },
    });
    for (const r of places) names.set(r.id, r.name);
    const courierIds = [
      ...new Set(
        payouts
          .filter((l) => l.recipientType === "courier" && l.recipientId)
          .map((l) => l.recipientId ?? ""),
      ),
    ];
    if (courierIds.length > 0) {
      const people = await ctx.db.query.user.findMany({
        where: inArray(user.id, courierIds),
      });
      for (const p of people) names.set(p.id, p.name || p.email);
    }

    const owed = new Map<
      string,
      {
        type: "restaurant" | "courier";
        id: string;
        name: string;
        owedCents: number;
        paidCents: number;
      }
    >();
    for (const l of payouts) {
      if (
        (l.recipientType !== "restaurant" && l.recipientType !== "courier") ||
        !l.recipientId
      ) {
        continue;
      }
      const key = `${l.recipientType}:${l.recipientId}`;
      const row = owed.get(key) ?? {
        type: l.recipientType,
        id: l.recipientId,
        name: names.get(l.recipientId) ?? "Unknown",
        owedCents: 0,
        paidCents: 0,
      };
      if (l.paidOutAt) row.paidCents += l.amountCents;
      else row.owedCents += l.amountCents;
      owed.set(key, row);
    }
    const rows = [...owed.values()].sort((a, b) => b.owedCents - a.owedCents);
    const delivered = orders.filter((o) => o.status === "delivered");
    /** What one reason cost whoever covers it, as a positive amount. */
    const cost = (type: string, reason: string) =>
      entries
        .filter((l) => l.recipientType === type && l.reason === reason)
        .reduce((s, l) => s - l.amountCents, 0);
    return {
      orders: delivered.length,
      /** What customers paid in the end, after refunds. */
      chargedCents: entries.reduce((s, l) => s + l.amountCents, 0),
      notChargedCents: delivered.reduce((s, o) => s + o.deliveryRefundCents, 0),
      failed: {
        count: orders.filter((o) => o.status === "failed").length,
        cents: cost("coop", "failed_delivery"),
      },
      refunds: {
        restaurantCents: cost("restaurant", "refund"),
        operatorCents: cost("coop", "refund"),
      },
      cancellationPayCents: cost("restaurant", "cancellation_pay"),
      restaurantCents: sum("restaurant"),
      courierCents: sum("courier"),
      processorCents: sum("processor"),
      operatorCents: sum("coop"),
      restaurants: rows.filter((r) => r.type === "restaurant"),
      couriers: rows.filter((r) => r.type === "courier"),
    };
  }),

  /**
   * Records that everything owed to one restaurant or driver was paid out.
   * The amount on the screen comes along, so an order delivered a moment ago
   * is never marked as paid without the operator having seen it.
   */
  markPaidOut: roleProcedure
    .input(
      z.object({
        type: z.enum(["restaurant", "courier"]),
        id: z.string(),
        owedCents: z.number().int().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      await ctx.db.transaction(async (tx) => {
        const paid = await tx
          .update(ledgerEntry)
          .set({ paidOutAt: new Date() })
          .where(
            and(
              inArray(
                ledgerEntry.orderId,
                tx
                  .select({ id: order.id })
                  .from(order)
                  .where(
                    and(
                      eq(order.coopId, coopId),
                      inArray(order.status, FINAL_STATUSES),
                    ),
                  ),
              ),
              eq(ledgerEntry.recipientType, input.type),
              eq(ledgerEntry.recipientId, input.id),
              isNull(ledgerEntry.paidOutAt),
            ),
          )
          .returning({ amountCents: ledgerEntry.amountCents });
        const total = paid.reduce((s, l) => s + l.amountCents, 0);
        if (total !== input.owedCents) {
          // Thrown inside the transaction, so nothing stays marked.
          throw new TRPCError({
            code: "CONFLICT",
            message: `The amount owed just changed to ${formatCents(total)}. Nothing was marked as paid. Check it and try again.`,
          });
        }
      });
      return { ok: true };
    }),
} satisfies TRPCRouterRecord;
