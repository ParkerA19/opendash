import type { PayRates } from "@opendash/validators";
import { eq } from "@opendash/db";
import { ledgerEntry } from "@opendash/db/schema";
import { cardCostCents, processingFeeFor } from "@opendash/validators";

import type { Tx } from "./db";

export function ratesOf(c: PayRates): PayRates {
  return {
    payPerMinuteCents: c.payPerMinuteCents,
    payHandlingMinutes: c.payHandlingMinutes,
    payPerMileCents: c.payPerMileCents,
    minHourlyCents: c.minHourlyCents,
    driveAllowanceMinutes: c.driveAllowanceMinutes,
    minutesPerMile: c.minutesPerMile,
    fallbackTripTenthMiles: c.fallbackTripTenthMiles,
  };
}

/**
 * Works out what an order finally costs once the driver's pay is known. The
 * customer is charged the driver's pay for delivery, never more than the
 * price they saw, and the card fee is recalculated on the smaller amount.
 * If pay is more than the delivery price the operator covers the gap.
 */
export function settle(
  o: {
    subtotalCents: number;
    deliveryFeeCents: number;
    serviceFeeCents: number;
    taxCents: number;
    tipCents: number;
  },
  payCents: number,
  passProcessingFee: boolean,
) {
  const chargedDeliveryCents = Math.min(o.deliveryFeeCents, payCents);
  const base =
    o.subtotalCents +
    chargedDeliveryCents +
    o.serviceFeeCents +
    o.taxCents +
    o.tipCents;
  const processingFeeCents = passProcessingFee ? processingFeeFor(base) : 0;
  const totalCents = base + processingFeeCents;
  const cardCost = cardCostCents(totalCents);
  return {
    payCents,
    refundCents: o.deliveryFeeCents - chargedDeliveryCents,
    processingFeeCents,
    totalCents,
    cardCostCents: cardCost,
    /** What is left for the operator. Negative when it covers a gap. */
    operatorCents:
      o.serviceFeeCents +
      o.taxCents +
      processingFeeCents -
      cardCost -
      (payCents - chargedDeliveryCents),
  };
}

/** Replaces an order's ledger: every cent of the charge, by who receives it. */
export async function writeLedger(
  tx: Tx,
  input: {
    orderId: string;
    restaurantId: string;
    coopId: string;
    courierId: string | null;
    provider: string;
    subtotalCents: number;
    tipCents: number;
    settled: ReturnType<typeof settle>;
  },
) {
  await tx.delete(ledgerEntry).where(eq(ledgerEntry.orderId, input.orderId));
  await tx.insert(ledgerEntry).values([
    {
      orderId: input.orderId,
      recipientType: "restaurant",
      recipientId: input.restaurantId,
      amountCents: input.subtotalCents,
      reason: "food",
    },
    {
      orderId: input.orderId,
      recipientType: "courier",
      recipientId: input.courierId,
      amountCents: input.settled.payCents,
      reason: "delivery_fee",
    },
    {
      orderId: input.orderId,
      recipientType: "courier",
      recipientId: input.courierId,
      amountCents: input.tipCents,
      reason: "tip",
    },
    {
      orderId: input.orderId,
      recipientType: "coop",
      recipientId: input.coopId,
      amountCents: input.settled.operatorCents,
      reason: "service_fee",
    },
    {
      orderId: input.orderId,
      recipientType: "processor",
      recipientId: input.provider,
      amountCents: input.settled.cardCostCents,
      reason: "processing_fee",
    },
  ]);
}
