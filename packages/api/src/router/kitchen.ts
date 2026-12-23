import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { and, asc, eq, gte, inArray, or } from "@opendash/db";
import {
  delivery,
  menuCategory,
  menuItem,
  order,
  restaurant,
} from "@opendash/db/schema";
import { MenuItemInput } from "@opendash/validators";

import { requireStaff } from "../lib/access";
import { moveOrder, refundAndClose } from "../lib/flow";
import { roleProcedure } from "../trpc";

/** Everything restaurant staff do: the orders board and the menu editor. */
export const kitchenRouter = {
  /** The orders board: new, being prepared, and ready or just collected. */
  board: roleProcedure
    .input(z.object({ restaurantId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      const r = await ctx.db.query.restaurant.findFirst({
        where: eq(restaurant.id, input.restaurantId),
      });
      if (!r) throw new TRPCError({ code: "NOT_FOUND" });

      const anHourAgo = new Date(Date.now() - 60 * 60 * 1000);
      const rows = await ctx.db.query.order.findMany({
        where: and(
          eq(order.restaurantId, input.restaurantId),
          or(
            inArray(order.status, ["placed", "accepted", "ready"]),
            and(eq(order.status, "picked_up"), gte(order.placedAt, anHourAgo)),
          ),
        ),
        orderBy: asc(order.placedAt),
        with: {
          items: { with: { options: true } },
          delivery: { with: { courier: true } },
        },
      });

      return {
        restaurant: {
          id: r.id,
          name: r.name,
          isOpen: r.isOpen,
          prepMinutes: r.prepMinutes,
        },
        orders: rows.map((o) => ({
          id: o.id,
          number: o.number,
          status: o.status,
          placedAt: o.placedAt,
          estimatedReadyAt: o.estimatedReadyAt,
          note: o.note,
          customerFirstName: o.customerName.split(" ")[0] ?? "",
          subtotalCents: o.subtotalCents,
          items: o.items.map((i) => ({
            id: i.id,
            name: i.name,
            quantity: i.quantity,
            note: i.note,
            options: i.options.map((op) => op.name),
          })),
          delivery: o.delivery
            ? {
                status: o.delivery.status,
                courierFirstName:
                  o.delivery.courier?.name.split(" ")[0] ?? null,
              }
            : null,
        })),
      };
    }),

  /** Accepting sets the ready time and opens the delivery to couriers. */
  accept: roleProcedure
    .input(
      z.object({
        orderId: z.uuid(),
        readyInMinutes: z.number().int().min(5).max(120),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const o = await ctx.db.query.order.findFirst({
        where: eq(order.id, input.orderId),
        with: { restaurant: { with: { address: true } } },
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });
      requireStaff(ctx.roles, o.restaurantId);

      await ctx.db.transaction(async (tx) => {
        await moveOrder(tx, {
          orderId: o.id,
          to: "accepted",
          actorId: ctx.session.user.id,
          set: {
            estimatedReadyAt: new Date(
              Date.now() + input.readyInMinutes * 60 * 1000,
            ),
          },
        });
        const [job] = await tx
          .insert(delivery)
          .values({
            coopId: o.coopId,
            orderId: o.id,
            status: "open",
            pickupName: o.restaurant.name,
            pickupPhone: o.restaurant.phone,
            pickupLine1: o.restaurant.address.line1,
            pickupCity: o.restaurant.address.city,
            pickupLat: o.restaurant.address.lat,
            pickupLng: o.restaurant.address.lng,
            dropoffName: o.customerName,
            dropoffPhone: o.customerPhone,
            dropoffLine1: o.dropoffLine1,
            dropoffLine2: o.dropoffLine2,
            dropoffCity: o.dropoffCity,
            dropoffLat: o.dropoffLat,
            dropoffLng: o.dropoffLng,
            dropoffNotes: o.dropoffNotes,
            courierPayCents: o.deliveryFeeCents + o.tipCents,
          })
          .returning();
        if (!job) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      });
      return { ok: true };
    }),

  reject: roleProcedure
    .input(
      z.object({
        orderId: z.uuid(),
        reason: z.string().trim().min(2).max(200),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const o = await ctx.db.query.order.findFirst({
        where: eq(order.id, input.orderId),
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });
      requireStaff(ctx.roles, o.restaurantId);
      await ctx.db.transaction((tx) =>
        refundAndClose(tx, {
          orderId: o.id,
          to: "rejected",
          actorId: ctx.session.user.id,
          note: input.reason,
        }),
      );
      return { ok: true };
    }),

  markReady: roleProcedure
    .input(z.object({ orderId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const o = await ctx.db.query.order.findFirst({
        where: eq(order.id, input.orderId),
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });
      requireStaff(ctx.roles, o.restaurantId);
      await ctx.db.transaction((tx) =>
        moveOrder(tx, {
          orderId: o.id,
          to: "ready",
          actorId: ctx.session.user.id,
        }),
      );
      return { ok: true };
    }),

  /** The switch that pauses all new orders. */
  setOpen: roleProcedure
    .input(z.object({ restaurantId: z.uuid(), isOpen: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      await ctx.db
        .update(restaurant)
        .set({ isOpen: input.isOpen })
        .where(eq(restaurant.id, input.restaurantId));
      return { ok: true };
    }),

  // ------------------------------------------------------------- Menu

  menu: roleProcedure
    .input(z.object({ restaurantId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      const categories = await ctx.db.query.menuCategory.findMany({
        where: eq(menuCategory.restaurantId, input.restaurantId),
        orderBy: asc(menuCategory.position),
        with: {
          items: {
            orderBy: asc(menuItem.position),
            with: { optionGroups: { with: { options: true } } },
          },
        },
      });
      return categories.map((c) => ({
        id: c.id,
        name: c.name,
        items: c.items.map((i) => ({
          id: i.id,
          name: i.name,
          description: i.description,
          priceCents: i.priceCents,
          isAvailable: i.isAvailable,
          optionSummary: i.optionGroups
            .map((g) => `${g.name} (${g.options.length})`)
            .join(", "),
        })),
      }));
    }),

  addCategory: roleProcedure
    .input(
      z.object({
        restaurantId: z.uuid(),
        name: z.string().trim().min(1).max(40),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      const existing = await ctx.db.query.menuCategory.findMany({
        where: eq(menuCategory.restaurantId, input.restaurantId),
      });
      const [created] = await ctx.db
        .insert(menuCategory)
        .values({
          restaurantId: input.restaurantId,
          name: input.name,
          position: existing.length,
        })
        .returning();
      return { id: created?.id };
    }),

  saveItem: roleProcedure
    .input(MenuItemInput)
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      const category = await ctx.db.query.menuCategory.findFirst({
        where: and(
          eq(menuCategory.id, input.categoryId),
          eq(menuCategory.restaurantId, input.restaurantId),
        ),
        with: { items: true },
      });
      if (!category) throw new TRPCError({ code: "BAD_REQUEST" });

      const values = {
        categoryId: input.categoryId,
        name: input.name,
        description: input.description ?? null,
        priceCents: input.priceCents,
        isAvailable: input.isAvailable,
      };
      if (input.id) {
        await ctx.db
          .update(menuItem)
          .set(values)
          .where(
            and(
              eq(menuItem.id, input.id),
              eq(menuItem.restaurantId, input.restaurantId),
            ),
          );
        return { id: input.id };
      }
      const [created] = await ctx.db
        .insert(menuItem)
        .values({
          ...values,
          restaurantId: input.restaurantId,
          position: category.items.length,
        })
        .returning();
      return { id: created?.id };
    }),

  setItemAvailable: roleProcedure
    .input(
      z.object({
        restaurantId: z.uuid(),
        itemId: z.uuid(),
        isAvailable: z.boolean(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      await ctx.db
        .update(menuItem)
        .set({ isAvailable: input.isAvailable })
        .where(
          and(
            eq(menuItem.id, input.itemId),
            eq(menuItem.restaurantId, input.restaurantId),
          ),
        );
      return { ok: true };
    }),
} satisfies TRPCRouterRecord;
