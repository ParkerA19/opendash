import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "@opendash/db";
import {
  address,
  coop,
  coopMember,
  courierProfile,
  delivery,
  deliveryOffer,
  invite,
  ledgerEntry,
  message,
  order,
  ORDER_STATUSES,
  orderEvent,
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
import {
  activeDelivery,
  advanceMatching,
  claimDelivery,
  isOnline,
} from "../lib/matching";
import { FINAL_STATUSES } from "../lib/money";
import { locate, requireCityZip, spotOf } from "../lib/places";
import { describeProblem } from "../lib/problems";
import { driverRatings, foodRatings } from "../lib/ratings";
import { freeDriver } from "../lib/standing";
import { sweepUnanswered } from "../lib/tick";
import { startOfDate } from "../lib/time";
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

type CoopRow = typeof coop.$inferSelect;
type OrderWithDelivery = typeof order.$inferSelect & {
  restaurant: typeof restaurant.$inferSelect & {
    address: typeof address.$inferSelect;
  };
  delivery:
    | (typeof delivery.$inferSelect & {
        courier: typeof user.$inferSelect | null;
      })
    | null;
};

/** The restaurant has taken too long to accept or turn an order down. */
function isUnanswered(o: typeof order.$inferSelect, settings: CoopRow) {
  return (
    o.status === "placed" &&
    o.placedAt != null &&
    Date.now() - o.placedAt.getTime() >= settings.restaurantNoticeSeconds * 1000
  );
}

/** One order as the operator sees and manages it, live or long ago. */
function rowOf(o: OrderWithDelivery, settings: CoopRow) {
  return {
    id: o.id,
    number: o.number,
    status: o.status,
    restaurantName: o.restaurant.name,
    restaurantPhone: o.restaurant.phone,
    unanswered: isUnanswered(o, settings),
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
  };
}

/** Orders a restaurant or driver is still working on. */
const OPEN_STATUSES = ["placed", "accepted", "ready", "picked_up"] as const;

function inviteUsed() {
  return new TRPCError({
    code: "NOT_FOUND",
    message: "That invite was already used or taken back.",
  });
}

/** Orders shown at a time in the "All orders" view. */
const PAGE_SIZE = 25;

/** Text typed by a person, safe inside a "contains" search. */
function contains(text: string) {
  return `%${text.replace(/[\\%_]/g, "\\$&")}%`;
}

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.");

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
    return {
      counts: {
        inProgress: inProgress.length,
        couriersOnline: couriers.filter(isOnline).length,
        unanswered: orders.filter((o) => isUnanswered(o, settings)).length,
        unclaimed: inProgress.filter((o) => o.delivery?.status === "open")
          .length,
        openProblems,
      },
      orders: orders.map((o) => rowOf(o, settings)),
    };
  }),

  /** Fees, restaurants and couriers for the Setup page. */
  setup: roleProcedure.query(async ({ ctx }) => {
    const coopId = requireAdminCoop(ctx.roles);
    const me = ctx.session.user.id;
    const [c, restaurants, couriers, invites, activeJobs, members, done, open] =
      await Promise.all([
        ctx.db.query.coop.findFirst({ where: eq(coop.id, coopId) }),
        ctx.db.query.restaurant.findMany({
          where: and(
            eq(restaurant.coopId, coopId),
            isNull(restaurant.removedAt),
          ),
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
            inArray(invite.role, ["courier", "admin"]),
            isNull(invite.acceptedAt),
          ),
          orderBy: asc(invite.createdAt),
        }),
        ctx.db.query.delivery.findMany({
          where: and(
            eq(delivery.coopId, coopId),
            inArray(delivery.status, ["claimed", "picked_up"]),
          ),
          with: { order: true },
        }),
        ctx.db.query.coopMember.findMany({
          where: eq(coopMember.coopId, coopId),
          orderBy: asc(coopMember.createdAt),
          with: { user: true },
        }),
        ctx.db
          .select({ id: delivery.courierId, count: count() })
          .from(delivery)
          .where(
            and(eq(delivery.coopId, coopId), eq(delivery.status, "delivered")),
          )
          .groupBy(delivery.courierId),
        ctx.db
          .select({ id: order.restaurantId, count: count() })
          .from(order)
          .where(
            and(
              eq(order.coopId, coopId),
              inArray(order.status, [...OPEN_STATUSES]),
            ),
          )
          .groupBy(order.restaurantId),
      ]);
    const [foodTallies, driverTallies] = await Promise.all([
      foodRatings(
        ctx.db,
        restaurants.map((r) => r.id),
      ),
      driverRatings(
        ctx.db,
        couriers.map((p) => p.userId),
      ),
    ]);
    const describe = (i: (typeof invites)[number]) => ({
      id: i.id,
      email: i.email,
      sentAt: i.createdAt,
    });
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
        contactPhone: c.contactPhone,
        contactEmail: c.contactEmail,
      },
      restaurants: restaurants.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        isOpen: r.isOpen,
        staffEmails: r.staff.map((s) => s.user.email),
        pendingInvites: r.invites.map(describe),
        paused: r.pausedAt != null,
        /** Orders still being made or delivered. It can't be removed before. */
        openOrders: open.find((x) => x.id === r.id)?.count ?? 0,
        rating: foodTallies.get(r.id) ?? { up: 0, down: 0 },
      })),
      couriers: couriers.map((p) => {
        const job = activeJobs.find((j) => j.courierId === p.userId);
        return {
          userId: p.userId,
          name: p.user.name || p.user.email,
          vehicle: p.vehicle,
          online: isOnline(p),
          suspended: members.some(
            (m) =>
              m.userId === p.userId &&
              m.role === "courier" &&
              m.status === "suspended",
          ),
          lastSeenAt: p.lastSeenAt,
          delivered: done.find((x) => x.id === p.userId)?.count ?? 0,
          activeOrderNumber: job?.order?.number ?? null,
          activeOrderId: job?.orderId ?? null,
          rating: driverTallies.get(p.userId) ?? { up: 0, down: 0 },
        };
      }),
      courierInvites: invites
        .filter((i) => i.role === "courier")
        .map((i) => ({ ...describe(i), vehicle: i.vehicle })),
      operators: members
        .filter((m) => m.role === "admin" && m.status === "active")
        .map((m) => ({
          userId: m.userId,
          name: m.user.name || m.user.email,
          email: m.user.email,
          isMe: m.userId === me,
        })),
      operatorInvites: invites.filter((i) => i.role === "admin").map(describe),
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
        contactPhone: z.string().trim().max(20).nullable(),
        contactEmail: z.email().nullable(),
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

  /**
   * Suspends a driver or lets them drive again. They go offline and get no
   * more deliveries. One they are on now they can still finish, and they keep
   * seeing what they earned.
   */
  setDriverSuspended: roleProcedure
    .input(z.object({ userId: z.string(), suspended: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      await ctx.db.transaction(async (tx) => {
        const [member] = await tx
          .update(coopMember)
          .set({ status: input.suspended ? "suspended" : "active" })
          .where(
            and(
              eq(coopMember.userId, input.userId),
              eq(coopMember.coopId, coopId),
              eq(coopMember.role, "courier"),
            ),
          )
          .returning();
        if (!member) throw new TRPCError({ code: "NOT_FOUND" });
        if (!input.suspended) return;
        // Whatever they were being asked goes to the next driver.
        await tx
          .update(deliveryOffer)
          .set({ status: "expired", respondedAt: new Date() })
          .where(
            and(
              eq(deliveryOffer.courierId, input.userId),
              eq(deliveryOffer.status, "pending"),
            ),
          );
        if (!(await activeDelivery(tx, input.userId))) {
          await tx
            .update(courierProfile)
            .set({ state: "offline" })
            .where(eq(courierProfile.userId, input.userId));
        }
      });
      await advanceMatching(ctx.db, coopId);
      return { ok: true };
    }),

  /** Stops or restarts new orders. Orders already placed carry on. */
  setRestaurantPaused: roleProcedure
    .input(z.object({ restaurantId: z.uuid(), paused: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      const [updated] = await ctx.db
        .update(restaurant)
        .set({ pausedAt: input.paused ? new Date() : null })
        .where(
          and(
            eq(restaurant.id, input.restaurantId),
            eq(restaurant.coopId, coopId),
            isNull(restaurant.removedAt),
          ),
        )
        .returning();
      if (!updated) throw new TRPCError({ code: "NOT_FOUND" });
      return { ok: true };
    }),

  /**
   * Takes a restaurant off OpenDash once nothing is under way. Customers and
   * its staff no longer see it. Its orders and money records stay.
   */
  removeRestaurant: roleProcedure
    .input(z.object({ restaurantId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      await ctx.db.transaction(async (tx) => {
        // Waits for an order being placed right now, which then counts below.
        const [r] = await tx
          .select()
          .from(restaurant)
          .where(
            and(
              eq(restaurant.id, input.restaurantId),
              eq(restaurant.coopId, coopId),
              isNull(restaurant.removedAt),
            ),
          )
          .for("update");
        if (!r) throw new TRPCError({ code: "NOT_FOUND" });
        const open = await tx.$count(
          order,
          and(
            eq(order.restaurantId, r.id),
            inArray(order.status, [...OPEN_STATUSES]),
          ),
        );
        if (open > 0) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `${r.name} still has ${open === 1 ? "1 open order" : `${open} open orders`}. Pause it now, and remove it once they are finished.`,
          });
        }
        await tx
          .update(restaurant)
          .set({ removedAt: new Date(), isOpen: false })
          .where(eq(restaurant.id, r.id));
        await tx
          .delete(invite)
          .where(and(eq(invite.restaurantId, r.id), isNull(invite.acceptedAt)));
      });
      return { ok: true };
    }),

  /** Takes back an invite nobody has used yet. */
  revokeInvite: roleProcedure
    .input(z.object({ inviteId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      const [gone] = await ctx.db
        .delete(invite)
        .where(
          and(
            eq(invite.id, input.inviteId),
            eq(invite.coopId, coopId),
            isNull(invite.acceptedAt),
          ),
        )
        .returning();
      if (!gone) throw inviteUsed();
      return { ok: true };
    }),

  /** Dates an invite today. No email goes out: the operator tells them. */
  renewInvite: roleProcedure
    .input(z.object({ inviteId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      const [renewed] = await ctx.db
        .update(invite)
        .set({ createdAt: new Date() })
        .where(
          and(
            eq(invite.id, input.inviteId),
            eq(invite.coopId, coopId),
            isNull(invite.acceptedAt),
          ),
        )
        .returning();
      if (!renewed) throw inviteUsed();
      return { email: renewed.email };
    }),

  /** Someone else who can do everything on the operator pages. */
  inviteOperator: roleProcedure
    .input(z.object({ email: z.email() }))
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      const email = input.email.toLowerCase();
      const members = await ctx.db.query.coopMember.findMany({
        where: and(eq(coopMember.coopId, coopId), eq(coopMember.role, "admin")),
        with: { user: true },
      });
      if (members.some((m) => m.user.email.toLowerCase() === email)) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "That person is already an operator.",
        });
      }
      const waiting = await ctx.db.query.invite.findFirst({
        where: and(
          eq(invite.coopId, coopId),
          eq(invite.role, "admin"),
          eq(invite.email, email),
          isNull(invite.acceptedAt),
        ),
      });
      if (waiting) {
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "That email already has an invite. Tell them to sign in with it.",
        });
      }
      await ctx.db.insert(invite).values({
        email,
        role: "admin",
        coopId,
        invitedBy: ctx.session.user.id,
      });
      return { ok: true };
    }),

  removeOperator: roleProcedure
    .input(z.object({ userId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      if (input.userId === ctx.session.user.id) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "You can't remove yourself. Another operator can do it.",
        });
      }
      await ctx.db.transaction(async (tx) => {
        // Locked, so two operators removing each other can't leave nobody.
        const operators = await tx
          .select()
          .from(coopMember)
          .where(
            and(eq(coopMember.coopId, coopId), eq(coopMember.role, "admin")),
          )
          .orderBy(asc(coopMember.id))
          .for("update");
        if (!operators.some((m) => m.userId === ctx.session.user.id)) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only the operator can do this.",
          });
        }
        const found = operators.find((m) => m.userId === input.userId);
        if (!found) throw new TRPCError({ code: "NOT_FOUND" });
        if (operators.length === 1) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "There has to be at least one operator.",
          });
        }
        await tx.delete(coopMember).where(eq(coopMember.id, found.id));
      });
      return { ok: true };
    }),

  /** Every order there ever was, searched and filtered, a page at a time. */
  orders: roleProcedure
    .input(
      z.object({
        search: z.string().trim().max(100).default(""),
        restaurantId: z.uuid().optional(),
        driverId: z.string().optional(),
        status: z.enum(ORDER_STATUSES).optional(),
        /** Days in New York, both included. */
        from: Day.optional(),
        to: Day.optional(),
        page: z.number().int().min(1).default(1),
      }),
    )
    .query(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      const number = /^#?(\d{1,9})$/.exec(input.search)?.[1];
      const like = contains(input.search);
      const matches = input.search
        ? or(
            number ? eq(order.number, Number(number)) : undefined,
            ilike(order.customerName, like),
            inArray(
              order.customerId,
              ctx.db
                .select({ id: user.id })
                .from(user)
                .where(ilike(user.email, like)),
            ),
          )
        : undefined;
      const at = sql`coalesce(${order.placedAt}, ${order.createdAt})`;
      // An expression doesn't know it holds a time, so the day is told to.
      const day = (date: Date) => sql.param(date, order.createdAt);
      const where = and(
        eq(order.coopId, coopId),
        // Checkouts that were never paid are not orders yet.
        input.status
          ? eq(order.status, input.status)
          : ne(order.status, "pending_payment"),
        input.restaurantId
          ? eq(order.restaurantId, input.restaurantId)
          : undefined,
        input.driverId
          ? inArray(
              order.id,
              ctx.db
                .select({ id: sql<string>`${delivery.orderId}` })
                .from(delivery)
                .where(eq(delivery.courierId, input.driverId)),
            )
          : undefined,
        input.from ? gte(at, day(startOfDate(input.from))) : undefined,
        input.to ? lt(at, day(startOfDate(input.to, 1))) : undefined,
        matches,
      );
      const [total, rows, restaurants, drivers] = await Promise.all([
        ctx.db.$count(order, where),
        ctx.db.query.order.findMany({
          where,
          orderBy: [desc(at), desc(order.number)],
          limit: PAGE_SIZE,
          offset: (input.page - 1) * PAGE_SIZE,
          with: { restaurant: true, delivery: { with: { courier: true } } },
        }),
        ctx.db.query.restaurant.findMany({
          where: eq(restaurant.coopId, coopId),
          orderBy: restaurant.name,
        }),
        ctx.db.query.courierProfile.findMany({
          where: eq(courierProfile.coopId, coopId),
          with: { user: true },
        }),
      ]);
      return {
        total,
        pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
        orders: rows.map((o) => ({
          id: o.id,
          number: o.number,
          status: o.status,
          placedAt: o.placedAt ?? o.createdAt,
          customerName: o.customerName,
          restaurantName: o.restaurant.name,
          driverName: o.delivery?.courier?.name ?? null,
          totalCents: o.totalCents,
        })),
        /** Everything there is to filter by, removed restaurants included. */
        restaurants: restaurants.map((r) => ({
          id: r.id,
          name: r.removedAt ? `${r.name} (removed)` : r.name,
        })),
        drivers: drivers
          .map((p) => ({ id: p.userId, name: p.user.name || p.user.email }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    }),

  /** The full story of one order. */
  order: roleProcedure
    .input(z.object({ id: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      const [o, settings, messages] = await Promise.all([
        ctx.db.query.order.findFirst({
          where: and(eq(order.id, input.id), eq(order.coopId, coopId)),
          with: {
            customer: true,
            restaurant: { with: { address: true } },
            delivery: { with: { courier: true } },
            items: { with: { options: true } },
            events: { orderBy: orderEvent.createdAt },
            ledger: true,
            payments: true,
            problems: { orderBy: desc(orderProblem.createdAt) },
            rating: true,
          },
        }),
        ctx.db.query.coop.findFirst({ where: eq(coop.id, coopId) }),
        ctx.db.$count(message, eq(message.orderId, input.id)),
      ]);
      if (!o || !settings) throw new TRPCError({ code: "NOT_FOUND" });
      const actorIds = [
        ...new Set(o.events.flatMap((e) => (e.actorId ? [e.actorId] : []))),
      ];
      const actors = actorIds.length
        ? await ctx.db.query.user.findMany({
            where: inArray(user.id, actorIds),
          })
        : [];
      const paidTo = (type: string) =>
        o.ledger
          .filter((l) => l.recipientType === type)
          .reduce((s, l) => s + l.amountCents, 0);
      const charged = o.payments.filter((p) =>
        ["succeeded", "refunded"].includes(p.status),
      );
      return {
        /** What the Manage window works with. */
        row: rowOf(o, settings),
        customerEmail: o.customer.email,
        address: [
          o.dropoffLine1,
          o.dropoffLine2,
          `${o.dropoffCity}, ${o.dropoffState} ${o.dropoffPostalCode}`,
        ]
          .filter(Boolean)
          .join(", "),
        note: o.note,
        items: o.items.map((i) => ({
          id: i.id,
          name: i.name,
          quantity: i.quantity,
          cents: i.unitPriceCents * i.quantity,
          note: i.note,
          options: i.options.map((op) => op.name),
        })),
        events: o.events.map((e) => ({
          id: e.id,
          subject: e.subject,
          fromStatus: e.fromStatus,
          toStatus: e.toStatus,
          note: e.note,
          createdAt: e.createdAt,
          by: actors.find((a) => a.id === e.actorId)?.name ?? null,
        })),
        money: {
          subtotalCents: o.subtotalCents,
          deliveryFeeCents: o.deliveryFeeCents,
          deliveryRefundCents: o.deliveryRefundCents,
          serviceFeeCents: o.serviceFeeCents,
          taxCents: o.taxCents,
          tipCents: o.tipCents,
          processingFeeCents: o.processingFeeCents,
          totalCents: o.totalCents,
          settled: o.settledAt != null,
          refundedCents: charged.reduce((s, p) => s + p.refundedCents, 0),
          /** Who got what. All zero until there is something to share. */
          restaurantCents: paidTo("restaurant"),
          driverCents: paidTo("courier"),
          operatorCents: paidTo("coop"),
          cardCents: paidTo("processor"),
        },
        /** How many chat messages there are. What they say stays private. */
        messages,
        problems: o.problems.map((p) => describeProblem(p, o.items)),
        rating: o.rating
          ? {
              food: o.rating.food,
              foodNote: o.rating.foodNote,
              delivery: o.rating.delivery,
              deliveryNote: o.rating.deliveryNote,
            }
          : null,
      };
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
            await freeDriver(tx, job.courierId);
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
          await freeDriver(tx, o.delivery.courierId);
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
