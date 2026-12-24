import { TRPCError } from "@trpc/server";

import type { DeliveryStatus, OrderStatus } from "@opendash/db/schema";
import type { PayRates } from "@opendash/validators";
import { and, eq, inArray } from "@opendash/db";
import {
  courierProfile,
  delivery,
  deliveryOffer,
  ledgerEntry,
  order,
  orderEvent,
  payment,
} from "@opendash/db/schema";
import { finalPayCents, formatCents } from "@opendash/validators";

import type { Tx } from "./db";
import {
  ratesOf,
  settle,
  writeCancellationPay,
  writeFailedLedger,
  writeLedger,
} from "./money";
import { capture, refund } from "./payments";

/** The only moves an order may make. Anything else is refused. */
export const ORDER_MOVES: Record<OrderStatus, OrderStatus[]> = {
  pending_payment: ["placed", "cancelled"],
  placed: ["accepted", "rejected", "cancelled"],
  accepted: ["ready", "picked_up", "cancelled"],
  ready: ["picked_up", "cancelled"],
  picked_up: ["delivered", "failed"],
  delivered: [],
  failed: [],
  rejected: [],
  cancelled: [],
};

/** A claimed delivery can go back to open when a courier hands it back. */
export const DELIVERY_MOVES: Record<DeliveryStatus, DeliveryStatus[]> = {
  open: ["claimed", "failed"],
  claimed: ["open", "picked_up", "failed"],
  picked_up: ["delivered", "failed"],
  delivered: [],
  failed: [],
};

export async function moveOrder(
  tx: Tx,
  input: {
    orderId: string;
    to: OrderStatus;
    /** Narrows the statuses it may move from, such as only "placed". */
    from?: OrderStatus[];
    actorId: string | null;
    note?: string;
    set?: Partial<typeof order.$inferInsert>;
  },
) {
  // Locked, so two people pressing at once cannot both succeed: the second
  // waits here and then sees what the first one did.
  const [current] = await tx
    .select()
    .from(order)
    .where(eq(order.id, input.orderId))
    .for("update");
  if (!current) throw new TRPCError({ code: "NOT_FOUND" });

  const allowedFrom = (Object.keys(ORDER_MOVES) as OrderStatus[]).filter(
    (from) =>
      ORDER_MOVES[from].includes(input.to) &&
      (!input.from || input.from.includes(from)),
  );
  const [updated] = await tx
    .update(order)
    .set({ ...input.set, status: input.to })
    .where(and(eq(order.id, input.orderId), inArray(order.status, allowedFrom)))
    .returning();
  if (!updated) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `This order is ${current.status.replace("_", " ")} and can't be changed that way.`,
    });
  }
  await tx.insert(orderEvent).values({
    orderId: input.orderId,
    subject: "order",
    fromStatus: current.status,
    toStatus: input.to,
    actorId: input.actorId,
    note: input.note,
  });
  return updated;
}

export async function moveDelivery(
  tx: Tx,
  input: {
    deliveryId: string;
    to: DeliveryStatus;
    from?: DeliveryStatus[];
    actorId: string | null;
    note?: string;
    set?: Partial<typeof delivery.$inferInsert>;
    /** Extra condition, such as "still assigned to this courier". */
    courierId?: string;
  },
) {
  const current = await tx.query.delivery.findFirst({
    where: eq(delivery.id, input.deliveryId),
  });
  if (!current) throw new TRPCError({ code: "NOT_FOUND" });

  const allowedFrom =
    input.from ??
    (Object.keys(DELIVERY_MOVES) as DeliveryStatus[]).filter((from) =>
      DELIVERY_MOVES[from].includes(input.to),
    );
  const [updated] = await tx
    .update(delivery)
    .set({ ...input.set, status: input.to })
    .where(
      and(
        eq(delivery.id, input.deliveryId),
        inArray(delivery.status, allowedFrom),
        input.courierId ? eq(delivery.courierId, input.courierId) : undefined,
      ),
    )
    .returning();
  if (!updated) {
    throw new TRPCError({
      code: "CONFLICT",
      message:
        current.status === "claimed" && input.to === "claimed"
          ? "Another driver already took this delivery."
          : "This delivery has changed. Refresh and try again.",
    });
  }
  await tx.insert(orderEvent).values({
    orderId: current.orderId,
    deliveryId: current.id,
    subject: "delivery",
    fromStatus: current.status,
    toStatus: input.to,
    actorId: input.actorId,
    note: input.note,
  });
  return updated;
}

/** Points the courier's share of an order at a courier, or at nobody. */
export async function assignCourierLedger(
  tx: Tx,
  orderId: string,
  courierId: string | null,
) {
  await tx
    .update(ledgerEntry)
    .set({ recipientId: courierId })
    .where(
      and(
        eq(ledgerEntry.orderId, orderId),
        eq(ledgerEntry.recipientType, "courier"),
      ),
    );
}

/** Lets go of the hold on the card, so the customer is never charged. */
async function releaseHold(tx: Tx, orderId: string) {
  await tx
    .update(payment)
    .set({ status: "refunded" })
    .where(
      and(
        eq(payment.orderId, orderId),
        inArray(payment.status, ["authorized", "succeeded"]),
      ),
    );
}

/**
 * Ends an order before pickup: refunds the payment, clears the ledger and
 * fails any delivery that is still in progress. With cancellationPayCents, a
 * driver who had already accepted is paid that much by the restaurant.
 */
export async function refundAndClose(
  tx: Tx,
  input: {
    orderId: string;
    to: "rejected" | "cancelled";
    from?: OrderStatus[];
    actorId: string | null;
    note?: string;
    cancellationPayCents?: number;
  },
) {
  // The delivery is locked before the order, the same way round as a driver
  // picking it up, so the two can't block each other.
  await tx
    .select({ id: delivery.id })
    .from(delivery)
    .where(eq(delivery.orderId, input.orderId))
    .for("update");
  const updated = await moveOrder(tx, input);
  await releaseHold(tx, input.orderId);
  await tx.delete(ledgerEntry).where(eq(ledgerEntry.orderId, input.orderId));
  const job = await tx.query.delivery.findFirst({
    where: eq(delivery.orderId, input.orderId),
  });
  if (job && (job.status === "open" || job.status === "claimed")) {
    const payCents =
      job.status === "claimed" ? (input.cancellationPayCents ?? 0) : 0;
    await moveDelivery(tx, {
      deliveryId: job.id,
      to: "failed",
      actorId: input.actorId,
      note: `Order ${input.to}`,
      set: {
        failedAt: new Date(),
        failReason: "order_cancelled",
        basePayCents: payCents,
        tipCents: 0,
        courierPayCents: payCents,
      },
    });
    if (job.courierId && payCents > 0) {
      await writeCancellationPay(tx, {
        orderId: input.orderId,
        restaurantId: updated.restaurantId,
        courierId: job.courierId,
        payCents,
      });
    }
    await tx
      .update(deliveryOffer)
      .set({ status: "expired", respondedAt: new Date() })
      .where(
        and(
          eq(deliveryOffer.deliveryId, job.id),
          eq(deliveryOffer.status, "pending"),
        ),
      );
    if (job.courierId) {
      await tx
        .update(courierProfile)
        .set({ state: "available" })
        .where(eq(courierProfile.userId, job.courierId));
    }
  }
  return updated;
}

/** What a driver earns before the tip for a trip that ended at this moment. */
function tripPayCents(
  o: Pick<typeof order.$inferSelect, "tripMiles" | "tripMinutes"> & {
    coop: PayRates;
  },
  job: typeof delivery.$inferSelect,
  ended: Date,
) {
  const rates = ratesOf(o.coop);
  const trip = {
    miles: o.tripMiles ?? rates.fallbackTripTenthMiles / 10,
    minutes: o.tripMinutes ?? 1,
    assumed: o.tripMiles == null,
  };
  const started = job.claimedAt ?? job.createdAt;
  const actualMinutes = Math.max(
    0,
    (ended.getTime() - started.getTime()) / 60000,
  );
  return finalPayCents(trip, rates, actualMinutes);
}

/** Ends a delivery at the customer's door and charges for the order. */
export async function completeDelivery(
  tx: Tx,
  input: {
    deliveryId: string;
    actorId: string;
    /** Set when a driver does it: they have to be the one on the delivery. */
    courierId?: string;
    note?: string;
    leftAtDoor?: boolean;
  },
) {
  const job = await moveDelivery(tx, {
    deliveryId: input.deliveryId,
    to: "delivered",
    from: ["picked_up"],
    courierId: input.courierId,
    actorId: input.actorId,
    note: input.note,
    set: { deliveredAt: new Date(), leftAtDoor: input.leftAtDoor ?? false },
  });
  if (job.orderId) {
    await moveOrder(tx, {
      orderId: job.orderId,
      to: "delivered",
      actorId: input.actorId,
      note: input.note,
    });
    await settleOrder(tx, job.orderId);
  }
  if (job.courierId) {
    await tx
      .update(courierProfile)
      .set({ state: "available" })
      .where(eq(courierProfile.userId, job.courierId));
  }
}

/**
 * Ends a delivery that went wrong after pickup. The customer is not charged.
 * The driver is paid for the trip and the restaurant for the food, both by
 * the operator. The tip was the customer's money, so it goes back with the
 * rest.
 */
export async function failDelivery(
  tx: Tx,
  input: {
    deliveryId: string;
    reason: "driver_issue" | "food_issue" | "operator";
    actorId: string;
    courierId?: string;
    note?: string;
  },
) {
  const now = new Date();
  const job = await moveDelivery(tx, {
    deliveryId: input.deliveryId,
    to: "failed",
    from: ["picked_up"],
    courierId: input.courierId,
    actorId: input.actorId,
    note: input.note,
    set: {
      failedAt: now,
      failReason: input.reason,
      // The operator already knows about one they ended themselves.
      failSeenAt: input.reason === "operator" ? now : null,
    },
  });
  if (!job.orderId) return { payCents: job.basePayCents };
  await moveOrder(tx, {
    orderId: job.orderId,
    to: "failed",
    actorId: input.actorId,
    note: input.note,
  });
  await releaseHold(tx, job.orderId);
  const o = await tx.query.order.findFirst({
    where: eq(order.id, job.orderId),
    with: { coop: true },
  });
  if (!o) throw new TRPCError({ code: "NOT_FOUND" });
  const payCents = tripPayCents(o, job, now);
  await tx
    .update(delivery)
    .set({ basePayCents: payCents, tipCents: 0, courierPayCents: payCents })
    .where(eq(delivery.id, job.id));
  await writeFailedLedger(tx, {
    orderId: o.id,
    restaurantId: o.restaurantId,
    coopId: o.coopId,
    courierId: job.courierId,
    subtotalCents: o.subtotalCents,
    payCents,
  });
  if (job.courierId) {
    await tx
      .update(courierProfile)
      // Someone whose bike just broke shouldn't be offered the next trip.
      .set({ state: input.reason === "driver_issue" ? "offline" : "available" })
      .where(eq(courierProfile.userId, job.courierId));
  }
  return { payCents };
}

/**
 * Gives back part of a delivered order's charge. A restaurant pays at most
 * what it was paid for the food, and the operator covers anything above
 * that. The driver's pay and tip are never touched.
 */
export async function refundPart(
  tx: Tx,
  input: {
    orderId: string;
    amountCents: number;
    paidBy: "restaurant" | "operator";
    idempotencyKey: string;
  },
) {
  // Locked, so two refunds at once can't add up to more than was paid.
  const [charge] = await tx
    .select()
    .from(payment)
    .where(
      and(eq(payment.orderId, input.orderId), eq(payment.status, "succeeded")),
    )
    .for("update");
  const leftCents = charge ? charge.amountCents - charge.refundedCents : 0;
  if (!charge || input.amountCents > leftCents) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        leftCents > 0
          ? `You can refund at most ${formatCents(leftCents)}, which is what the customer paid.`
          : "This order has already been refunded in full.",
    });
  }
  const o = await tx.query.order.findFirst({
    where: eq(order.id, input.orderId),
    with: { ledger: true },
  });
  if (!o) throw new TRPCError({ code: "NOT_FOUND" });
  const foodLeftCents = o.ledger
    .filter((l) => l.recipientType === "restaurant")
    .reduce((sum, l) => sum + l.amountCents, 0);
  const restaurantCents =
    input.paidBy === "restaurant"
      ? Math.min(input.amountCents, Math.max(0, foodLeftCents))
      : 0;
  const operatorCents = input.amountCents - restaurantCents;

  await refund({
    providerPaymentId: charge.providerPaymentId,
    amountCents: input.amountCents,
    idempotencyKey: input.idempotencyKey,
  });
  await tx
    .update(payment)
    .set({ refundedCents: charge.refundedCents + input.amountCents })
    .where(eq(payment.id, charge.id));
  const entries: (typeof ledgerEntry.$inferInsert)[] = [];
  if (restaurantCents > 0) {
    entries.push({
      orderId: o.id,
      recipientType: "restaurant",
      recipientId: o.restaurantId,
      amountCents: -restaurantCents,
      reason: "refund",
    });
  }
  if (operatorCents > 0) {
    entries.push({
      orderId: o.id,
      recipientType: "coop",
      recipientId: o.coopId,
      amountCents: -operatorCents,
      reason: "refund",
    });
  }
  await tx.insert(ledgerEntry).values(entries);
}

/**
 * Runs when an order is delivered: works out the driver's final pay, charges
 * the card the final amount and rewrites the ledger to match.
 */
export async function settleOrder(tx: Tx, orderId: string) {
  const o = await tx.query.order.findFirst({
    where: eq(order.id, orderId),
    with: { coop: true, delivery: true, payments: true },
  });
  if (!o?.delivery || o.settledAt) return;
  const job = o.delivery;
  const settled = settle(
    o,
    tripPayCents(o, job, job.deliveredAt ?? new Date()),
    o.coop.passProcessingFee,
  );
  const held = o.payments.find((p) => p.status === "authorized");
  const captured = await capture({
    providerPaymentId: held?.providerPaymentId ?? null,
    amountCents: settled.totalCents,
  });
  if (held) {
    await tx
      .update(payment)
      .set({
        status: "succeeded",
        amountCents: settled.totalCents,
        processingFeeCents: captured.processingFeeCents,
      })
      .where(eq(payment.id, held.id));
  }
  await tx
    .update(order)
    .set({
      deliveryPayCents: settled.payCents,
      deliveryRefundCents: settled.refundCents,
      processingFeeCents: settled.processingFeeCents,
      totalCents: settled.totalCents,
      settledAt: new Date(),
    })
    .where(eq(order.id, o.id));
  await tx
    .update(delivery)
    .set({
      basePayCents: settled.payCents,
      courierPayCents: settled.payCents + o.tipCents,
    })
    .where(eq(delivery.id, job.id));
  await writeLedger(tx, {
    orderId: o.id,
    restaurantId: o.restaurantId,
    coopId: o.coopId,
    courierId: job.courierId,
    provider: held?.provider ?? "test",
    subtotalCents: o.subtotalCents,
    tipCents: o.tipCents,
    settled,
  });
}
