import { TRPCError } from "@trpc/server";

import type { DeliveryStatus, OrderStatus } from "@opendash/db/schema";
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
import { finalPayCents } from "@opendash/validators";

import type { Tx } from "./db";
import { ratesOf, settle, writeLedger } from "./money";
import { capture } from "./payments";

/** The only moves an order may make. Anything else is refused. */
export const ORDER_MOVES: Record<OrderStatus, OrderStatus[]> = {
  pending_payment: ["placed", "cancelled"],
  placed: ["accepted", "rejected", "cancelled"],
  accepted: ["ready", "picked_up", "cancelled"],
  ready: ["picked_up", "cancelled"],
  picked_up: ["delivered"],
  delivered: [],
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

/**
 * Ends an order that will not be delivered: refunds the payment, clears the
 * ledger and fails any delivery that is still in progress.
 */
export async function refundAndClose(
  tx: Tx,
  input: {
    orderId: string;
    to: "rejected" | "cancelled";
    from?: OrderStatus[];
    actorId: string | null;
    note?: string;
  },
) {
  const updated = await moveOrder(tx, input);
  await tx
    .update(payment)
    .set({ status: "refunded" })
    .where(
      and(
        eq(payment.orderId, input.orderId),
        inArray(payment.status, ["authorized", "succeeded"]),
      ),
    );
  await tx.delete(ledgerEntry).where(eq(ledgerEntry.orderId, input.orderId));
  const job = await tx.query.delivery.findFirst({
    where: eq(delivery.orderId, input.orderId),
  });
  if (job && (job.status === "open" || job.status === "claimed")) {
    await moveDelivery(tx, {
      deliveryId: job.id,
      to: "failed",
      actorId: input.actorId,
      note: `Order ${input.to}`,
    });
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
  const rates = ratesOf(o.coop);
  const trip = {
    miles: o.tripMiles ?? rates.fallbackTripTenthMiles / 10,
    minutes: o.tripMinutes ?? 1,
    assumed: o.tripMiles == null,
  };
  const started = job.claimedAt ?? job.createdAt;
  const ended = job.deliveredAt ?? new Date();
  const actualMinutes = Math.max(
    0,
    (ended.getTime() - started.getTime()) / 60000,
  );
  const settled = settle(
    o,
    finalPayCents(trip, rates, actualMinutes),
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
