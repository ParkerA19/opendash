import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { and, desc, eq, inArray } from "@opendash/db";
import {
  courierProfile,
  ledgerEntry,
  menuItem,
  order,
  orderEvent,
  orderItem,
  orderItemOption,
  payment,
  restaurant,
  user,
} from "@opendash/db/schema";
import { computeTotals, PlaceOrderInput } from "@opendash/validators";

import { moveOrder } from "../lib/flow";
import { charge } from "../lib/payments";
import { protectedProcedure, roleProcedure } from "../trpc";

export const orderRouter = {
  /**
   * Places and pays for an order. Prices come from the database, never from
   * the browser, and are copied onto the order so later menu edits cannot
   * change it.
   */
  place: protectedProcedure
    .input(PlaceOrderInput)
    .mutation(async ({ ctx, input }) => {
      const r = await ctx.db.query.restaurant.findFirst({
        where: eq(restaurant.id, input.restaurantId),
        with: { coop: true },
      });
      if (!r) throw new TRPCError({ code: "NOT_FOUND" });
      if (!r.isOpen) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `${r.name} is not taking orders right now.`,
        });
      }

      const items = await ctx.db.query.menuItem.findMany({
        where: and(
          eq(menuItem.restaurantId, r.id),
          inArray(
            menuItem.id,
            input.lines.map((l) => l.menuItemId),
          ),
        ),
        with: { optionGroups: { with: { options: true } } },
      });
      const byId = new Map(items.map((i) => [i.id, i]));

      const priced = input.lines.map((line) => {
        const item = byId.get(line.menuItemId);
        if (!item) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Something in your cart is no longer on the menu.",
          });
        }
        if (!item.isAvailable) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `${item.name} just sold out. Remove it to continue.`,
          });
        }
        const chosen = new Set(line.optionIds);
        const options: {
          groupName: string;
          name: string;
          extraCents: number;
        }[] = [];
        for (const group of item.optionGroups) {
          const picks = group.options.filter((o) => chosen.has(o.id));
          if (
            picks.length < group.minChoices ||
            picks.length > group.maxChoices
          ) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Choose ${group.minChoices === group.maxChoices ? group.minChoices : `${group.minChoices} to ${group.maxChoices}`} for "${group.name}" on ${item.name}.`,
            });
          }
          for (const pick of picks) {
            chosen.delete(pick.id);
            options.push({
              groupName: group.name,
              name: pick.name,
              extraCents: pick.extraCents,
            });
          }
        }
        if (chosen.size > 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `An option chosen for ${item.name} no longer exists.`,
          });
        }
        const unitPriceCents =
          item.priceCents + options.reduce((sum, o) => sum + o.extraCents, 0);
        return { line, item, options, unitPriceCents };
      });

      const subtotalCents = priced.reduce(
        (sum, p) => sum + p.unitPriceCents * p.line.quantity,
        0,
      );
      const totals = computeTotals({
        subtotalCents,
        tipCents: input.tipCents,
        fees: r.coop,
      });

      return ctx.db.transaction(async (tx) => {
        const [created] = await tx
          .insert(order)
          .values({
            coopId: r.coopId,
            customerId: ctx.session.user.id,
            restaurantId: r.id,
            status: "pending_payment",
            customerName: input.name,
            customerPhone: input.phone,
            dropoffLine1: input.dropoff.line1,
            dropoffLine2: input.dropoff.line2,
            dropoffCity: input.dropoff.city,
            dropoffState: input.dropoff.state,
            dropoffPostalCode: input.dropoff.postalCode,
            dropoffNotes: input.dropoff.notes,
            note: input.note,
            ...totals,
          })
          .returning();
        if (!created) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        for (const p of priced) {
          const [row] = await tx
            .insert(orderItem)
            .values({
              orderId: created.id,
              menuItemId: p.item.id,
              name: p.item.name,
              unitPriceCents: p.unitPriceCents,
              quantity: p.line.quantity,
              note: p.line.note,
            })
            .returning();
          if (row && p.options.length > 0) {
            await tx
              .insert(orderItemOption)
              .values(p.options.map((o) => ({ ...o, orderItemId: row.id })));
          }
        }
        await tx.insert(orderEvent).values({
          orderId: created.id,
          subject: "order",
          toStatus: "pending_payment",
          actorId: ctx.session.user.id,
        });

        const paid = await charge({ amountCents: totals.totalCents });
        await tx.insert(payment).values({
          orderId: created.id,
          provider: paid.provider,
          providerPaymentId: paid.providerPaymentId,
          amountCents: totals.totalCents,
          processingFeeCents: paid.processingFeeCents,
          status: "succeeded",
        });

        // Every cent of the payment, by who receives it. The card fee comes
        // out of whichever side the co-op has chosen to absorb it.
        const fee = paid.processingFeeCents;
        const coopPays = r.coop.processingPaidBy === "coop";
        await tx.insert(ledgerEntry).values([
          {
            orderId: created.id,
            recipientType: "restaurant",
            recipientId: r.id,
            amountCents: totals.subtotalCents - (coopPays ? 0 : fee),
            reason: "food",
          },
          {
            orderId: created.id,
            recipientType: "courier",
            recipientId: null,
            amountCents: totals.deliveryFeeCents,
            reason: "delivery_fee",
          },
          {
            orderId: created.id,
            recipientType: "courier",
            recipientId: null,
            amountCents: totals.tipCents,
            reason: "tip",
          },
          {
            orderId: created.id,
            recipientType: "coop",
            recipientId: r.coopId,
            amountCents:
              totals.serviceFeeCents + totals.taxCents - (coopPays ? fee : 0),
            reason: "service_fee",
          },
          {
            orderId: created.id,
            recipientType: "processor",
            recipientId: paid.provider,
            amountCents: fee,
            reason: "processing_fee",
          },
        ]);

        await moveOrder(tx, {
          orderId: created.id,
          to: "placed",
          actorId: ctx.session.user.id,
          set: { placedAt: new Date() },
        });

        // Remember the name and phone for next time.
        await tx
          .update(user)
          .set({ name: input.name, phone: input.phone })
          .where(eq(user.id, ctx.session.user.id));

        return { id: created.id, number: created.number };
      });
    }),

  /** The signed-in customer's own orders, newest first. */
  mine: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db.query.order.findMany({
      where: eq(order.customerId, ctx.session.user.id),
      orderBy: desc(order.createdAt),
      limit: 20,
      with: { restaurant: true },
    });
    return rows.map((o) => ({
      id: o.id,
      number: o.number,
      status: o.status,
      totalCents: o.totalCents,
      placedAt: o.placedAt,
      restaurantName: o.restaurant.name,
    }));
  }),

  /**
   * One order in full. Visible to its customer, the restaurant's staff, the
   * courier delivering it and the co-op's admins, and to nobody else.
   */
  byId: roleProcedure
    .input(z.object({ id: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const o = await ctx.db.query.order.findFirst({
        where: eq(order.id, input.id),
        with: {
          restaurant: { with: { address: true } },
          coop: true,
          items: { with: { options: true } },
          events: { orderBy: orderEvent.createdAt },
          delivery: { with: { courier: true } },
          ledger: true,
          payments: true,
        },
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });

      const me = ctx.session.user.id;
      const isCustomer = o.customerId === me;
      const isStaff = ctx.roles.restaurants.some(
        (r) => r.id === o.restaurantId,
      );
      const isCourier = o.delivery?.courierId === me;
      const isAdmin = ctx.roles.adminOf.some((a) => a.coopId === o.coopId);
      if (!isCustomer && !isStaff && !isCourier && !isAdmin) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const courier = o.delivery?.courier;
      const profile = courier
        ? await ctx.db.query.courierProfile.findFirst({
            where: eq(courierProfile.userId, courier.id),
          })
        : null;

      const sum = (type: (typeof o.ledger)[number]["recipientType"]) =>
        o.ledger
          .filter((l) => l.recipientType === type)
          .reduce((total, l) => total + l.amountCents, 0);

      return {
        id: o.id,
        number: o.number,
        status: o.status,
        placedAt: o.placedAt,
        estimatedReadyAt: o.estimatedReadyAt,
        note: o.note,
        customerName: o.customerName,
        customerPhone:
          isCustomer || isAdmin || isCourier ? o.customerPhone : null,
        dropoff: {
          line1: o.dropoffLine1,
          line2: o.dropoffLine2,
          city: o.dropoffCity,
          state: o.dropoffState,
          postalCode: o.dropoffPostalCode,
          notes: o.dropoffNotes,
        },
        totals: {
          subtotalCents: o.subtotalCents,
          deliveryFeeCents: o.deliveryFeeCents,
          serviceFeeCents: o.serviceFeeCents,
          taxCents: o.taxCents,
          tipCents: o.tipCents,
          totalCents: o.totalCents,
        },
        restaurant: {
          id: o.restaurant.id,
          name: o.restaurant.name,
          slug: o.restaurant.slug,
          phone: o.restaurant.phone,
          line1: o.restaurant.address.line1,
        },
        coopName: o.coop.name,
        items: o.items.map((i) => ({
          id: i.id,
          name: i.name,
          quantity: i.quantity,
          unitPriceCents: i.unitPriceCents,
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
        })),
        delivery: o.delivery
          ? {
              id: o.delivery.id,
              status: o.delivery.status,
              courierFirstName: courier?.name.split(" ")[0] ?? null,
              vehicle: profile?.vehicle ?? null,
              pickedUpAt: o.delivery.pickedUpAt,
              deliveredAt: o.delivery.deliveredAt,
            }
          : null,
        paymentProvider: o.payments[0]?.provider ?? null,
        refunded: o.payments.some((p) => p.status === "refunded"),
        // Where the money went. Empty once an order is refunded.
        ledger:
          o.ledger.length > 0
            ? {
                restaurantCents: sum("restaurant"),
                courierCents: sum("courier"),
                coopCents: sum("coop"),
                processorCents: sum("processor"),
              }
            : null,
      };
    }),
} satisfies TRPCRouterRecord;
