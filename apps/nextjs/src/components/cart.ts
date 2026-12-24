"use client";

import { useCallback, useSyncExternalStore } from "react";

export interface CartLine {
  key: string;
  menuItemId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  optionIds: string[];
  optionNames: string[];
}

export interface Cart {
  restaurantId: string;
  restaurantSlug: string;
  restaurantName: string;
  lines: CartLine[];
  /** A note for the kitchen, such as an allergy. */
  note?: string;
}

const KEY = "opendash.cart";
const listeners = new Set<() => void>();
let cachedRaw: string | null = null;
let cached: Cart | null = null;

function read(): Cart | null {
  const raw = window.localStorage.getItem(KEY);
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    cached = raw ? (JSON.parse(raw) as Cart) : null;
  } catch {
    cached = null;
  }
  return cached;
}

function write(cart: Cart | null) {
  if (cart && cart.lines.length > 0) {
    window.localStorage.setItem(KEY, JSON.stringify(cart));
  } else {
    window.localStorage.removeItem(KEY);
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** The cart, kept in this browser. It holds one restaurant at a time. */
export function useCart() {
  const cart = useSyncExternalStore(subscribe, read, () => null);

  const add = useCallback(
    (
      restaurant: { id: string; slug: string; name: string },
      line: Omit<CartLine, "key" | "quantity">,
    ) => {
      const current = read();
      const base: Cart =
        current?.restaurantId === restaurant.id
          ? current
          : {
              restaurantId: restaurant.id,
              restaurantSlug: restaurant.slug,
              restaurantName: restaurant.name,
              lines: [],
            };
      const key = [line.menuItemId, ...[...line.optionIds].sort()].join("|");
      const existing = base.lines.find((l) => l.key === key);
      write({
        ...base,
        lines: existing
          ? base.lines.map((l) =>
              l.key === key ? { ...l, quantity: l.quantity + 1 } : l,
            )
          : [...base.lines, { ...line, key, quantity: 1 }],
      });
    },
    [],
  );

  const setQuantity = useCallback((key: string, quantity: number) => {
    const current = read();
    if (!current) return;
    write({
      ...current,
      lines: current.lines
        .map((l) => (l.key === key ? { ...l, quantity } : l))
        .filter((l) => l.quantity > 0),
    });
  }, []);

  const setNote = useCallback((note: string) => {
    const current = read();
    if (current) write({ ...current, note });
  }, []);

  const clear = useCallback(() => write(null), []);

  const subtotalCents = (cart?.lines ?? []).reduce(
    (sum, l) => sum + l.unitPriceCents * l.quantity,
    0,
  );
  const count = (cart?.lines ?? []).reduce((sum, l) => sum + l.quantity, 0);

  return { cart, add, setQuantity, setNote, clear, subtotalCents, count };
}
