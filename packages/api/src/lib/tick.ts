import { TRPCError } from "@trpc/server";

import { and, eq, lte } from "@opendash/db";
import { coop, order } from "@opendash/db/schema";
import { NO_ANSWER_REASON } from "@opendash/validators";

import type { Db } from "./db";
import { refundAndClose } from "./flow";
import { advanceMatching } from "./matching";

/** When an order nobody answers is cancelled: twice the wait before the notice. */
export function autoCancelAt(placedAt: Date, restaurantNoticeSeconds: number) {
  return new Date(placedAt.getTime() + 2 * restaurantNoticeSeconds * 1000);
}

/** Cancels and refunds orders the restaurant never answered. Safe to run often. */
export async function sweepUnanswered(db: Db, coopId: string) {
  const settings = await db.query.coop.findFirst({
    where: eq(coop.id, coopId),
  });
  if (!settings) return;
  const cutoff = new Date(
    Date.now() - 2 * settings.restaurantNoticeSeconds * 1000,
  );
  const late = await db.query.order.findMany({
    where: and(
      eq(order.coopId, coopId),
      eq(order.status, "placed"),
      lte(order.placedAt, cutoff),
    ),
    columns: { id: true },
  });
  for (const o of late) {
    try {
      await db.transaction((tx) =>
        refundAndClose(tx, {
          orderId: o.id,
          to: "cancelled",
          from: ["placed"],
          actorId: null,
          note: NO_ANSWER_REASON,
        }),
      );
    } catch (error) {
      // The kitchen or the customer got there first.
      if (error instanceof TRPCError && error.code === "CONFLICT") continue;
      throw error;
    }
  }
}

/** One round of the work that keeps orders moving when no screen is open. */
export async function runTick(db: Db) {
  const coops = await db.query.coop.findMany({ columns: { id: true } });
  for (const c of coops) {
    await advanceMatching(db, c.id);
    await sweepUnanswered(db, c.id);
  }
}
