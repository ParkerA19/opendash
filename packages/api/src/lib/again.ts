import { cartLineKey, MAX_QUANTITY } from "@opendash/validators";

import { dishState, outOfChoices } from "./dishes";

interface MenuDish {
  id: string;
  name: string;
  priceCents: number;
  isAvailable: boolean;
  soldOutUntil: Date | null;
  optionGroups: {
    name: string;
    minChoices: number;
    maxChoices: number;
    options: {
      id: string;
      name: string;
      extraCents: number;
      isAvailable: boolean;
    }[];
  }[];
}

interface PastItem {
  menuItemId: string | null;
  name: string;
  quantity: number;
  options: { groupName: string; name: string }[];
}

export interface AgainLine {
  key: string;
  menuItemId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  optionIds: string[];
  optionNames: string[];
}

/** One past item as a cart line, or the reason it was left out. */
function rebuild(item: PastItem, dish: MenuDish | undefined) {
  const left = (why: string) => ({ line: null, notes: [why] });
  if (!dish) {
    return left(`${item.name} is no longer on the menu and was left out.`);
  }
  const state = dishState(dish);
  if (state === "hidden") {
    return left(`${dish.name} is not on the menu right now and was left out.`);
  }
  if (state === "sold_out_today") {
    return left(`${dish.name} is sold out today and was left out.`);
  }
  if (outOfChoices(dish) !== null) {
    return left(`${dish.name} is sold out and was left out.`);
  }

  const notes: string[] = [];
  const picked: MenuDish["optionGroups"][number]["options"] = [];
  const missing: { group: string; name: string; why: string }[] = [];
  for (const past of item.options) {
    const option = dish.optionGroups
      .filter((g) => g.name === past.groupName)
      .flatMap((g) => g.options)
      .find((o) => o.name === past.name && !picked.includes(o));
    if (option?.isAvailable) picked.push(option);
    else {
      missing.push({
        group: past.groupName,
        name: past.name,
        why: option ? "is sold out" : "is no longer a choice",
      });
    }
  }
  for (const group of dish.optionGroups) {
    const count = group.options.filter((o) => picked.includes(o)).length;
    if (count >= group.minChoices && count <= group.maxChoices) continue;
    const gone = missing.find((m) => m.group === group.name);
    return left(
      gone
        ? `${dish.name} was left out because ${gone.name} ${gone.why}. You can add it from the menu with another choice.`
        : `${dish.name} was left out because its choices have changed. You can add it from the menu.`,
    );
  }
  for (const m of missing) {
    notes.push(`${dish.name} was added without ${m.name}, which ${m.why}.`);
  }
  const optionIds = picked.map((o) => o.id);
  const line: AgainLine = {
    key: cartLineKey(dish.id, optionIds),
    menuItemId: dish.id,
    name: dish.name,
    unitPriceCents:
      dish.priceCents + picked.reduce((sum, o) => sum + o.extraCents, 0),
    quantity: item.quantity,
    optionIds,
    optionNames: picked.map((o) => o.name),
  };
  return { line, notes };
}

/**
 * Turns a past order back into a cart, at today's prices and with what can be
 * ordered today. Everything that differs is said in a sentence.
 */
export function orderAgain(items: PastItem[], menu: MenuDish[]) {
  const lines: AgainLine[] = [];
  const notes = new Set<string>();
  for (const item of items) {
    const made = rebuild(
      item,
      menu.find((d) => d.id === item.menuItemId),
    );
    made.notes.forEach((n) => notes.add(n));
    if (!made.line) continue;
    const same = lines.find((l) => l.key === made.line.key);
    if (same) {
      same.quantity = Math.min(MAX_QUANTITY, same.quantity + item.quantity);
    } else {
      lines.push(made.line);
    }
  }
  return { lines, notes: [...notes] };
}
