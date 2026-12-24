import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { and, desc, eq, gte, inArray, isNull } from "@opendash/db";
import {
  address,
  coop,
  coopMember,
  courierProfile,
  delivery,
  invite,
  ledgerEntry,
  order,
  restaurant,
  user,
  VEHICLES,
} from "@opendash/db/schema";
import { AddressInput } from "@opendash/validators";

import { requireAdminCoop } from "../lib/access";
import { assignCourierLedger, moveDelivery, refundAndClose } from "../lib/flow";
import { advanceMatching, claimDelivery } from "../lib/matching";
import { roleProcedure } from "../trpc";

function slugify(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const adminRouter = {
  /** Live orders: counts at the top and the last day of orders below. */
  overview: roleProcedure.query(async ({ ctx }) => {
    const coopId = requireAdminCoop(ctx.roles);
    await advanceMatching(ctx.db, coopId);
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [orders, couriers] = await Promise.all([
      ctx.db.query.order.findMany({
        where: and(eq(order.coopId, coopId), gte(order.createdAt, since)),
        orderBy: desc(order.createdAt),
        limit: 100,
        with: { restaurant: true, delivery: { with: { courier: true } } },
      }),
      ctx.db.query.courierProfile.findMany({
        where: eq(courierProfile.coopId, coopId),
      }),
    ]);
    const inProgress = orders.filter((o) =>
      ["placed", "accepted", "ready", "picked_up"].includes(o.status),
    );
    return {
      counts: {
        inProgress: inProgress.length,
        couriersOnline: couriers.filter((c) => c.state !== "offline").length,
        unclaimed: inProgress.filter((o) => o.delivery?.status === "open")
          .length,
      },
      orders: orders.map((o) => ({
        id: o.id,
        number: o.number,
        status: o.status,
        restaurantName: o.restaurant.name,
        customerName: o.customerName,
        placedAt: o.placedAt,
        totalCents: o.totalCents,
        delivery: o.delivery
          ? {
              id: o.delivery.id,
              status: o.delivery.status,
              courierName: o.delivery.courier?.name ?? null,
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
        offerSeconds: c.offerSeconds,
        openToAllSeconds: c.openToAllSeconds,
        noDriverNoticeSeconds: c.noDriverNoticeSeconds,
        dispatchLeadMinutes: c.dispatchLeadMinutes,
        cookAfterMatch: c.cookAfterMatch,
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
          state: p.state,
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
        offerSeconds: z.number().int().min(10).max(300),
        openToAllSeconds: z.number().int().min(0).max(3600),
        noDriverNoticeSeconds: z.number().int().min(60).max(7200),
        dispatchLeadMinutes: z.number().int().min(0).max(60),
        cookAfterMatch: z.boolean(),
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
          .values({ ...input.address })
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
            note: "Reassigned by an admin",
            set: { courierId: null, claimedAt: null },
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

  /**
   * Money: what came in over the last 30 days, and what each restaurant and
   * driver is owed from delivered orders that have not been paid out yet.
   */
  money: roleProcedure.query(async ({ ctx }) => {
    const coopId = requireAdminCoop(ctx.roles);
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const orders = await ctx.db.query.order.findMany({
      where: and(
        eq(order.coopId, coopId),
        eq(order.status, "delivered"),
        gte(order.createdAt, since),
      ),
      with: { ledger: true, restaurant: true },
    });
    const entries = orders.flatMap((o) => o.ledger);
    const sum = (type: string, list = entries) =>
      list
        .filter((l) => l.recipientType === type)
        .reduce((s, l) => s + l.amountCents, 0);

    const names = new Map<string, string>();
    for (const o of orders) names.set(o.restaurantId, o.restaurant.name);
    const courierIds = [
      ...new Set(
        entries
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
    for (const l of entries) {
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
    return {
      orders: orders.length,
      chargedCents: entries.reduce((s, l) => s + l.amountCents, 0),
      notChargedCents: orders.reduce((s, o) => s + o.deliveryRefundCents, 0),
      restaurantCents: sum("restaurant"),
      courierCents: sum("courier"),
      processorCents: sum("processor"),
      operatorCents: sum("coop"),
      restaurants: rows.filter((r) => r.type === "restaurant"),
      couriers: rows.filter((r) => r.type === "courier"),
    };
  }),

  /** Records that everything owed to one restaurant or driver was paid out. */
  markPaidOut: roleProcedure
    .input(
      z.object({
        type: z.enum(["restaurant", "courier"]),
        id: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const coopId = requireAdminCoop(ctx.roles);
      const delivered = await ctx.db.query.order.findMany({
        where: and(eq(order.coopId, coopId), eq(order.status, "delivered")),
        columns: { id: true },
      });
      if (delivered.length === 0) return { ok: true };
      await ctx.db
        .update(ledgerEntry)
        .set({ paidOutAt: new Date() })
        .where(
          and(
            inArray(
              ledgerEntry.orderId,
              delivered.map((o) => o.id),
            ),
            eq(ledgerEntry.recipientType, input.type),
            eq(ledgerEntry.recipientId, input.id),
            isNull(ledgerEntry.paidOutAt),
          ),
        );
      return { ok: true };
    }),
} satisfies TRPCRouterRecord;
