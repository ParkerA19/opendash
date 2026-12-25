import { estimateTrip, straightLineMiles } from "@opendash/validators";

import type { ratesOf } from "./money";

const MINUTE = 60_000;
/** Picking the bag up at the restaurant, before the trip starts. */
const HANDOFF_MINUTES = 5;
/** How wide the window is that a customer is shown. */
const WINDOW_MINUTES = 10;

interface Point {
  lat: number;
  lng: number;
}

/**
 * When the food should reach the customer, as a window of ten minutes, or
 * null when nobody can honestly say: the restaurant hasn't answered, there is
 * finished food but no driver, or the time already passed.
 */
export function arrivalWindow(
  o: {
    status: string;
    estimatedReadyAt: Date | null;
    tripMinutes: number | null;
    pickedUpAt: Date | null;
    /** A driver has accepted. */
    hasDriver: boolean;
    arrivedAt: Date | null;
    /** The kitchen only starts once a driver has accepted. */
    waitingToCook: boolean;
    driver: Point | null;
    pickup: Point | null;
  },
  rates: Parameters<typeof ratesOf>[0],
  now: Date = new Date(),
): { from: Date; to: Date } | null {
  if (o.tripMinutes == null || o.waitingToCook) return null;
  let leaves: number;
  if (o.status === "picked_up" && o.pickedUpAt) {
    leaves = o.pickedUpAt.getTime();
  } else if (o.status === "accepted" && o.estimatedReadyAt) {
    leaves = Math.max(now.getTime(), o.estimatedReadyAt.getTime());
  } else if (o.status === "ready" && o.hasDriver) {
    leaves = now.getTime();
  } else {
    return null;
  }
  if (o.status !== "picked_up") {
    const away =
      o.hasDriver && !o.arrivedAt && o.driver && o.pickup
        ? estimateTrip(straightLineMiles(o.driver, o.pickup), rates).minutes
        : 0;
    leaves =
      Math.max(leaves, now.getTime() + away * MINUTE) +
      HANDOFF_MINUTES * MINUTE;
  }
  // Rounded to five minutes, so it reads as the estimate it is.
  const step = 5 * MINUTE;
  const from = Math.round((leaves + o.tripMinutes * MINUTE) / step) * step;
  const to = from + WINDOW_MINUTES * MINUTE;
  if (to <= now.getTime()) return null;
  return { from: new Date(from), to: new Date(to) };
}
