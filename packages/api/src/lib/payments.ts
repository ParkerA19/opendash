/**
 * Card payments. Only a test provider exists so far: it approves every charge
 * without moving money, and estimates the fee a real card processor would
 * take (2.9% + 30 cents) so the ledger is realistic.
 */
export interface ChargeResult {
  provider: "test" | "stripe";
  providerPaymentId: string;
  processingFeeCents: number;
}

export function estimateProcessingFeeCents(amountCents: number): number {
  return Math.round(amountCents * 0.029) + 30;
}

// eslint-disable-next-line @typescript-eslint/require-await
export async function charge(input: {
  amountCents: number;
}): Promise<ChargeResult> {
  return {
    provider: "test",
    providerPaymentId: `test_${crypto.randomUUID()}`,
    processingFeeCents: estimateProcessingFeeCents(input.amountCents),
  };
}
