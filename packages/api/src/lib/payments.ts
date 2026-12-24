import { cardCostCents } from "@opendash/validators";

/**
 * Card payments. The total is held on the card at checkout and the final
 * amount, which is never more, is charged once the order is delivered. Only
 * a test provider exists so far: it approves everything without moving
 * money, and estimates the fee a real card processor would take so the
 * ledger is realistic.
 */
export interface HoldResult {
  provider: "test" | "stripe";
  providerPaymentId: string;
}

// eslint-disable-next-line @typescript-eslint/require-await
export async function hold(_input: {
  amountCents: number;
}): Promise<HoldResult> {
  return {
    provider: "test",
    providerPaymentId: `test_${crypto.randomUUID()}`,
  };
}

/** Charges part or all of a hold and lets go of the rest. */
// eslint-disable-next-line @typescript-eslint/require-await
export async function capture(input: {
  providerPaymentId: string | null;
  amountCents: number;
}): Promise<{ processingFeeCents: number }> {
  return { processingFeeCents: cardCostCents(input.amountCents) };
}
