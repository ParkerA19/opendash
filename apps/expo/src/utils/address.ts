import { useEffect, useState } from "react";
import * as Location from "expo-location";

import { zipProblem } from "@opendash/validators";

export interface TypedAddress {
  line1: string;
  city: string;
  state: string;
  postalCode: string;
}

export interface Spot {
  lat: number;
  lng: number;
}

/** What the phone's own geocoder made of a typed address. */
export type Lookup =
  | { kind: "found"; spot: Spot }
  /** It found somewhere else, so the person has to say if that is it. */
  | { kind: "different"; spot: Spot; address: TypedAddress }
  | { kind: "missing" }
  /** No connection, or asked too often. The server makes a rough guess. */
  | { kind: "unavailable" };

const TIMEOUT_MS = 8000;

/** The words that tell one street from another: "N 7th St" is just "7". */
function streetWords(street: string) {
  return street
    .toLowerCase()
    .replace(/(\d+)(st|nd|rd|th)\b/g, "$1")
    .split(/[^a-z0-9]+/)
    .filter(
      (w) =>
        w &&
        !/^(n|s|e|w|north|south|east|west|st|street|ave|av|avenue|rd|road|blvd|boulevard|pl|place|dr|drive|ln|lane|ct|court|pkwy|parkway|the|of)$/.test(
          w,
        ),
    );
}

async function ask(typed: TypedAddress): Promise<Lookup> {
  const zip = typed.postalCode.trim().slice(0, 5);
  const [hit] = await Location.geocodeAsync(
    `${typed.line1.trim()}, ${typed.city.trim()}, ${typed.state.trim()} ${zip}`,
  );
  if (!hit) return { kind: "missing" };
  const spot = { lat: hit.latitude, lng: hit.longitude };

  // The answer is only a position, so ask what is there. A geocoder that
  // can't find a street often answers with the middle of the town instead.
  const [there] = await Location.reverseGeocodeAsync(hit);
  if (!there?.postalCode) return { kind: "found", spot };
  const words = streetWords(typed.line1);
  const sameStreet =
    !there.street || streetWords(there.street).some((w) => words.includes(w));
  if (there.postalCode.slice(0, 5) === zip && sameStreet) {
    return { kind: "found", spot };
  }
  return {
    kind: "different",
    spot,
    address: {
      line1:
        there.streetNumber && there.street
          ? `${there.streetNumber} ${there.street}`
          : typed.line1.trim(),
      city: there.city ?? typed.city,
      state: there.region?.length === 2 ? there.region : typed.state,
      postalCode: there.postalCode,
    },
  };
}

/** Looks an address up with the phone's own geocoder. Never throws. */
export async function lookUp(typed: TypedAddress): Promise<Lookup> {
  // The server explains what is wrong with the ZIP code.
  if (zipProblem(typed.postalCode)) return { kind: "unavailable" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Lookup>((resolve) => {
    timer = setTimeout(() => resolve({ kind: "unavailable" }), TIMEOUT_MS);
  });
  try {
    return await Promise.race([ask(typed), late]);
  } catch {
    return { kind: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

const keyOf = (a: TypedAddress) =>
  [a.line1, a.city, a.state, a.postalCode]
    .map((s) => s.trim().toLowerCase())
    .join("|");

/**
 * Looks an address up while it is being typed, once the typing pauses. Pass
 * null when there is nothing to look up. `answer` lets the person settle a
 * lookup that came back with a question.
 */
export function useLookup(typed: TypedAddress | null) {
  const [known, setKnown] = useState<{ key: string; result: Lookup } | null>(
    null,
  );
  const key = typed ? keyOf(typed) : null;
  const done = key != null && known?.key === key;

  useEffect(() => {
    if (!typed || !key || done) return;
    let stale = false;
    const timer = setTimeout(() => {
      void lookUp(typed).then((result) => {
        if (!stale) setKnown({ key, result });
      });
    }, 800);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands in for typed
  }, [key, done]);

  return {
    looking: key != null && !done,
    result: done ? known.result : null,
    answer: (address: TypedAddress, result: Lookup) =>
      setKnown({ key: keyOf(address), result }),
  };
}
