import { straightLineMiles } from "@opendash/validators";

import { ZIP_CENTERS, ZIP_PREFIX_CENTERS } from "./zips";

export interface Point {
  lat: number;
  lng: number;
}

/** The middle of a New York City ZIP code, or null for any other ZIP. */
export function zipCenter(postalCode: string): Point | null {
  const zip = postalCode.trim().slice(0, 5);
  const center = ZIP_CENTERS[zip] ?? ZIP_PREFIX_CENTERS[zip.slice(0, 3)];
  return center ? { lat: center[0], lng: center[1] } : null;
}

/**
 * Whether a position could belong to an address in this ZIP code. Positions
 * come from phones and outside servers, and the distance sets what a driver
 * is paid, so one on the wrong side of the city is not believed.
 */
export function plausible(at: Point, postalCode: string): boolean {
  const center = zipCenter(postalCode);
  if (!center) return false;
  const known = postalCode.trim().slice(0, 5) in ZIP_CENTERS;
  return (straightLineMiles(at, center) ?? Infinity) <= (known ? 3 : 12);
}

const TIMEOUT_MS = 4000;
const CACHE_SIZE = 1000;
/** Answers by address, so checkout and ordering agree and ask only once. */
const cache = new Map<string, Point | null>();

/**
 * Looks a street address up on the operator's own Nominatim-compatible
 * server, set with GEOCODER_URL. Without one this always answers null: there
 * is deliberately no public default, because that would send customers'
 * addresses to an outside company.
 */
export async function geocode(address: {
  line1: string;
  postalCode: string;
}): Promise<Point | null> {
  const base = process.env.GEOCODER_URL;
  if (!base) return null;
  const street = address.line1.trim();
  const zip = address.postalCode.trim().slice(0, 5);
  const key = `${street.toLowerCase()}|${zip}`;
  const known = cache.get(key);
  if (known !== undefined) return known;

  const query = new URLSearchParams({
    format: "jsonv2",
    street,
    postalcode: zip,
    state: "NY",
    countrycodes: "us",
    limit: "1",
  });
  let found: Point | null = null;
  try {
    const res = await fetch(
      `${base.replace(/\/+$/, "")}/search?${query.toString()}`,
      {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!res.ok) return null;
    const [first] = (await res.json()) as { lat?: string; lon?: string }[];
    const at = { lat: Number(first?.lat), lng: Number(first?.lon) };
    if (first && plausible(at, zip)) found = at;
  } catch {
    // Down or slow. Not remembered, so the next try asks again.
    return null;
  }
  if (cache.size >= CACHE_SIZE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, found);
  return found;
}
