import type { DishState } from "@opendash/validators";

import { startOfDay } from "./time";

interface Dish {
  isAvailable: boolean;
  soldOutUntil: Date | null;
  optionGroups: {
    name: string;
    minChoices: number;
    options: { isAvailable: boolean }[];
  }[];
}

/** How the kitchen has set a dish. "Sold out today" ends by itself at midnight. */
export function dishState(
  dish: Pick<Dish, "isAvailable" | "soldOutUntil">,
): DishState {
  if (!dish.isAvailable) return "hidden";
  return dish.soldOutUntil && dish.soldOutUntil > new Date()
    ? "sold_out_today"
    : "available";
}

/** What to store for each way a dish can be set. */
export function dishValues(state: DishState) {
  return {
    isAvailable: state !== "hidden",
    // The start of tomorrow in New York.
    soldOutUntil: state === "sold_out_today" ? startOfDay(-1) : null,
  };
}

/**
 * The name of a required group with too few choices left, or null. Nobody can
 * order such a dish, so customers see it as sold out.
 */
export function outOfChoices(dish: Pick<Dish, "optionGroups">): string | null {
  const group = dish.optionGroups.find(
    (g) => g.options.filter((o) => o.isAvailable).length < g.minChoices,
  );
  return group?.name ?? null;
}

/** Whether a customer can order a dish now. */
export function canOrder(dish: Dish) {
  return dishState(dish) === "available" && outOfChoices(dish) === null;
}
