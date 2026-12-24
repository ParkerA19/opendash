import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { and, asc, desc, eq, gt, gte, inArray, isNull, or } from "@opendash/db";
import {
  address,
  coop,
  delivery,
  invite,
  menuCategory,
  menuItem,
  option,
  optionGroup,
  order,
  orderEvent,
  orderProblem,
  restaurant,
  restaurantStaff,
} from "@opendash/db/schema";
import {
  AddressInput,
  DISH_STATES,
  KITCHEN_CANCEL_REASONS,
  MenuItemInput,
  MORE_MINUTES,
} from "@opendash/validators";

import type { Tx } from "../lib/db";
import { requireStaff } from "../lib/access";
import { dishState, dishValues, outOfChoices } from "../lib/dishes";
import { moveOrder, refundAndClose } from "../lib/flow";
import { advanceMatching } from "../lib/matching";
import { relocate, requireCityZip, spotOf } from "../lib/places";
import { describeProblem } from "../lib/problems";
import { foodNotes, foodRatings } from "../lib/ratings";
import { operatorContact } from "../lib/standing";
import { sweepUnanswered } from "../lib/tick";
import { dayLabel, nextOpening, openNow, startOfDay } from "../lib/time";
import { roleProcedure } from "../trpc";

/** The least a dish can cost once every choice is made. */
function lowestPriceCents(
  priceCents: number,
  groups: {
    minChoices: number;
    maxChoices: number;
    options: { extraCents: number }[];
  }[],
) {
  return groups.reduce((total, g) => {
    const extras = g.options.map((o) => o.extraCents).sort((a, b) => a - b);
    return (
      total +
      extras
        .slice(0, g.maxChoices)
        // Past the required choices only a discount makes it cheaper.
        .filter((extra, i) => i < g.minChoices || extra < 0)
        .reduce((sum, extra) => sum + extra, 0)
    );
  }, priceCents);
}

function belowZero(name: string) {
  return new TRPCError({
    code: "BAD_REQUEST",
    message: `With these choices ${name} could cost less than $0. Raise its price or make the discounts smaller.`,
  });
}

/** Holds a restaurant's menu, so two people can't rearrange it at once. */
async function lockMenu(tx: Tx, restaurantId: string) {
  await tx
    .select({ id: restaurant.id })
    .from(restaurant)
    .where(eq(restaurant.id, restaurantId))
    .for("update");
}

/** The list with one entry a place earlier or later. Null if it is missing. */
function moved(ids: string[], id: string, direction: "up" | "down") {
  const from = ids.indexOf(id);
  if (from < 0) return null;
  const to = from + (direction === "up" ? -1 : 1);
  const next = [...ids];
  const other = next[to];
  // Already first or last: nothing to do.
  if (other === undefined) return next;
  next[to] = id;
  next[from] = other;
  return next;
}

/** The place after the last one in a list. */
function nextPosition(rows: { position: number }[]) {
  return Math.max(-1, ...rows.map((r) => r.position)) + 1;
}

/** Everything restaurant staff do: the orders board and the menu editor. */
export const kitchenRouter = {
  /** The orders board: new, being prepared, and ready or just collected. */
  board: roleProcedure
    .input(z.object({ restaurantId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      const r = await ctx.db.query.restaurant.findFirst({
        where: eq(restaurant.id, input.restaurantId),
        with: { coop: true },
      });
      if (!r) throw new TRPCError({ code: "NOT_FOUND" });
      await advanceMatching(ctx.db, r.coopId);
      await sweepUnanswered(ctx.db, r.coopId);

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
          /** The kitchen's own switch. Customers also need it to be within hours. */
          isOpen: r.isOpen,
          /** Set while the operator has paused it, with how to get in touch. */
          paused: r.pausedAt ? await operatorContact(ctx.db, r.coopId) : null,
          outsideHours: openNow(r.hours) === false,
          /** When the hours start next, such as "tomorrow at 11:00 am". */
          opensNext: nextOpening(r.hours),
          prepMinutes: r.prepMinutes,
          /** True when cooking should wait until a driver has accepted. */
          cookAfterMatch: r.coop.cookAfterMatch,
          /** What cancelling costs once a driver has accepted. */
          cancellationPayCents: r.coop.cancellationPayCents,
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
                arrivedAt: o.delivery.arrivedAt,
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
        with: { restaurant: { with: { address: true } }, coop: true },
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });
      requireStaff(ctx.roles, o.restaurantId);

      const pickup = spotOf(o.restaurant.address);
      const now = Date.now();
      const readyAt = new Date(now + input.readyInMinutes * 60 * 1000);
      // Drivers are offered the order shortly before the food is ready, so
      // nobody is paid to wait. If the kitchen waits for a driver instead,
      // offers start at once.
      const matchFrom = o.coop.cookAfterMatch
        ? new Date(now)
        : new Date(
            Math.max(
              now,
              readyAt.getTime() - o.coop.dispatchLeadMinutes * 60 * 1000,
            ),
          );

      await ctx.db.transaction(async (tx) => {
        await moveOrder(tx, {
          orderId: o.id,
          to: "accepted",
          actorId: ctx.session.user.id,
          set: {
            estimatedReadyAt: readyAt,
            readyInMinutes: input.readyInMinutes,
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
            pickupLat: pickup.lat,
            pickupLng: pickup.lng,
            pickupApproximate: pickup.approximate,
            dropoffName: o.customerName,
            dropoffPhone: o.customerPhone,
            dropoffLine1: o.dropoffLine1,
            dropoffLine2: o.dropoffLine2,
            dropoffCity: o.dropoffCity,
            dropoffLat: o.dropoffLat,
            dropoffLng: o.dropoffLng,
            dropoffApproximate: o.dropoffApproximate,
            dropoffNotes: o.dropoffNotes,
            courierPayCents: o.deliveryPayCents + o.tipCents,
            basePayCents: o.deliveryPayCents,
            tipCents: o.tipCents,
            tripMiles: o.tripMiles,
            tripMinutes: o.tripMinutes,
            matchFrom,
            openToAllAt: new Date(
              matchFrom.getTime() + o.coop.openToAllSeconds * 1000,
            ),
          })
          .returning();
        if (!job) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      });
      await advanceMatching(ctx.db, o.coopId);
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
      const settings = await ctx.db.query.coop.findFirst({
        where: eq(coop.id, o.coopId),
      });
      await ctx.db.transaction(async (tx) => {
        await moveOrder(tx, {
          orderId: o.id,
          to: "ready",
          actorId: ctx.session.user.id,
        });
        // Food that is ready early should not wait for the planned time:
        // start offering the delivery to drivers now.
        const now = new Date();
        await tx
          .update(delivery)
          .set({
            matchFrom: now,
            openToAllAt: new Date(
              now.getTime() + (settings?.openToAllSeconds ?? 180) * 1000,
            ),
          })
          .where(
            and(
              eq(delivery.orderId, o.id),
              eq(delivery.status, "open"),
              gt(delivery.matchFrom, now),
            ),
          );
      });
      await advanceMatching(ctx.db, o.coopId);
      return { ok: true };
    }),

  /**
   * The kitchen is running late. The new time counts from the old one, or
   * from now when that has already passed. The customer and driver see it.
   */
  needMoreTime: roleProcedure
    .input(
      z.object({
        orderId: z.uuid(),
        minutes: z.literal([...MORE_MINUTES]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const o = await ctx.db.query.order.findFirst({
        where: eq(order.id, input.orderId),
        with: { coop: true },
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });
      requireStaff(ctx.roles, o.restaurantId);
      const readyAt = await ctx.db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(order)
          .where(eq(order.id, o.id))
          .for("update");
        if (current?.status !== "accepted") {
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "You can only change the time while an order is being prepared.",
          });
        }
        const now = Date.now();
        const next = new Date(
          Math.max(now, current.estimatedReadyAt?.getTime() ?? now) +
            input.minutes * 60 * 1000,
        );
        await tx
          .update(order)
          .set({
            estimatedReadyAt: next,
            delayMinutes: input.minutes,
            // Used if the clock only starts once a driver accepts.
            readyInMinutes: (current.readyInMinutes ?? 0) + input.minutes,
          })
          .where(eq(order.id, o.id));
        await tx.insert(orderEvent).values({
          orderId: o.id,
          subject: "order",
          fromStatus: "accepted",
          toStatus: "accepted",
          actorId: ctx.session.user.id,
          note: `Needs ${input.minutes} more minutes`,
        });
        // Drivers who have not been asked yet are asked later too.
        if (!o.coop.cookAfterMatch) {
          const matchFrom = new Date(
            Math.max(
              now,
              next.getTime() - o.coop.dispatchLeadMinutes * 60 * 1000,
            ),
          );
          await tx
            .update(delivery)
            .set({
              matchFrom,
              openToAllAt: new Date(
                matchFrom.getTime() + o.coop.openToAllSeconds * 1000,
              ),
            })
            .where(
              and(
                eq(delivery.orderId, o.id),
                eq(delivery.status, "open"),
                gt(delivery.matchFrom, new Date(now)),
              ),
            );
        }
        return next;
      });
      return { readyAt };
    }),

  /**
   * The kitchen can't make an order it accepted. The customer is refunded in
   * full and told why, and a driver who had accepted is paid a small amount
   * by the restaurant. Not possible once the food has been picked up.
   */
  cancelAccepted: roleProcedure
    .input(
      z.object({
        orderId: z.uuid(),
        reason: z.enum(["out_of_ingredient", "too_busy", "closing"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const o = await ctx.db.query.order.findFirst({
        where: eq(order.id, input.orderId),
        with: { restaurant: true, coop: true },
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });
      requireStaff(ctx.roles, o.restaurantId);
      await ctx.db.transaction((tx) =>
        refundAndClose(tx, {
          orderId: o.id,
          to: "cancelled",
          from: ["accepted", "ready"],
          actorId: ctx.session.user.id,
          note: `${o.restaurant.name} ${KITCHEN_CANCEL_REASONS[input.reason].customer}`,
          cancellationPayCents: o.coop.cancellationPayCents,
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
        orderBy: [asc(menuCategory.position), asc(menuCategory.id)],
        with: {
          items: {
            orderBy: [asc(menuItem.position), asc(menuItem.id)],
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
          state: dishState(i),
          /** A required choice has run out, so nobody can order this dish. */
          outOfChoices: outOfChoices(i),
          optionSummary: i.optionGroups
            .map((g) => `${g.name} (${g.options.length})`)
            .join(", "),
          optionGroups: i.optionGroups
            .sort((a, b) => a.position - b.position)
            .map((g) => ({
              id: g.id,
              name: g.name,
              minChoices: g.minChoices,
              maxChoices: g.maxChoices,
              options: g.options
                .sort((a, b) => a.position - b.position)
                .map((o) => ({
                  id: o.id,
                  name: o.name,
                  extraCents: o.extraCents,
                  isAvailable: o.isAvailable,
                })),
            })),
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
          position: nextPosition(existing),
        })
        .returning();
      return { id: created?.id };
    }),

  renameCategory: roleProcedure
    .input(
      z.object({
        restaurantId: z.uuid(),
        categoryId: z.uuid(),
        name: z.string().trim().min(1).max(40),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      const [renamed] = await ctx.db
        .update(menuCategory)
        .set({ name: input.name })
        .where(
          and(
            eq(menuCategory.id, input.categoryId),
            eq(menuCategory.restaurantId, input.restaurantId),
          ),
        )
        .returning();
      if (!renamed) throw new TRPCError({ code: "NOT_FOUND" });
      return { ok: true };
    }),

  /**
   * Deletes a section. One that still has dishes needs another section for
   * them to move to, so no dish is ever deleted by accident.
   */
  deleteCategory: roleProcedure
    .input(
      z.object({
        restaurantId: z.uuid(),
        categoryId: z.uuid(),
        moveItemsTo: z.uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      await ctx.db.transaction(async (tx) => {
        await lockMenu(tx, input.restaurantId);
        const sections = await tx.query.menuCategory.findMany({
          where: eq(menuCategory.restaurantId, input.restaurantId),
          with: {
            items: { orderBy: [asc(menuItem.position), asc(menuItem.id)] },
          },
        });
        const section = sections.find((c) => c.id === input.categoryId);
        if (!section) throw new TRPCError({ code: "NOT_FOUND" });
        if (section.items.length > 0) {
          const target = sections.find(
            (c) => c.id === input.moveItemsTo && c.id !== section.id,
          );
          if (!target) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: `${section.name} still has dishes. Move them to another section first.`,
            });
          }
          const start = nextPosition(target.items);
          for (const [i, item] of section.items.entries()) {
            await tx
              .update(menuItem)
              .set({ categoryId: target.id, position: start + i })
              .where(eq(menuItem.id, item.id));
          }
        }
        await tx.delete(menuCategory).where(eq(menuCategory.id, section.id));
      });
      return { ok: true };
    }),

  /** Moves a section one place up or down. */
  moveCategory: roleProcedure
    .input(
      z.object({
        restaurantId: z.uuid(),
        categoryId: z.uuid(),
        direction: z.enum(["up", "down"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      await ctx.db.transaction(async (tx) => {
        await lockMenu(tx, input.restaurantId);
        const sections = await tx.query.menuCategory.findMany({
          where: eq(menuCategory.restaurantId, input.restaurantId),
          orderBy: [asc(menuCategory.position), asc(menuCategory.id)],
        });
        const next = moved(
          sections.map((c) => c.id),
          input.categoryId,
          input.direction,
        );
        if (!next) throw new TRPCError({ code: "NOT_FOUND" });
        for (const [position, id] of next.entries()) {
          await tx
            .update(menuCategory)
            .set({ position })
            .where(eq(menuCategory.id, id));
        }
      });
      return { ok: true };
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
        // Left as it is when the form doesn't say.
        isAvailable: input.isAvailable,
      };
      if (input.id) {
        const inSection = category.items.some((i) => i.id === input.id);
        const groups = await ctx.db.query.optionGroup.findMany({
          where: eq(optionGroup.menuItemId, input.id),
          with: { options: true },
        });
        if (lowestPriceCents(input.priceCents, groups) < 0) {
          throw belowZero(input.name);
        }
        await ctx.db
          .update(menuItem)
          .set({
            ...values,
            // A dish that changes section goes to the end of the new one.
            ...(inSection ? {} : { position: nextPosition(category.items) }),
          })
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
          position: nextPosition(category.items),
        })
        .returning();
      return { id: created?.id };
    }),

  /** Available, sold out until the next day starts, or hidden. */
  setItemState: roleProcedure
    .input(
      z.object({
        restaurantId: z.uuid(),
        itemId: z.uuid(),
        state: z.enum(DISH_STATES),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      await ctx.db
        .update(menuItem)
        .set(dishValues(input.state))
        .where(
          and(
            eq(menuItem.id, input.itemId),
            eq(menuItem.restaurantId, input.restaurantId),
          ),
        );
      return { ok: true };
    }),

  /** Moves a dish one place up or down within its section. */
  moveItem: roleProcedure
    .input(
      z.object({
        restaurantId: z.uuid(),
        itemId: z.uuid(),
        direction: z.enum(["up", "down"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      await ctx.db.transaction(async (tx) => {
        await lockMenu(tx, input.restaurantId);
        const item = await tx.query.menuItem.findFirst({
          where: and(
            eq(menuItem.id, input.itemId),
            eq(menuItem.restaurantId, input.restaurantId),
          ),
        });
        if (!item) throw new TRPCError({ code: "NOT_FOUND" });
        const items = await tx.query.menuItem.findMany({
          where: eq(menuItem.categoryId, item.categoryId),
          orderBy: [asc(menuItem.position), asc(menuItem.id)],
        });
        const next = moved(
          items.map((i) => i.id),
          item.id,
          input.direction,
        );
        for (const [position, id] of (next ?? []).entries()) {
          await tx
            .update(menuItem)
            .set({ position })
            .where(eq(menuItem.id, id));
        }
      });
      return { ok: true };
    }),

  /** Deletes a dish for good. Past orders keep its name and price. */
  deleteItem: roleProcedure
    .input(z.object({ restaurantId: z.uuid(), itemId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      await ctx.db
        .delete(menuItem)
        .where(
          and(
            eq(menuItem.id, input.itemId),
            eq(menuItem.restaurantId, input.restaurantId),
          ),
        );
      return { ok: true };
    }),

  /** Marks one choice, such as "Avocado", sold out or back. */
  setOptionAvailable: roleProcedure
    .input(
      z.object({
        restaurantId: z.uuid(),
        optionId: z.uuid(),
        isAvailable: z.boolean(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      const found = await ctx.db.query.option.findFirst({
        where: eq(option.id, input.optionId),
        with: { group: { with: { menuItem: true } } },
      });
      if (found?.group.menuItem.restaurantId !== input.restaurantId) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "That choice was just changed. Refresh and try again.",
        });
      }
      await ctx.db
        .update(option)
        .set({ isAvailable: input.isAvailable })
        .where(eq(option.id, found.id));
      return { ok: true };
    }),

  /** Replaces the choices on one dish, such as "Filling: pick one". */
  saveOptions: roleProcedure
    .input(
      z.object({
        restaurantId: z.uuid(),
        itemId: z.uuid(),
        groups: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(40),
              minChoices: z.number().int().min(0).max(10),
              maxChoices: z.number().int().min(1).max(10),
              options: z
                .array(
                  z.object({
                    name: z.string().trim().min(1).max(40),
                    extraCents: z.number().int().min(-10000).max(10000),
                    /** False is sold out. */
                    isAvailable: z.boolean().default(true),
                  }),
                )
                .min(1)
                .max(20),
            }),
          )
          .max(8),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      const item = await ctx.db.query.menuItem.findFirst({
        where: and(
          eq(menuItem.id, input.itemId),
          eq(menuItem.restaurantId, input.restaurantId),
        ),
      });
      if (!item) throw new TRPCError({ code: "NOT_FOUND" });
      for (const g of input.groups) {
        if (g.maxChoices < g.minChoices) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `"${g.name}" asks for at least ${g.minChoices} but allows only ${g.maxChoices}. Raise the most a customer can choose.`,
          });
        }
        if (g.minChoices > g.options.length) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `"${g.name}" asks for at least ${g.minChoices} but has only ${g.options.length} to choose from. Add more choices.`,
          });
        }
      }
      if (lowestPriceCents(item.priceCents, input.groups) < 0) {
        throw belowZero(item.name);
      }
      await ctx.db.transaction(async (tx) => {
        await tx.delete(optionGroup).where(eq(optionGroup.menuItemId, item.id));
        for (const [gi, g] of input.groups.entries()) {
          const [group] = await tx
            .insert(optionGroup)
            .values({
              menuItemId: item.id,
              name: g.name,
              minChoices: g.minChoices,
              maxChoices: g.maxChoices,
              position: gi,
            })
            .returning();
          if (!group) continue;
          await tx.insert(option).values(
            g.options.map((o, oi) => ({
              optionGroupId: group.id,
              name: o.name,
              extraCents: o.extraCents,
              isAvailable: o.isAvailable,
              position: oi,
            })),
          );
        }
      });
      return { ok: true };
    }),

  // ---------------------------------------------- Restaurant page and account

  /** What customers see about the restaurant, plus who can sign in for it. */
  profile: roleProcedure
    .input(z.object({ restaurantId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const mine = requireStaff(ctx.roles, input.restaurantId);
      const r = await ctx.db.query.restaurant.findFirst({
        where: eq(restaurant.id, input.restaurantId),
        with: {
          address: true,
          coop: true,
          staff: { with: { user: true } },
          invites: { where: isNull(invite.acceptedAt) },
        },
      });
      if (!r) throw new TRPCError({ code: "NOT_FOUND" });
      return {
        id: r.id,
        name: r.name,
        slug: r.slug,
        cuisine: r.cuisine,
        description: r.description,
        phone: r.phone,
        prepMinutes: r.prepMinutes,
        hours: r.hours ?? null,
        operatorName: r.coop.name,
        address: {
          line1: r.address.line1,
          line2: r.address.line2,
          city: r.address.city,
          state: r.address.state,
          postalCode: r.address.postalCode,
          /** Only the middle of the ZIP code is known, not the door. */
          approximate: r.address.approximate || r.address.lat == null,
        },
        staff: r.staff.map((s) => ({
          userId: s.userId,
          name: s.user.name,
          email: s.user.email,
          role: s.role,
          isMe: s.userId === ctx.session.user.id,
          /** Only an owner can remove people, and not themselves. */
          canRemove: mine.role === "owner" && s.userId !== ctx.session.user.id,
        })),
        pendingInvites: r.invites.map((i) => ({ id: i.id, email: i.email })),
      };
    }),

  updateProfile: roleProcedure
    .input(
      z.object({
        restaurantId: z.uuid(),
        name: z.string().trim().min(2).max(80),
        cuisine: z.string().trim().max(60).optional(),
        description: z.string().trim().max(280).optional(),
        phone: z.string().trim().max(20).optional(),
        prepMinutes: z.number().int().min(5).max(120),
        address: AddressInput,
        hours: z
          .array(z.tuple([z.string(), z.string()]).nullable())
          .length(7)
          .nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      const r = await ctx.db.query.restaurant.findFirst({
        where: eq(restaurant.id, input.restaurantId),
        with: { address: true },
      });
      if (!r) throw new TRPCError({ code: "NOT_FOUND" });
      requireCityZip(input.address.postalCode);
      const spot = await relocate(r.address, input.address);
      await ctx.db.transaction(async (tx) => {
        await tx
          .update(restaurant)
          .set({
            name: input.name,
            cuisine: input.cuisine ?? null,
            description: input.description ?? null,
            phone: input.phone ?? null,
            prepMinutes: input.prepMinutes,
            hours: input.hours,
          })
          .where(eq(restaurant.id, r.id));
        await tx
          .update(address)
          .set({
            line1: input.address.line1,
            line2: input.address.line2 ?? null,
            city: input.address.city,
            state: input.address.state,
            postalCode: input.address.postalCode,
            ...spot,
          })
          .where(eq(address.id, r.addressId));
      });
      return { ok: true };
    }),

  inviteStaff: roleProcedure
    .input(z.object({ restaurantId: z.uuid(), email: z.email() }))
    .mutation(async ({ ctx, input }) => {
      const mine = requireStaff(ctx.roles, input.restaurantId);
      await ctx.db.insert(invite).values({
        email: input.email.toLowerCase(),
        role: "restaurant_staff",
        coopId: mine.coopId,
        restaurantId: input.restaurantId,
        invitedBy: ctx.session.user.id,
      });
      return { ok: true };
    }),

  removeStaff: roleProcedure
    .input(z.object({ restaurantId: z.uuid(), userId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      await ctx.db.transaction(async (tx) => {
        // Locked, so two owners removing each other can't leave nobody.
        const staff = await tx
          .select()
          .from(restaurantStaff)
          .where(eq(restaurantStaff.restaurantId, input.restaurantId))
          .orderBy(asc(restaurantStaff.id))
          .for("update");
        const owners = staff.filter((s) => s.role === "owner");
        if (!owners.some((s) => s.userId === ctx.session.user.id)) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only an owner of the restaurant can remove people.",
          });
        }
        if (owners.length === 1 && owners[0]?.userId === input.userId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "A restaurant needs at least one owner.",
          });
        }
        if (input.userId === ctx.session.user.id) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "You can't remove yourself.",
          });
        }
        await tx
          .delete(restaurantStaff)
          .where(
            and(
              eq(restaurantStaff.restaurantId, input.restaurantId),
              eq(restaurantStaff.userId, input.userId),
            ),
          );
      });
      return { ok: true };
    }),

  /** Earnings by day, week and month, top dishes and past orders. */
  sales: roleProcedure
    .input(z.object({ restaurantId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      requireStaff(ctx.roles, input.restaurantId);
      const since = startOfDay(29);
      const found = await ctx.db.query.order.findMany({
        where: and(
          eq(order.restaurantId, input.restaurantId),
          inArray(order.status, [
            "accepted",
            "ready",
            "picked_up",
            "delivered",
            // Picked up but never arrived. The food is still paid for.
            "failed",
            "cancelled",
          ]),
          gte(order.placedAt, since),
        ),
        orderBy: desc(order.placedAt),
        with: {
          items: true,
          ledger: true,
          problems: { orderBy: desc(orderProblem.createdAt) },
        },
      });
      /** What came off the restaurant's money, as a positive amount. */
      const taken = (
        o: (typeof found)[number],
        reason: "refund" | "cancellation_pay",
      ) =>
        o.ledger
          .filter((l) => l.recipientType === "restaurant")
          .filter((l) => l.reason === reason)
          .reduce((s, l) => s - l.amountCents, 0);
      const rows = found.filter((o) => o.status !== "cancelled");
      const total = (from: Date) => {
        const recent = found.filter((o) => (o.placedAt ?? o.createdAt) >= from);
        const mine = recent.filter((o) => o.status !== "cancelled");
        const cents = mine.reduce((s, o) => s + o.subtotalCents, 0);
        const refundCents = recent.reduce((s, o) => s + taken(o, "refund"), 0);
        const cancelledCents = recent.reduce(
          (s, o) => s + taken(o, "cancellation_pay"),
          0,
        );
        return {
          cents,
          orders: mine.length,
          /** Refunds to customers that this restaurant paid for. */
          refundCents,
          /** Paid to drivers for orders cancelled after they accepted. */
          cancelledCents,
          /** What is left for the restaurant. */
          keptCents: cents - refundCents - cancelledCents,
        };
      };
      const days = Array.from({ length: 14 }, (_, i) => {
        const from = startOfDay(13 - i);
        const to = startOfDay(12 - i);
        const mine = rows.filter((o) => {
          const at = o.placedAt ?? o.createdAt;
          return at >= from && (i === 13 || at < to);
        });
        return {
          day: dayLabel(from),
          cents: mine.reduce((s, o) => s + o.subtotalCents, 0),
          orders: mine.length,
        };
      });
      const dishes = new Map<string, { quantity: number; cents: number }>();
      for (const o of rows) {
        for (const i of o.items) {
          const d = dishes.get(i.name) ?? { quantity: 0, cents: 0 };
          d.quantity += i.quantity;
          d.cents += i.quantity * i.unitPriceCents;
          dishes.set(i.name, d);
        }
      }
      const [ratings, notes] = await Promise.all([
        foodRatings(ctx.db, [input.restaurantId]),
        foodNotes(ctx.db, input.restaurantId),
      ]);
      return {
        /** Thumbs for the food over the last 100 delivered orders. */
        rating: ratings.get(input.restaurantId) ?? { up: 0, down: 0 },
        ratingNotes: notes,
        today: total(startOfDay()),
        week: total(startOfDay(6)),
        month: total(since),
        days,
        topDishes: [...dishes.entries()]
          .map(([name, d]) => ({ name, ...d }))
          .sort((a, b) => b.quantity - a.quantity)
          .slice(0, 8),
        // Cancelled orders are only listed when they cost something.
        orders: found
          .filter(
            (o) => o.status !== "cancelled" || taken(o, "cancellation_pay") > 0,
          )
          .slice(0, 40)
          .map((o) => ({
            id: o.id,
            number: o.number,
            status: o.status,
            placedAt: o.placedAt,
            subtotalCents: o.subtotalCents,
            items: o.items.reduce((s, i) => s + i.quantity, 0),
            refundCents: taken(o, "refund"),
            cancelledCents: taken(o, "cancellation_pay"),
            problems: o.problems.map((p) => describeProblem(p, o.items)),
          })),
      };
    }),
} satisfies TRPCRouterRecord;
