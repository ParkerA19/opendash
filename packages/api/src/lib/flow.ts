import { TRPCError } from "@trpc/server";

import type { DeliveryStatus, OrderStatus } from "@opendash/db/schema";
import { and, eq, inArray } from "@opendash/db";
import {
  delivery,
  ledgerEntry,
  order,
  orderEvent,
  payment,
} from "@opendash/db/schema";

import type { Tx } from "./db";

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
    actorId: string | null;
    note?: string;
    set?: Partial<typeof order.$inferInsert>;
  },
) {
  const current = await tx.query.order.findFirst({
    where: eq(order.id, input.orderId),
  });
  if (!current) throw new TRPCError({ code: "NOT_FOUND" });

  const allowedFrom = (Object.keys(ORDER_MOVES) as OrderStatus[]).filter(
    (from) => ORDER_MOVES[from].includes(input.to),
  );
  // The status check is part of the UPDATE so two people pressing at once
  // cannot both succeed.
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
          ? "Another courier already claimed this delivery."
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
    actorId: string | null;
    note?: string;
  },
) {
  const updated = await moveOrder(tx, input);
  await tx
    .update(payment)
    .set({ status: "refunded" })
    .where(
      and(eq(payment.orderId, input.orderId), eq(payment.status, "succeeded")),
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
  }
  return updated;
}
