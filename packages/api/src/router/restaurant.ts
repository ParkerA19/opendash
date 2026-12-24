import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { and, asc, desc, eq, isNull } from "@opendash/db";
import {
  address,
  menuCategory,
  menuItem,
  option,
  optionGroup,
  order,
  restaurant,
} from "@opendash/db/schema";
import { deliveryPriceCents, estimateTrip } from "@opendash/validators";

import type { Db } from "../lib/db";
import { canOrder } from "../lib/dishes";
import { ratesOf } from "../lib/money";
import { deliveryProblem, locateFor, tripFor } from "../lib/places";
import { takingOrders } from "../lib/time";
import { publicProcedure } from "../trpc";

/** Where this person would have food sent: the address checkout starts with. */
async function usualDropoff(db: Db, userId: string) {
  const [last, saved] = await Promise.all([
    db.query.order.findFirst({
      where: eq(order.customerId, userId),
      orderBy: desc(order.createdAt),
    }),
    db.query.address.findFirst({
      where: eq(address.userId, userId),
      orderBy: desc(address.createdAt),
    }),
  ]);
  const at = last
    ? { line1: last.dropoffLine1, postalCode: last.dropoffPostalCode }
    : saved;
  if (!at) return null;
  return {
    line1: at.line1,
    postalCode: at.postalCode,
    spot: await locateFor(db, userId, {
      line1: at.line1,
      postalCode: at.postalCode,
    }),
  };
}

export const restaurantRouter = {
  /** Every restaurant customers can browse, the ones that can deliver first. */
  list: publicProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db.query.restaurant.findMany({
      where: isNull(restaurant.removedAt),
      with: { coop: true, items: true, address: true },
      orderBy: asc(restaurant.name),
    });
    const home = ctx.session?.user
      ? await usualDropoff(ctx.db, ctx.session.user.id)
      : null;
    return rows
      .map((r) => {
        const rates = ratesOf(r.coop);
        return {
          id: r.id,
          slug: r.slug,
          name: r.name,
          cuisine: r.cuisine,
          description: r.description,
          // Taking orders means switched on and, if hours are set, inside them.
          isOpen: takingOrders(r).open,
          /** Paused by the operator, which is not the same as closed. */
          unavailable: r.pausedAt != null,
          prepMinutes: r.prepMinutes,
          /** The customer's usual address, when it is too far to deliver to. */
          tooFarFrom:
            home &&
            deliveryProblem(r, home.postalCode, tripFor(r, home.spot).trip)
              ? home.line1
              : null,
          /** The price of the shortest delivery. The real one is shown at checkout. */
          deliveryFromCents: deliveryPriceCents(
            { ...estimateTrip(0, rates), assumed: false },
            rates,
          ),
          coopName: r.coop.name,
          /** Dish names, so search can find a restaurant by what it serves. */
          dishes: r.items.filter((i) => i.isAvailable).map((i) => i.name),
        };
      })
      .sort(
        (a, b) =>
          Number(!!a.tooFarFrom) - Number(!!b.tooFarFrom) ||
          Number(b.isOpen) - Number(a.isOpen),
      );
  }),

  /** One restaurant with its whole menu, ready for a customer to order from. */
  bySlug: publicProcedure
    .input(z.object({ slug: z.string() }))
    .query(async ({ ctx, input }) => {
      const r = await ctx.db.query.restaurant.findFirst({
        where: and(
          eq(restaurant.slug, input.slug),
          isNull(restaurant.removedAt),
        ),
        with: {
          coop: true,
          address: true,
          categories: {
            orderBy: [asc(menuCategory.position), asc(menuCategory.id)],
            with: {
              items: {
                // Hidden dishes are left out completely.
                where: eq(menuItem.isAvailable, true),
                orderBy: [asc(menuItem.position), asc(menuItem.id)],
                with: {
                  optionGroups: {
                    orderBy: asc(optionGroup.position),
                    with: { options: { orderBy: asc(option.position) } },
                  },
                },
              },
            },
          },
        },
      });
      if (!r) throw new TRPCError({ code: "NOT_FOUND" });
      const taking = takingOrders(r);
      return {
        id: r.id,
        slug: r.slug,
        name: r.name,
        cuisine: r.cuisine,
        description: r.description,
        isOpen: taking.open,
        /** Paused by the operator, which is not the same as closed. */
        unavailable: r.pausedAt != null,
        /** Why it is closed and when it opens, or null while it is open. */
        closedMessage: taking.message,
        hours: r.hours ?? null,
        phone: r.phone,
        line1: r.address.line1,
        prepMinutes: r.prepMinutes,
        city: r.address.city,
        state: r.address.state,
        coopName: r.coop.name,
        fees: {
          serviceFeeBps: r.coop.serviceFeeBps,
          passProcessingFee: r.coop.passProcessingFee,
        },
        categories: r.categories
          .filter((c) => c.items.length > 0)
          .map((c) => ({
            id: c.id,
            name: c.name,
            items: c.items.map((i) => ({
              id: i.id,
              name: i.name,
              description: i.description,
              priceCents: i.priceCents,
              /** False shows as sold out. */
              isAvailable: canOrder(i),
              optionGroups: i.optionGroups.map((g) => ({
                id: g.id,
                name: g.name,
                minChoices: g.minChoices,
                maxChoices: g.maxChoices,
                options: g.options.map((o) => ({
                  id: o.id,
                  name: o.name,
                  extraCents: o.extraCents,
                  /** False shows as sold out. */
                  isAvailable: o.isAvailable,
                })),
              })),
            })),
          })),
      };
    }),
} satisfies TRPCRouterRecord;
