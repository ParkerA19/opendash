import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { and, asc, eq, gte, inArray } from "@opendash/db";
import { courierProfile, delivery } from "@opendash/db/schema";

import type { DbOrTx } from "../lib/db";
import { requireCourier } from "../lib/access";
import { assignCourierLedger, moveDelivery, moveOrder } from "../lib/flow";
import { roleProcedure } from "../trpc";

function miles(
  a: { lat: number | null; lng: number | null },
  b: { lat: number | null; lng: number | null },
): number | null {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) {
    return null;
  }
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(3958.8 * 2 * Math.asin(Math.sqrt(h)) * 10) / 10;
}

/** A street without its house number, for showing before a courier claims. */
function streetOnly(line1: string) {
  return line1.replace(/^\s*\d+[A-Za-z]?\s+/, "");
}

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

function activeDelivery(db: DbOrTx, courierId: string) {
  return db.query.delivery.findFirst({
    where: and(
      eq(delivery.courierId, courierId),
      inArray(delivery.status, ["claimed", "picked_up"]),
    ),
    with: { order: { with: { items: { with: { options: true } } } } },
  });
}

export const courierRouter = {
  /** The courier's home screen: their state, today's pay, open and active jobs. */
  home: roleProcedure.query(async ({ ctx }) => {
    const me = ctx.session.user.id;
    const courier = requireCourier(ctx.roles);

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const [doneToday, active, open] = await Promise.all([
      ctx.db.query.delivery.findMany({
        where: and(
          eq(delivery.courierId, me),
          eq(delivery.status, "delivered"),
          gte(delivery.deliveredAt, startOfDay),
        ),
      }),
      activeDelivery(ctx.db, me),
      courier.state === "offline"
        ? Promise.resolve([])
        : ctx.db.query.delivery.findMany({
            where: and(
              eq(delivery.coopId, courier.coopId),
              eq(delivery.status, "open"),
            ),
            orderBy: asc(delivery.createdAt),
            with: { order: true },
          }),
    ]);

    return {
      state: courier.state,
      vehicle: courier.vehicle,
      coopName: courier.coopName,
      today: {
        earnedCents: doneToday.reduce((s, d) => s + d.courierPayCents, 0),
        deliveries: doneToday.length,
      },
      activeDeliveryId: active?.id ?? null,
      open: open.map((d) => ({
        id: d.id,
        pickupName: d.pickupName,
        dropoffStreet: streetOnly(d.dropoffLine1),
        miles: miles(
          { lat: d.pickupLat, lng: d.pickupLng },
          { lat: d.dropoffLat, lng: d.dropoffLng },
        ),
        payCents: d.courierPayCents,
        feeCents: d.order?.deliveryFeeCents ?? d.courierPayCents,
        tipCents: d.order?.tipCents ?? 0,
        orderStatus: d.order?.status ?? null,
        estimatedReadyAt: d.order?.estimatedReadyAt ?? null,
        createdAt: d.createdAt,
      })),
    };
  }),

  setOnline: roleProcedure
    .input(z.object({ online: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      requireCourier(ctx.roles);
      const me = ctx.session.user.id;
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
      return { ok: true };
    }),

  /** The delivery this courier is on, with what they need at each stop. */
  active: roleProcedure.query(async ({ ctx }) => {
    requireCourier(ctx.roles);
    const d = await activeDelivery(ctx.db, ctx.session.user.id);
    if (!d) return null;
    return {
      id: d.id,
      status: d.status,
      orderNumber: d.order?.number ?? null,
      orderStatus: d.order?.status ?? null,
      estimatedReadyAt: d.order?.estimatedReadyAt ?? null,
      payCents: d.courierPayCents,
      pickup: {
        name: d.pickupName,
        phone: d.pickupPhone,
        line1: d.pickupLine1,
        city: d.pickupCity,
      },
      dropoff: {
        name: d.dropoffName,
        phone: d.dropoffPhone,
        line1: d.dropoffLine1,
        line2: d.dropoffLine2,
        city: d.dropoffCity,
        notes: d.dropoffNotes,
      },
      pickedUpAt: d.pickedUpAt,
      items: (d.order?.items ?? []).map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
        options: i.options.map((o) => o.name),
      })),
    };
  }),

  /** First courier to press wins. One delivery at a time. */
  claim: roleProcedure
    .input(z.object({ deliveryId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const courier = requireCourier(ctx.roles);
      const me = ctx.session.user.id;
      if (courier.state === "offline") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Go online to claim deliveries.",
        });
      }
      await ctx.db.transaction(async (tx) => {
        if (await activeDelivery(tx, me)) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Finish your current delivery first.",
          });
        }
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
            message: "Another courier already claimed this delivery.",
          });
        }
        await moveDelivery(tx, {
          deliveryId: job.id,
          to: "claimed",
          from: ["open"],
          actorId: me,
          set: { courierId: me, claimedAt: new Date() },
        });
        if (job.orderId) await assignCourierLedger(tx, job.orderId, me);
        await setCourierState(tx, me, "busy");
      });
      return { ok: true };
    }),

  /** Hands a delivery back to the open list. Only possible before pickup. */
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
        const job = await moveDelivery(tx, {
          deliveryId: input.deliveryId,
          to: "open",
          from: ["claimed"],
          courierId: me,
          actorId: me,
          note: input.reason ?? "Courier handed it back",
          set: { courierId: null, claimedAt: null },
        });
        if (job.orderId) await assignCourierLedger(tx, job.orderId, null);
        await setCourierState(tx, me, "available");
      });
      return { ok: true };
    }),

  markPickedUp: roleProcedure
    .input(z.object({ deliveryId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      requireCourier(ctx.roles);
      const me = ctx.session.user.id;
      await ctx.db.transaction(async (tx) => {
        const current = await tx.query.delivery.findFirst({
          where: eq(delivery.id, input.deliveryId),
          with: { order: true },
        });
        if (current?.order && current.order.status === "placed") {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "The restaurant has not accepted this order yet.",
          });
        }
        const job = await moveDelivery(tx, {
          deliveryId: input.deliveryId,
          to: "picked_up",
          from: ["claimed"],
          courierId: me,
          actorId: me,
          set: { pickedUpAt: new Date() },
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
        const job = await moveDelivery(tx, {
          deliveryId: input.deliveryId,
          to: "delivered",
          from: ["picked_up"],
          courierId: me,
          actorId: me,
          set: { deliveredAt: new Date() },
        });
        if (job.orderId) {
          await moveOrder(tx, {
            orderId: job.orderId,
            to: "delivered",
            actorId: me,
          });
        }
        await setCourierState(tx, me, "available");
      });
      return { ok: true };
    }),

  /** Past deliveries, newest first, for the Earnings tab. */
  history: roleProcedure.query(async ({ ctx }) => {
    requireCourier(ctx.roles);
    const rows = await ctx.db.query.delivery.findMany({
      where: and(
        eq(delivery.courierId, ctx.session.user.id),
        eq(delivery.status, "delivered"),
      ),
      orderBy: (d, { desc }) => desc(d.deliveredAt),
      limit: 50,
      with: { order: true },
    });
    return rows.map((d) => ({
      id: d.id,
      pickupName: d.pickupName,
      deliveredAt: d.deliveredAt,
      payCents: d.courierPayCents,
      orderNumber: d.order?.number ?? null,
    }));
  }),
} satisfies TRPCRouterRecord;

