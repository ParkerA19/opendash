import { useSyncExternalStore } from "react";

import {
  cartLineKey,
  MAX_QUANTITY,
  newCheckoutKey,
  repriceLines,
} from "@opendash/validators";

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
  /** A note for the kitchen about the whole order. */
  note: string;
  lines: CartLine[];
  /**
   * Sent with the order so a retry can't place it twice. Dropped when what is
   * in the cart changes.
   */
  checkoutKey?: string;
}

/**
 * The cart, one per customer account on this phone, holding one restaurant
 * at a time. It lives in memory, so it empties when the app is closed.
 */
const carts = new Map<string, Cart>();
const listeners = new Set<() => void>();

function write(owner: string, cart: Cart | null) {
  if (cart && cart.lines.length > 0) carts.set(owner, cart);
  else carts.delete(owner);
  listeners.forEach((l) => l());
}

export function useCart(owner: string) {
  const cart = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => carts.get(owner) ?? null,
  );

  function add(
    restaurant: { id: string; slug: string; name: string },
    line: Omit<CartLine, "key" | "quantity">,
  ) {
    const current = carts.get(owner);
    const base: Cart =
      current?.restaurantId === restaurant.id
        ? current
        : {
            restaurantId: restaurant.id,
            restaurantSlug: restaurant.slug,
            restaurantName: restaurant.name,
            note: "",
            lines: [],
          };
    const key = cartLineKey(line.menuItemId, line.optionIds);
    const existing = base.lines.find((l) => l.key === key);
    write(owner, {
      ...base,
      checkoutKey: undefined,
      lines: existing
        ? base.lines.map((l) =>
            l.key === key
              ? { ...l, quantity: Math.min(MAX_QUANTITY, l.quantity + 1) }
              : l,
          )
        : [...base.lines, { ...line, key, quantity: 1 }],
    });
  }

  function setQuantity(key: string, quantity: number) {
    const current = carts.get(owner);
    if (!current) return;
    write(owner, {
      ...current,
      checkoutKey: undefined,
      lines: current.lines
        .map((l) =>
          l.key === key
            ? { ...l, quantity: Math.min(MAX_QUANTITY, quantity) }
            : l,
        )
        .filter((l) => l.quantity > 0),
    });
  }

  function setNote(note: string) {
    const current = carts.get(owner);
    if (current) write(owner, { ...current, note });
  }

  /** Brings saved prices up to date after the menu changed. */
  function reprice(items: Parameters<typeof repriceLines>[1]) {
    const current = carts.get(owner);
    if (current)
      write(owner, { ...current, lines: repriceLines(current.lines, items) });
  }

  /** The key for this checkout: the same one until the cart changes. */
  function checkoutKey() {
    const current = carts.get(owner);
    if (current?.checkoutKey) return current.checkoutKey;
    const key = newCheckoutKey();
    if (current) write(owner, { ...current, checkoutKey: key });
    return key;
  }

  const lines = cart?.lines ?? [];
  return {
    cart,
    add,
    setQuantity,
    setNote,
    reprice,
    checkoutKey,
    clear: () => write(owner, null),
    /** Puts a whole new cart in place of the old one. */
    replace: (next: Cart) => write(owner, next),
    subtotalCents: lines.reduce(
      (sum, l) => sum + l.unitPriceCents * l.quantity,
      0,
    ),
    count: lines.reduce((sum, l) => sum + l.quantity, 0),
  };
}
