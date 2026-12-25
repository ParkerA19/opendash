import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { and, asc, desc, eq, gte, inArray, isNull, sql } from "@opendash/db";
import {
  address,
  courierProfile,
  delivery,
  menuItem,
  message,
  option,
  optionGroup,
  order,
  orderEvent,
  orderItem,
  orderItemOption,
  orderProblem,
  orderRating,
  payment,
  restaurant,
  THUMBS,
  user,
} from "@opendash/db/schema";
import {
  asksForItems,
  computeTotals,
  deliveryPriceCents,
  formulaPayCents,
  PlaceOrderInput,
  RATE_HOURS,
  REPORT_HOURS,
  ReportProblemInput,
} from "@opendash/validators";

import { orderAgain } from "../lib/again";
import { arrivalWindow } from "../lib/arrival";
import { dishState } from "../lib/dishes";
import { doorWait } from "../lib/door";
import { PriceChangedError } from "../lib/errors";
import { moveOrder, refundAndClose } from "../lib/flow";
import { advanceMatching } from "../lib/matching";
import { settle, writeLedger } from "../lib/money";
import { hold } from "../lib/payments";
import { deliveryProblem, locateFor, tripFor } from "../lib/places";
import { describeProblem } from "../lib/problems";
import { inRatingWindow } from "../lib/ratings";
import { autoCancelAt, sweepUnanswered } from "../lib/tick";
import { takingOrders } from "../lib/time";
import { protectedProcedure, publicProcedure, roleProcedure } from "../trpc";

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

/** Whether the restaurant has taken too long to answer, not counting a choice to wait. */
function noAnswerNotice(o: {
  status: string;
  placedAt: Date | null;
  keepWaitingAt: Date | null;
  coop: { restaurantNoticeSeconds: number };
}) {
  if (o.status !== "placed" || !o.placedAt) return false;
  const since = Math.max(o.placedAt.getTime(), o.keepWaitingAt?.getTime() ?? 0);
  return Date.now() - since >= o.coop.restaurantNoticeSeconds * 1000;
}

/** The kitchen has accepted but only starts cooking once a driver accepts. */
function waitingToCook(o: {
  status: string;
  delivery: { courierId: string | null } | null;
  coop: { cookAfterMatch: boolean };
}) {
  return (
    o.coop.cookAfterMatch &&
    o.status === "accepted" &&
    o.delivery?.courierId == null
  );
}

/** Whether it is still soon enough after delivery to report a problem. */
function inReportWindow(deliveredAt: Date | null | undefined) {
  return (
    deliveredAt != null &&
    Date.now() - deliveredAt.getTime() <= REPORT_HOURS * 60 * 60 * 1000
  );
}

/** Orders that are over, one way or another, and can be ordered again. */
const OVER = ["delivered", "failed", "rejected", "cancelled"];

function canOrderAgain(o: {
  status: string;
  restaurant: { removedAt: Date | null };
}) {
  return OVER.includes(o.status) && o.restaurant.removedAt == null;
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
          .object({
            line1: z.string().max(120),
            postalCode: z.string().max(12),
            lat: z.number().min(-90).max(90).optional(),
            lng: z.number().min(-180).max(180).optional(),
          })
          .optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const r = await ctx.db.query.restaurant.findFirst({
        where: eq(restaurant.id, input.restaurantId),
        with: { coop: true, address: true },
      });
      if (!r) throw new TRPCError({ code: "NOT_FOUND" });
      const me = ctx.session?.user.id;
      const spot =
        input.dropoff && me
          ? await locateFor(ctx.db, me, input.dropoff)
          : { lat: null, lng: null, approximate: false };
      const { rates, trip } = tripFor(r, spot);
      return {
        deliveryFeeCents: deliveryPriceCents(trip, rates),
        driverPayCents: formulaPayCents(trip, rates),
        trip,
        /** Why the restaurant can't take an order now, or null when it can. */
        closedMessage: takingOrders(r).message,
        /** Why it can't be delivered to this address, or null when it can. */
        addressMessage: input.dropoff
          ? deliveryProblem(r, input.dropoff.postalCode, trip)
          : null,
        fees: {
          serviceFeeBps: r.coop.serviceFeeBps,
          passProcessingFee: r.coop.passProcessingFee,
        },
      };
    }),

  /**
   * Places and pays for an order. Prices come from the database, never from
   * the browser, and are copied onto the order so later menu edits cannot
   * change it. If they come to more than the customer was shown, nothing is
   * placed and they are asked again.
   */
  place: protectedProcedure
    .input(PlaceOrderInput)
    .mutation(async ({ ctx, input }) => {
      // Sent again after a lost reply: hand back the order already placed.
      const sameCheckout = and(
        eq(order.customerId, ctx.session.user.id),
        eq(order.idempotencyKey, input.idempotencyKey),
      );
      const already = await ctx.db.query.order.findFirst({
        where: sameCheckout,
      });
      if (already) return { id: already.id, number: already.number };

      const r = await ctx.db.query.restaurant.findFirst({
        where: eq(restaurant.id, input.restaurantId),
        with: { coop: true, address: true },
      });
      if (!r) throw new TRPCError({ code: "NOT_FOUND" });
      const taking = takingOrders(r);
      if (!taking.open) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: taking.message,
        });
      }

      const spot = await locateFor(ctx.db, ctx.session.user.id, input.dropoff);
      const { rates, trip } = tripFor(r, spot);
      const undeliverable = deliveryProblem(r, input.dropoff.postalCode, trip);
      if (undeliverable) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: undeliverable,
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
        const state = dishState(item);
        if (state === "hidden") {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `${item.name} is not on the menu right now. Remove it to continue.`,
          });
        }
        if (state === "sold_out_today") {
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
          const gone = picks.find((o) => !o.isAvailable);
          if (gone) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: `${gone.name} just sold out. Remove ${item.name} from your cart, then add it again with another choice.`,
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
      // The most this order can cost. It is held on the card now and the
      // final amount is charged at delivery.
      const totals = computeTotals({
        subtotalCents,
        deliveryFeeCents: deliveryPriceCents(trip, rates),
        tipCents: input.tipCents,
        fees: r.coop,
      });
      if (totals.totalCents > input.expectedTotalCents) {
        const cause = new PriceChangedError(totals.totalCents);
        throw new TRPCError({
          code: "CONFLICT",
          message: cause.message,
          cause,
        });
      }
      const estimate = settle(
        totals,
        formulaPayCents(trip, rates),
        r.coop.passProcessingFee,
      );

      return ctx.db.transaction(async (tx) => {
        // Held until the order is in, so the operator can't pause or remove
        // the restaurant halfway through.
        const [still] = await tx
          .select()
          .from(restaurant)
          .where(eq(restaurant.id, r.id))
          .for("share");
        const now = still ? takingOrders({ ...still, hours: null }) : null;
        if (!now?.open) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: now?.message ?? "This restaurant is no longer here.",
          });
        }
        const [created] = await tx
          .insert(order)
          .values({
            coopId: r.coopId,
            customerId: ctx.session.user.id,
            restaurantId: r.id,
            status: "pending_payment",
            idempotencyKey: input.idempotencyKey,
            customerName: input.name,
            customerPhone: input.phone,
            dropoffLine1: input.dropoff.line1,
            dropoffLine2: input.dropoff.line2,
            dropoffCity: input.dropoff.city,
            dropoffState: input.dropoff.state,
            dropoffPostalCode: input.dropoff.postalCode,
            dropoffNotes: input.dropoff.notes,
            dropoffLat: spot.lat,
            dropoffLng: spot.lng,
            dropoffApproximate: spot.approximate,
            note: input.note,
            ...totals,
            holdCents: totals.totalCents,
            deliveryPayCents: estimate.payCents,
            deliveryRefundCents: estimate.refundCents,
            tripMiles: trip.miles,
            tripMinutes: trip.minutes,
          })
          .onConflictDoNothing({
            target: [order.customerId, order.idempotencyKey],
          })
          .returning();
        if (!created) {
          // The same checkout arrived twice at once and the other one won.
          const twin = await tx.query.order.findFirst({ where: sameCheckout });
          if (!twin) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
          return { id: twin.id, number: twin.number };
        }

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
            ...spot,
          });
        } else if (!spot.approximate) {
          // It may have been saved before its exact position was known.
          await tx.update(address).set(spot).where(eq(address.id, known.id));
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
      with: {
        restaurant: true,
        coop: true,
        delivery: {
          with: { courier: { columns: { name: true } } },
        },
      },
    });
    // Only orders with a driver on them can have a message to read.
    const chatting = rows
      .filter((o) =>
        ["claimed", "picked_up"].includes(o.delivery?.status ?? ""),
      )
      .map((o) => o.id);
    const unread =
      chatting.length > 0
        ? await ctx.db.query.message.findMany({
            columns: { id: true, orderId: true },
            where: and(
              inArray(message.orderId, chatting),
              eq(message.senderRole, "courier"),
              isNull(message.readAt),
            ),
          })
        : [];
    return rows.map((o) => ({
      id: o.id,
      number: o.number,
      status: o.status,
      totalCents: o.totalCents,
      placedAt: o.placedAt,
      restaurantName: o.restaurant.name,
      canOrderAgain: canOrderAgain(o),
      courierFirstName: o.delivery?.courier?.name.split(" ")[0] ?? null,
      /** The driver is at the restaurant. */
      arrived: !!o.delivery?.arrivedAt,
      /** The driver is at the door and waiting for an answer. */
      atDoor:
        o.delivery?.status === "picked_up" && !!o.delivery.doorWaitStartedAt,
      leftAtDoor: o.delivery?.leftAtDoor ?? false,
      noDriverNotice: noDriverNotice(o),
      /** Accepted, but not being cooked until a driver accepts too. */
      waitingToCook: waitingToCook(o),
      /** Messages from the driver the customer hasn't opened yet. */
      unreadIds: unread.filter((m) => m.orderId === o.id).map((m) => m.id),
    }));
  }),

  /**
   * One order in full. Visible to its customer, the restaurant's staff, the
   * driver delivering it and the operator, and to nobody else. A driver sees
   * how to reach the customer only while they are on the delivery.
   */
  byId: roleProcedure
    .input(z.object({ id: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const found = await ctx.db.query.order.findFirst({
        where: eq(order.id, input.id),
        columns: { coopId: true, status: true },
      });
      if (!found) throw new TRPCError({ code: "NOT_FOUND" });
      if (found.status === "placed") {
        await sweepUnanswered(ctx.db, found.coopId);
      }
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
          problems: { orderBy: desc(orderProblem.createdAt) },
          rating: true,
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

      const onDelivery =
        o.delivery?.status === "claimed" || o.delivery?.status === "picked_up";
      const canContact =
        isCustomer || isAdmin || isStaff || (isCourier && onDelivery);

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
                // A driver's chat starts when they took the delivery.
                !isCustomer && o.delivery?.claimedAt
                  ? gte(message.createdAt, o.delivery.claimedAt)
                  : undefined,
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
        /**
         * When the food should reach the customer, or null when that can't be
         * said honestly yet.
         */
        arrival: o.delivery?.doorWaitStartedAt
          ? null
          : arrivalWindow(
              {
                status: o.status,
                estimatedReadyAt: o.estimatedReadyAt,
                tripMinutes: o.tripMinutes,
                pickedUpAt: o.delivery?.pickedUpAt ?? null,
                hasDriver: o.delivery?.courierId != null,
                arrivedAt: o.delivery?.arrivedAt ?? null,
                waitingToCook: waitingToCook(o),
                driver: driverSpot(profile),
                pickup: point(
                  o.delivery?.pickupLat ?? null,
                  o.delivery?.pickupLng ?? null,
                ),
              },
              o.coop,
            ),
        /** Accepted, but not being cooked until a driver accepts too. */
        waitingToCook: waitingToCook(o),
        /** Extra minutes the kitchen asked for, while it is still cooking. */
        delayMinutes: o.status === "accepted" ? o.delayMinutes : null,
        note: o.note,
        customerName: o.customerName,
        customerPhone:
          isCustomer || isAdmin || (isCourier && onDelivery)
            ? o.customerPhone
            : null,
        dropoff: {
          line1: o.dropoffLine1,
          line2: canContact ? o.dropoffLine2 : null,
          city: o.dropoffCity,
          state: o.dropoffState,
          postalCode: o.dropoffPostalCode,
          notes: canContact ? o.dropoffNotes : null,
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
          /** Given back since the charge. */
          refundedCents: o.payments.reduce((s, p) => s + p.refundedCents, 0),
        },
        tripMiles: o.tripMiles,
        waitingForDriver,
        noDriverNotice: notice,
        /** The restaurant is slow to answer, so the customer gets a choice. */
        noAnswerNotice: isCustomer && noAnswerNotice(o),
        /** When it is cancelled for them if the restaurant never answers. */
        autoCancelAt:
          o.status === "placed" && o.placedAt
            ? autoCancelAt(o.placedAt, o.coop.restaurantNoticeSeconds)
            : null,
        /** A customer can cancel until the kitchen accepts, or when no driver is found. */
        canCancel: isCustomer && (o.status === "placed" || notice),
        chat: {
          open: (isCustomer || isCourier) && onDelivery,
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
              /** The pin is only the middle of the ZIP code, not the door. */
              pickupApproximate: o.delivery.pickupApproximate,
              dropoffApproximate: o.delivery.dropoffApproximate,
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
              leftAtDoor: o.delivery.leftAtDoor,
              failReason: o.delivery.failReason,
              doorWait: await doorWait(ctx.db, o.delivery),
            }
          : null,
        /** What the customer reported. Not shown to the driver. */
        problems:
          isCustomer || isStaff || isAdmin
            ? o.problems.map((p) => describeProblem(p, o.items))
            : [],
        canReportProblem:
          isCustomer &&
          o.status === "delivered" &&
          inReportWindow(o.delivery?.deliveredAt) &&
          !o.problems.some((p) => p.status === "open"),
        canOrderAgain: isCustomer && canOrderAgain(o),
        /** The customer's own answers. Nobody else reads them here. */
        rating:
          isCustomer && o.rating
            ? {
                food: o.rating.food,
                foodNote: o.rating.foodNote,
                delivery: o.rating.delivery,
                deliveryNote: o.rating.deliveryNote,
              }
            : null,
        canRate:
          isCustomer &&
          o.status === "delivered" &&
          inRatingWindow(o.delivery?.deliveredAt),
        paymentProvider: o.payments[0]?.provider ?? null,
        refunded: o.payments.some((p) => p.status === "refunded"),
        // Where the customer's money went. Empty when they paid nothing.
        ledger:
          o.ledger.length > 0 &&
          !["failed", "rejected", "cancelled"].includes(o.status)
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
      await ctx.db.transaction(async (tx) => {
        // Held until the cancel is done, so a driver can't take the delivery
        // in between. Drivers lock the delivery before the order too.
        await tx
          .select({ id: delivery.id })
          .from(delivery)
          .where(eq(delivery.orderId, input.id))
          .for("update");
        // Then the order, so either the kitchen's accept or this cancel wins.
        await tx
          .select({ id: order.id })
          .from(order)
          .where(eq(order.id, input.id))
          .for("update");
        const o = await tx.query.order.findFirst({
          where: and(
            eq(order.id, input.id),
            eq(order.customerId, ctx.session.user.id),
          ),
          with: { delivery: true, coop: true },
        });
        if (!o) throw new TRPCError({ code: "NOT_FOUND" });
        if (o.status === "cancelled" || o.status === "rejected") {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "This order was already cancelled. You were not charged.",
          });
        }
        const noDriver = noDriverNotice(o);
        if (o.status !== "placed" && !noDriver) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message:
              "The kitchen has already started on this order, so it can't be cancelled here.",
          });
        }
        await refundAndClose(tx, {
          orderId: o.id,
          to: "cancelled",
          from: noDriver ? ["accepted", "ready"] : ["placed"],
          actorId: ctx.session.user.id,
          note: noDriver
            ? "Cancelled by the customer: no driver found"
            : "Cancelled by the customer",
        });
      });
      return { ok: true };
    }),

  /** The customer says something was wrong with a delivered order. */
  reportProblem: protectedProcedure
    .input(ReportProblemInput)
    .mutation(async ({ ctx, input }) => {
      const o = await ctx.db.query.order.findFirst({
        where: and(
          eq(order.id, input.orderId),
          eq(order.customerId, ctx.session.user.id),
        ),
        with: { items: true, delivery: true },
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });
      if (o.status !== "delivered") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "You can report a problem once the order is delivered.",
        });
      }
      if (!inReportWindow(o.delivery?.deliveredAt)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `Problems can be reported for ${REPORT_HOURS} hours after delivery.`,
        });
      }
      const items = asksForItems(input.kind) ? input.items : [];
      const seen = new Set<string>();
      for (const pick of items) {
        const item = o.items.find((i) => i.id === pick.orderItemId);
        if (
          !item ||
          pick.quantity > item.quantity ||
          seen.has(pick.orderItemId)
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Pick only items that were in this order.",
          });
        }
        seen.add(pick.orderItemId);
      }
      const [created] = await ctx.db
        .insert(orderProblem)
        .values({ orderId: o.id, kind: input.kind, items, note: input.note })
        .onConflictDoNothing()
        .returning();
      if (!created) {
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "You already reported a problem with this order. We will reply here.",
        });
      }
      return { id: created.id };
    }),

  /**
   * Thumbs up or down for the food or the delivery, with an optional note.
   * Sending it again changes the answer. A note that is left out stays as it
   * was, and an empty one is removed.
   */
  rate: protectedProcedure
    .input(
      z.object({
        orderId: z.uuid(),
        about: z.enum(["food", "delivery"]),
        thumb: z.enum(THUMBS),
        note: z.string().trim().max(300).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const o = await ctx.db.query.order.findFirst({
        where: and(
          eq(order.id, input.orderId),
          eq(order.customerId, ctx.session.user.id),
        ),
        with: { delivery: true },
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });
      if (o.status !== "delivered") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "You can rate an order once it is delivered.",
        });
      }
      if (!inRatingWindow(o.delivery?.deliveredAt)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `Orders can be rated for ${RATE_HOURS} hours after delivery.`,
        });
      }
      const note = input.note === undefined ? undefined : input.note || null;
      const answer =
        input.about === "food"
          ? { food: input.thumb, foodNote: note }
          : { delivery: input.thumb, deliveryNote: note };
      await ctx.db
        .insert(orderRating)
        .values({ orderId: o.id, ...answer })
        .onConflictDoUpdate({
          target: orderRating.orderId,
          set: { ...answer, updatedAt: new Date() },
        });
      return { ok: true };
    }),

  /**
   * A past order as a new cart: today's prices, only what can be ordered now,
   * and a sentence for everything that had to change. Orders nothing.
   */
  again: protectedProcedure
    .input(z.object({ id: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const o = await ctx.db.query.order.findFirst({
        where: and(
          eq(order.id, input.id),
          eq(order.customerId, ctx.session.user.id),
        ),
        with: { restaurant: true, items: { with: { options: true } } },
      });
      if (!o) throw new TRPCError({ code: "NOT_FOUND" });
      const taking = takingOrders(o.restaurant);
      if (o.restaurant.removedAt) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `${o.restaurant.name} is no longer on OpenDash, so you can’t order from it again.`,
        });
      }
      const menu = await ctx.db.query.menuItem.findMany({
        where: eq(menuItem.restaurantId, o.restaurantId),
        with: {
          optionGroups: {
            orderBy: asc(optionGroup.position),
            with: { options: { orderBy: asc(option.position) } },
          },
        },
      });
      return {
        restaurant: {
          id: o.restaurant.id,
          slug: o.restaurant.slug,
          name: o.restaurant.name,
        },
        /** Why it can't take an order now and when it opens, or null. */
        closedMessage: taking.message,
        note: o.note ?? "",
        ...orderAgain(o.items, menu),
      };
    }),

  /** The customer chooses to keep waiting for a driver or for an answer. */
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
