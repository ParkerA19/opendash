/**
 * The order would cost more than the total on the customer's screen. Clients
 * spot it by `data.priceChanged`, refresh their prices and ask again.
 */
export class PriceChangedError extends Error {
  constructor(readonly totalCents: number) {
    super("The price changed. Here is the new total.");
  }
}

/** Whether a database error came from one particular unique index. */
export function brokeUnique(error: unknown, index: string): boolean {
  for (let e = error; e instanceof Error; e = e.cause) {
    const pg = e as { code?: string; constraint_name?: string };
    if (pg.code === "23505" && pg.constraint_name === index) return true;
  }
  return false;
}
