import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { asc, eq } from "@opendash/db";
import {
  menuCategory,
  menuItem,
  option,
  optionGroup,
  restaurant,
} from "@opendash/db/schema";
import { deliveryPriceCents, estimateTrip } from "@opendash/validators";

import { ratesOf } from "../lib/money";
import { takingOrders } from "../lib/time";
import { publicProcedure } from "../trpc";

export const restaurantRouter = {
  /** Every restaurant customers can browse, open ones first. */
  list: publicProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db.query.restaurant.findMany({
      with: { coop: true, items: true },
      orderBy: asc(restaurant.name),
    });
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
          prepMinutes: r.prepMinutes,
          /** The price of the shortest delivery. The real one is shown at checkout. */
          deliveryFromCents: deliveryPriceCents(
            { ...estimateTrip(0, rates), assumed: false },
            rates,
          ),
          coopName: r.coop.name,
          /** Dish names, so search can find a restaurant by what it serves. */
          dishes: r.items.map((i) => i.name),
        };
      })
      .sort((a, b) => Number(b.isOpen) - Number(a.isOpen));
  }),

  /** One restaurant with its whole menu, ready for a customer to order from. */
  bySlug: publicProcedure
    .input(z.object({ slug: z.string() }))
    .query(async ({ ctx, input }) => {
      const r = await ctx.db.query.restaurant.findFirst({
        where: eq(restaurant.slug, input.slug),
        with: {
          coop: true,
          address: true,
          categories: {
            orderBy: asc(menuCategory.position),
            with: {
              items: {
                orderBy: asc(menuItem.position),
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
        categories: r.categories.map((c) => ({
          id: c.id,
          name: c.name,
          items: c.items.map((i) => ({
            id: i.id,
            name: i.name,
            description: i.description,
            priceCents: i.priceCents,
            isAvailable: i.isAvailable,
            optionGroups: i.optionGroups.map((g) => ({
              id: g.id,
              name: g.name,
              minChoices: g.minChoices,
              maxChoices: g.maxChoices,
              options: g.options.map((o) => ({
                id: o.id,
                name: o.name,
                extraCents: o.extraCents,
              })),
            })),
          })),
        })),
      };
    }),
} satisfies TRPCRouterRecord;
