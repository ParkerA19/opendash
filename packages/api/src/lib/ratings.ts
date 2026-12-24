import { and, eq, inArray, isNotNull, lte, sql } from "@opendash/db";
import { delivery, order, orderRating } from "@opendash/db/schema";
import { RATE_HOURS } from "@opendash/validators";

import type { Db } from "./db";

export interface Tally {
  up: number;
  down: number;
}

/** Summaries look back this many deliveries, so old ones stop counting. */
const LAST = 100;

/** Whether it is still soon enough after delivery to rate it. */
export function inRatingWindow(deliveredAt: Date | null | undefined) {
  return (
    deliveredAt != null &&
    Date.now() - deliveredAt.getTime() <= RATE_HOURS * 60 * 60 * 1000
  );
}

/** Thumbs for the delivery itself, over each driver's last 100 deliveries. */
export async function driverRatings(db: Db, driverIds: string[]) {
  const tallies = new Map<string, Tally>();
  if (driverIds.length === 0) return tallies;
  const recent = db
    .select({
      who: sql<string>`${delivery.courierId}`.as("who"),
      thumb: sql<string | null>`${orderRating.delivery}`.as("thumb"),
      place:
        sql<number>`row_number() over (partition by ${delivery.courierId} order by ${delivery.deliveredAt} desc)`.as(
          "place",
        ),
    })
    .from(delivery)
    .leftJoin(orderRating, eq(orderRating.orderId, delivery.orderId))
    .where(
      and(
        inArray(delivery.courierId, driverIds),
        eq(delivery.status, "delivered"),
      ),
    )
    .as("recent");
  const rows = await db
    .select({
      who: recent.who,
      up: sql<number>`count(*) filter (where ${recent.thumb} = 'up')`.mapWith(
        Number,
      ),
      down: sql<number>`count(*) filter (where ${recent.thumb} = 'down')`.mapWith(
        Number,
      ),
    })
    .from(recent)
    .where(lte(recent.place, LAST))
    .groupBy(recent.who);
  for (const r of rows) tallies.set(r.who, { up: r.up, down: r.down });
  return tallies;
}

/** Thumbs for the food, over each restaurant's last 100 delivered orders. */
export async function foodRatings(db: Db, restaurantIds: string[]) {
  const tallies = new Map<string, Tally>();
  if (restaurantIds.length === 0) return tallies;
  const recent = db
    .select({
      who: sql<string>`${order.restaurantId}`.as("who"),
      thumb: sql<string | null>`${orderRating.food}`.as("thumb"),
      place:
        sql<number>`row_number() over (partition by ${order.restaurantId} order by ${order.placedAt} desc)`.as(
          "place",
        ),
    })
    .from(order)
    .leftJoin(orderRating, eq(orderRating.orderId, order.id))
    .where(
      and(
        inArray(order.restaurantId, restaurantIds),
        eq(order.status, "delivered"),
      ),
    )
    .as("recent");
  const rows = await db
    .select({
      who: recent.who,
      up: sql<number>`count(*) filter (where ${recent.thumb} = 'up')`.mapWith(
        Number,
      ),
      down: sql<number>`count(*) filter (where ${recent.thumb} = 'down')`.mapWith(
        Number,
      ),
    })
    .from(recent)
    .where(lte(recent.place, LAST))
    .groupBy(recent.who);
  for (const r of rows) tallies.set(r.who, { up: r.up, down: r.down });
  return tallies;
}

/** The latest things customers wrote about a restaurant's food. No names. */
export async function foodNotes(db: Db, restaurantId: string) {
  return db
    .select({
      id: orderRating.id,
      thumb: orderRating.food,
      note: orderRating.foodNote,
      orderNumber: order.number,
      at: orderRating.updatedAt,
    })
    .from(orderRating)
    .innerJoin(order, eq(orderRating.orderId, order.id))
    .where(
      and(
        eq(order.restaurantId, restaurantId),
        isNotNull(orderRating.food),
        isNotNull(orderRating.foodNote),
      ),
    )
    .orderBy(sql`${orderRating.updatedAt} desc`)
    .limit(10);
}
