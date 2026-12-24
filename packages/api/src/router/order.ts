import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { and, desc, eq, inArray, isNull, sql } from "@opendash/db";
import {
  address,
  courierProfile,
  menuItem,
  message,
  order,
  orderEvent,
  orderItem,
  orderItemOption,
  payment,
  restaurant,
  user,
} from "@opendash/db/schema";
import {
  computeTotals,
  deliveryPriceCents,
  estimateTrip,
  formulaPayCents,
  PlaceOrderInput,
  straightLineMiles,
} from "@opendash/validators";

import type { DbOrTx } from "../lib/db";
import { moveOrder, refundAndClose } from "../lib/flow";
import { advanceMatching } from "../lib/matching";
import { ratesOf, settle, writeLedger } from "../lib/money";
import { hold } from "../lib/payments";
import { protectedProcedure, publicProcedure, roleProcedure } from "../trpc";

/**
 * Where an address is on the map. There is no geocoding service yet, so this
 * only knows addresses the customer has saved with a position.
 */
async function findCoords(
  db: DbOrTx,
  userId: string | null,
  dropoff: { line1: string; postalCode: string },
) {
  if (!userId) return { lat: null, lng: null };
  const saved = await db.query.address.findFirst({
    where: and(
      eq(address.userId, userId),
      eq(sql`lower(${address.line1})`, dropoff.line1.trim().toLowerCase()),
      eq(address.postalCode, dropoff.postalCode.trim()),
    ),
  });
  return { lat: saved?.lat ?? null, lng: saved?.lng ?? null };
}

/** Whether the customer has waited long enough to be told and given a choice. */
function noDriverNotice(o: {
  keepWaitingAt: Date | null;
  delivery: { status: string; matchFrom: Date | null; createdAt: Date } | null;
  coop: { noDriverNoticeSeconds: number };
}) {
  if (o.delivery?.status !== "open") return false;
  const since = Math.max(
    (o.delivery.matchFrom ?? o.delivery.createdAt).getTime(),
    o.keepWaitingAt?.getTime() ?? 0,
  );
  return Date.now() - since >= o.coop.noDriverNoticeSeconds * 1000;
}

/** A map point, or null when either coordinate is missing. */
function point(lat: number | null, lng: number | null) {
  return lat != null && lng != null ? { lat, lng } : null;
}

function driverSpot(
  profile:
    | {
        lastLat: number | null;
        lastLng: number | null;
        lastSeenAt: Date | null;
      }
    | null
    | undefined,
) {
  const at = point(profile?.lastLat ?? null, profile?.lastLng ?? null);
  const seenAt = profile?.lastSeenAt;
  if (!at || !seenAt || Date.now() - seenAt.getTime() > 10 * 60_000) {
    return null;
  }
  return { ...at, seenAt };
}

export const orderRouter = {
  /**
   * The delivery price for an address, before anything is ordered. It is
   * fixed once shown: the final charge can only be lower.
   */
  quote: publicProcedure
    .input(
      z.object({
        restaurantId: z.uuid(),
        dropoff: z
          .object({ line1: z.string(), postalCode: z.string() })
          .optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const r = await ctx.db.query.restaurant.findFirst({
        where: eq(restaurant.id, input.restaurantId),
        with: { coop: true, address: true },
      });
      if (!r) throw new TRPCError({ code: "NOT_FOUND" });
      const rates = ratesOf(r.coop);
      const coords = input.dropoff
        ? await findCoords(ctx.db, ctx.session?.user.id ?? null, input.dropoff)
        : { lat: null, lng: null };
      const trip = estimateTrip(straightLineMiles(r.address, coords), rates);
      return {
        deliveryFeeCents: deliveryPriceCents(trip, rates),
        driverPayCents: formulaPayCents(trip, rates),
        trip,
        fees: {
          serviceFeeBps: r.coop.serviceFeeBps,
          passProcessingFee: r.coop.passProcessingFee,
        },
      };
    }),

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
        with: { coop: true, address: true },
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
      const rates = ratesOf(r.coop);
      const coords = await findCoords(
        ctx.db,
        ctx.session.user.id,
        input.dropoff,
      );
      const trip = estimateTrip(straightLineMiles(r.address, coords), rates);
      // The most this order can cost. It is held on the card now and the
      // final amount is charged at delivery.
      const totals = computeTotals({
        subtotalCents,
        deliveryFeeCents: deliveryPriceCents(trip, rates),
        tipCents: input.tipCents,
        fees: r.coop,
      });
      const estimate = settle(
        totals,
        formulaPayCents(trip, rates),
        r.coop.passProcessingFee,
      );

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
            dropoffLat: coords.lat,
            dropoffLng: coords.lng,
            note: input.note,
            ...totals,
            holdCents: totals.totalCents,
            deliveryPayCents: estimate.payCents,
            deliveryRefundCents: estimate.refundCents,
            tripMiles: trip.miles,
            tripMinutes: trip.minutes,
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

        const held = await hold({ amountCents: totals.totalCents });
        await tx.insert(payment).values({
          orderId: created.id,
          provider: held.provider,
          providerPaymentId: held.providerPaymentId,
          amountCents: totals.totalCents,
          authorizedCents: totals.totalCents,
          processingFeeCents: estimate.cardCostCents,
          status: "authorized",
        });
        // Written from the estimate now and again, for real, at delivery.
        await writeLedger(tx, {
          orderId: created.id,
          restaurantId: r.id,
          coopId: r.coopId,
          courierId: null,
          provider: held.provider,
          subtotalCents: totals.subtotalCents,
          tipCents: totals.tipCents,
          settled: estimate,
        });

        await moveOrder(tx, {
          orderId: created.id,
          to: "placed",
          actorId: ctx.session.user.id,
          set: { placedAt: new Date() },
        });

        // Remember the name, phone and address for next time.
        await tx
          .update(user)
          .set({ name: input.name, phone: input.phone })
          .where(eq(user.id, ctx.session.user.id));
        const known = await tx.query.address.findFirst({
          where: and(
            eq(address.userId, ctx.session.user.id),
            eq(sql`lower(${address.line1})`, input.dropoff.line1.toLowerCase()),
            eq(address.postalCode, input.dropoff.postalCode),
          ),
        });
        if (!known) {
          await tx.insert(address).values({
            userId: ctx.session.user.id,
            line1: input.dropoff.line1,
            line2: input.dropoff.line2,
            city: input.dropoff.city,
            state: input.dropoff.state,
            postalCode: input.dropoff.postalCode,
            notes: input.dropoff.notes,
          });
        }

        return { id: created.id, number: created.number };
      });
    }),

  /** The signed-in customer's own orders, newest first. */
  mine: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db.query.order.findMany({
      where: eq(order.customerId, ctx.session.user.id),
      orderBy: desc(order.createdAt),
      limit: 50,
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
      if (o.delivery?.status === "open") {
        await advanceMatching(ctx.db, o.coopId);
      }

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

      const unread =
        isCustomer || isCourier
          ? await ctx.db.$count(
              message,
              and(
                eq(message.orderId, o.id),
                eq(message.senderRole, isCustomer ? "courier" : "customer"),
                isNull(message.readAt),
              ),
            )
          : 0;
      const waitingForDriver = o.delivery?.status === "open";
      const notice = noDriverNotice(o);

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
          processingFeeCents: o.processingFeeCents,
          totalCents: o.totalCents,
          /** The most that could be charged, held on the card at checkout. */
          holdCents: o.holdCents,
          /** What the driver gets before the tip. An estimate until settled. */
          deliveryPayCents: o.deliveryPayCents,
          /** The part of the delivery price the customer is not charged. */
          deliveryRefundCents: o.deliveryRefundCents,
          settled: o.settledAt != null,
        },
        tripMiles: o.tripMiles,
        waitingForDriver,
        noDriverNotice: notice,
        /** A customer can cancel until the kitchen accepts, or when no driver is found. */
        canCancel: isCustomer && (o.status === "placed" || notice),
        chat: {
          open:
            (isCustomer || isCourier) &&
            (o.delivery?.status === "claimed" ||
              o.delivery?.status === "picked_up"),
          unread,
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
              arrivedAt: o.delivery.arrivedAt,
              pickedUpAt: o.delivery.pickedUpAt,
              pickup: point(o.delivery.pickupLat, o.delivery.pickupLng),
              dropoff: point(o.delivery.dropoffLat, o.delivery.dropoffLng),
              /**
               * Where the driver is, shared only while they are on this
               * delivery and only when the position is recent.
               */
              driver:
                o.delivery.status === "claimed" ||
                o.delivery.status === "picked_up"
                  ? driverSpot(profile)
                  : null,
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

  /** The customer cancels and gets everything back. */
  cancel: protectedProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const o = await ctx.db.query.order.findFirst({
        where: and(
          eq(order.id, input.id),
          eq(order.customerId, ctx.session.user.id),
        ),
        with: { delivery: true, coop: true },
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });
      const noDriver = noDriverNotice(o);
      if (o.status !== "placed" && !noDriver) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "The kitchen has already started on this order, so it can't be cancelled here.",
        });
      }
      await ctx.db.transaction((tx) =>
        refundAndClose(tx, {
          orderId: o.id,
          to: "cancelled",
          actorId: ctx.session.user.id,
          note: noDriver
            ? "Cancelled by the customer: no driver found"
            : "Cancelled by the customer",
        }),
      );
      return { ok: true };
    }),

  /** The customer chooses to keep waiting for a driver. */
  keepWaiting: protectedProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .update(order)
        .set({ keepWaitingAt: new Date() })
        .where(
          and(
            eq(order.id, input.id),
            eq(order.customerId, ctx.session.user.id),
          ),
        );
      return { ok: true };
    }),
} satisfies TRPCRouterRecord;
