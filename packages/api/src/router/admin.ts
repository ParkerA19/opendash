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
  order,
  restaurant,
  VEHICLES,
} from "@opendash/db/schema";
import { AddressInput } from "@opendash/validators";

import { requireAdminCoop } from "../lib/access";
import { assignCourierLedger, moveDelivery, refundAndClose } from "../lib/flow";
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
        serviceFeeBps: c.serviceFeeBps,
        deliveryFeeCents: c.deliveryFeeCents,
        processingPaidBy: c.processingPaidBy,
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

  updateFees: roleProcedure
    .input(
      z.object({
        serviceFeeBps: z.number().int().min(0).max(3000),
        deliveryFeeCents: z.number().int().min(0).max(5000),
        processingPaidBy: z.enum(["coop", "restaurant"]),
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
        const busy = await tx.query.delivery.findFirst({
          where: and(
            eq(delivery.courierId, input.courierUserId),
            inArray(delivery.status, ["claimed", "picked_up"]),
          ),
        });
        if (busy) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "That courier is already on a delivery.",
          });
        }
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
          if (job.courierId) {
            await tx
              .update(courierProfile)
              .set({ state: "available" })
              .where(eq(courierProfile.userId, job.courierId));
          }
        }
        await moveDelivery(tx, {
          deliveryId: job.id,
          to: "claimed",
          from: ["open"],
          actorId: ctx.session.user.id,
          note: "Assigned by an admin",
          set: { courierId: input.courierUserId, claimedAt: new Date() },
        });
        if (job.orderId) {
          await assignCourierLedger(tx, job.orderId, input.courierUserId);
        }
        await tx
          .update(courierProfile)
          .set({ state: "busy" })
          .where(eq(courierProfile.userId, input.courierUserId));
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
} satisfies TRPCRouterRecord;
