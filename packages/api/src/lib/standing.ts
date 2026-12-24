import { TRPCError } from "@trpc/server";

import { and, eq } from "@opendash/db";
import { coop, coopMember, courierProfile } from "@opendash/db/schema";
import { contactText } from "@opendash/validators";

import type { DbOrTx } from "./db";

/**
 * Ends a driver's turn on a delivery. They can be offered the next one, unless
 * the operator suspended them in the meantime: then they are taken offline.
 */
export async function freeDriver(tx: DbOrTx, userId: string) {
  const paused = await isSuspended(tx, userId);
  await tx
    .update(courierProfile)
    .set({ state: paused ? "offline" : "available" })
    .where(eq(courierProfile.userId, userId));
}

export async function isSuspended(db: DbOrTx, userId: string) {
  const member = await db.query.coopMember.findFirst({
    where: and(
      eq(coopMember.userId, userId),
      eq(coopMember.role, "courier"),
      eq(coopMember.status, "suspended"),
    ),
    columns: { id: true },
  });
  return !!member;
}

/** The ids of an operator's suspended drivers, to leave out of a query. */
export function suspendedDrivers(db: DbOrTx, coopId: string) {
  return db
    .select({ id: coopMember.userId })
    .from(coopMember)
    .where(
      and(
        eq(coopMember.coopId, coopId),
        eq(coopMember.role, "courier"),
        eq(coopMember.status, "suspended"),
      ),
    );
}

/** How to reach the operator, as far as they filled it in. */
export async function operatorContact(db: DbOrTx, coopId: string) {
  const c = await db.query.coop.findFirst({ where: eq(coop.id, coopId) });
  return { phone: c?.contactPhone ?? null, email: c?.contactEmail ?? null };
}

export async function driverPaused(db: DbOrTx, coopId: string) {
  return new TRPCError({
    code: "PRECONDITION_FAILED",
    message: `Your account is paused. ${contactText(await operatorContact(db, coopId))}`,
  });
}
