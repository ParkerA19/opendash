import { and, eq, gte } from "@opendash/db";
import { message } from "@opendash/db/schema";
import { DOOR_WAIT_MINUTES } from "@opendash/validators";

import type { Db } from "./db";

/** When a driver waiting at the door may leave the food there. */
export function doorWaitUntil(startedAt: Date) {
  return new Date(startedAt.getTime() + DOOR_WAIT_MINUTES * 60 * 1000);
}

/** The wait at the door, or null when nobody is waiting. */
export async function doorWait(
  db: Db,
  d: {
    status: string;
    orderId: string | null;
    doorWaitStartedAt: Date | null;
  } | null,
) {
  if (d?.status !== "picked_up" || !d.orderId || !d.doorWaitStartedAt) {
    return null;
  }
  const replies = await db.$count(
    message,
    and(
      eq(message.orderId, d.orderId),
      eq(message.senderRole, "customer"),
      gte(message.createdAt, d.doorWaitStartedAt),
    ),
  );
  return {
    until: doorWaitUntil(d.doorWaitStartedAt),
    /** The customer has written since the wait began. */
    answered: replies > 0,
  };
}
