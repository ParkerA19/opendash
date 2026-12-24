import { TRPCError } from "@trpc/server";

import type { PayRates, Trip } from "@opendash/validators";
import { and, desc, eq, sql } from "@opendash/db";
import { address } from "@opendash/db/schema";
import {
  estimateTrip,
  milesText,
  straightLineMiles,
  zipProblem,
} from "@opendash/validators";

import type { DbOrTx } from "./db";
import { geocode, plausible, zipCenter } from "./geocode";
import { ratesOf } from "./money";

/** Where an address is on the map, and whether that is only its ZIP code. */
export interface Spot {
  lat: number | null;
  lng: number | null;
  approximate: boolean;
}

interface TypedAddress {
  line1: string;
  postalCode: string;
  lat?: number;
  lng?: number;
}

function zipSpot(postalCode: string): Spot {
  const center = zipCenter(postalCode);
  return center
    ? { ...center, approximate: true }
    : { lat: null, lng: null, approximate: false };
}

/** The position stored with an address, or its ZIP code's when it has none. */
export function spotOf(row: Spot & { postalCode: string }): Spot {
  return row.lat != null && row.lng != null
    ? { lat: row.lat, lng: row.lng, approximate: row.approximate }
    : zipSpot(row.postalCode);
}

/**
 * Finds a typed address: the position the phone looked up, else the
 * operator's own geocoder if there is one, else the middle of the ZIP code.
 */
export async function locate(typed: TypedAddress): Promise<Spot> {
  if (typed.lat != null && typed.lng != null) {
    const sent = { lat: typed.lat, lng: typed.lng };
    if (plausible(sent, typed.postalCode)) {
      return { ...sent, approximate: false };
    }
  }
  const found = await geocode(typed);
  return found ? { ...found, approximate: false } : zipSpot(typed.postalCode);
}

/** Finds an address for a customer, starting with the ones they have saved. */
export async function locateFor(
  db: DbOrTx,
  userId: string,
  typed: TypedAddress,
): Promise<Spot> {
  const saved = await db.query.address.findFirst({
    where: and(
      eq(address.userId, userId),
      eq(sql`lower(${address.line1})`, typed.line1.trim().toLowerCase()),
      eq(address.postalCode, typed.postalCode.trim()),
      eq(address.approximate, false),
      sql`${address.lat} is not null and ${address.lng} is not null`,
    ),
    orderBy: desc(address.createdAt),
  });
  return saved ? spotOf(saved) : locate(typed);
}

/**
 * The position to store when an address is saved over an old one. The old
 * position stays if the address is the same and it was already exact.
 */
export async function relocate(
  old: Spot & { line1: string; postalCode: string },
  typed: TypedAddress,
): Promise<Spot> {
  const same = old.line1 === typed.line1 && old.postalCode === typed.postalCode;
  const exact = old.lat != null && old.lng != null && !old.approximate;
  if (same && exact && typed.lat == null) return spotOf(old);
  const next = await locate(typed);
  return same && exact && next.approximate ? spotOf(old) : next;
}

/** Two rough positions can land on the same point, so assume at least this. */
const LEAST_ROUGH_MILES = 0.5;

/** The trip from a restaurant to a customer. */
export function tripBetween(from: Spot, to: Spot, rates: PayRates): Trip {
  const miles = straightLineMiles(from, to);
  const rough = from.approximate || to.approximate;
  const trip = estimateTrip(
    miles != null && rough ? Math.max(LEAST_ROUGH_MILES, miles) : miles,
    rates,
  );
  return { ...trip, assumed: trip.assumed || rough };
}

/** The price and pay settings, and the trip, for one restaurant and address. */
export function tripFor(
  r: { address: Spot & { postalCode: string }; coop: PayRates },
  to: Spot,
) {
  const rates = ratesOf(r.coop);
  return { rates, trip: tripBetween(spotOf(r.address), to, rates) };
}

/** Why a restaurant can't deliver to an address, or null when it can. */
export function deliveryProblem(
  r: { name: string; coop: { maxDeliveryMiles: number } },
  postalCode: string,
  trip: Trip,
): string | null {
  const badZip = zipProblem(postalCode);
  if (badZip) return badZip;
  if (trip.miles <= r.coop.maxDeliveryMiles) return null;
  return `${r.name} delivers up to ${milesText(r.coop.maxDeliveryMiles)}. This address is ${trip.assumed ? "about " : ""}${milesText(trip.miles)} away.`;
}

/** Refuses to save an address outside the city. */
export function requireCityZip(postalCode: string) {
  const message = zipProblem(postalCode);
  if (message) throw new TRPCError({ code: "BAD_REQUEST", message });
}
