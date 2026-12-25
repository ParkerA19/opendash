import { z } from "zod/v4";

// ------------------------------------------------------------------ Money

/** Formats whole cents as dollars, such as 2900 -> "$29.00". */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export interface FeeSettings {
  serviceFeeBps: number;
  passProcessingFee: boolean;
}

/** The rates an operator sets for what a delivery costs and pays. */
export interface PayRates {
  payPerMinuteCents: number;
  payHandlingMinutes: number;
  payPerMileCents: number;
  minHourlyCents: number;
  driveAllowanceMinutes: number;
  minutesPerMile: number;
  fallbackTripTenthMiles: number;
}

export interface Trip {
  /** Restaurant to customer, by road. */
  miles: number;
  minutes: number;
  /** True when an address had no exact map position, so this is a rough guess. */
  assumed: boolean;
}

/** Streets are longer than a straight line. A stand-in until routing exists. */
const ROAD_FACTOR = 1.3;

export function straightLineMiles(
  a: { lat: number | null; lng: number | null },
  b: { lat: number | null; lng: number | null },
): number | null {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) {
    return null;
  }
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

/**
 * What is wrong with a ZIP code, or null when OpenDash delivers there. New
 * York City has the 100 to 104, 111 to 114 and 116 ZIP codes, plus 11004 and
 * 11005 in Queens. The rest of 110 is Nassau County.
 */
export function zipProblem(postalCode: string): string | null {
  const zip = postalCode.trim();
  if (!/^\d{5}(-\d{4})?$/.test(zip)) {
    return "Check the ZIP code. It should be 5 numbers.";
  }
  return /^(10[0-4]|11[1-46])|^1100[45]/.test(zip)
    ? null
    : "OpenDash only delivers in New York City for now.";
}

/** "1 mile", "5 miles" or "7.2 miles". */
export function milesText(miles: number): string {
  return `${miles} ${miles === 1 ? "mile" : "miles"}`;
}

export function estimateTrip(
  straightMiles: number | null,
  rates: PayRates,
): Trip {
  const miles =
    straightMiles == null
      ? rates.fallbackTripTenthMiles / 10
      : Math.max(0.1, Math.round(straightMiles * ROAD_FACTOR * 10) / 10);
  return {
    miles,
    minutes: Math.max(1, Math.round(miles * rates.minutesPerMile)),
    assumed: straightMiles == null,
  };
}

/** Pay by the trip: the same for every driver, close or far. */
export function formulaPayCents(trip: Trip, rates: PayRates): number {
  return Math.round(
    rates.payPerMinuteCents * (rates.payHandlingMinutes + trip.minutes) +
      rates.payPerMileCents * trip.miles,
  );
}

function hourlyCents(minutes: number, rates: PayRates): number {
  return Math.round((rates.minHourlyCents * minutes) / 60);
}

/**
 * The delivery price shown at checkout. It covers the trip pay and the
 * minimum hourly pay with an allowance for the drive to the restaurant, so
 * it is the most a customer pays. It never goes up afterwards.
 */
export function deliveryPriceCents(trip: Trip, rates: PayRates): number {
  return Math.max(
    formulaPayCents(trip, rates),
    hourlyCents(
      rates.payHandlingMinutes + trip.minutes + rates.driveAllowanceMinutes,
      rates,
    ),
  );
}

/**
 * What the driver is paid before the tip: the trip pay, or the minimum
 * hourly pay for the minutes from accepting to drop-off when that is more.
 */
export function finalPayCents(
  trip: Trip,
  rates: PayRates,
  actualMinutes: number,
): number {
  return Math.max(
    formulaPayCents(trip, rates),
    hourlyCents(actualMinutes, rates),
  );
}

/** What a card processor takes: 2.9% plus 30 cents. */
export const CARD_RATE = 0.029;
export const CARD_FIXED_CENTS = 30;

export function cardCostCents(chargedCents: number): number {
  return Math.round(chargedCents * CARD_RATE) + CARD_FIXED_CENTS;
}

/**
 * The fee to add to an amount so the card cost is covered exactly. Rounding
 * up can land a cent over, and that cent stays with the customer.
 */
export function processingFeeFor(baseCents: number): number {
  let fee =
    Math.ceil((baseCents + CARD_FIXED_CENTS) / (1 - CARD_RATE)) - baseCents;
  while (fee > cardCostCents(baseCents + fee)) fee -= 1;
  return fee;
}

export interface Totals {
  subtotalCents: number;
  deliveryFeeCents: number;
  serviceFeeCents: number;
  taxCents: number;
  tipCents: number;
  processingFeeCents: number;
  totalCents: number;
}

/** What the customer pays. The server recomputes this; never trust a client. */
export function computeTotals(input: {
  subtotalCents: number;
  deliveryFeeCents: number;
  tipCents: number;
  fees: FeeSettings;
}): Totals {
  const serviceFeeCents = Math.round(
    (input.subtotalCents * input.fees.serviceFeeBps) / 10000,
  );
  const taxCents = 0;
  const base =
    input.subtotalCents +
    input.deliveryFeeCents +
    serviceFeeCents +
    taxCents +
    input.tipCents;
  const processingFeeCents = input.fees.passProcessingFee
    ? processingFeeFor(base)
    : 0;
  return {
    subtotalCents: input.subtotalCents,
    deliveryFeeCents: input.deliveryFeeCents,
    serviceFeeCents,
    taxCents,
    tipCents: input.tipCents,
    processingFeeCents,
    totalCents: base + processingFeeCents,
  };
}

/** Tip choices at checkout, as a share of the food. New York asks for 10% or more. */
export const TIP_PERCENTS = [10, 15, 20] as const;

export function tipForPercent(subtotalCents: number, percent: number): number {
  return Math.round((subtotalCents * percent) / 100);
}

/** The most the tip box takes. */
export const MAX_TIP_CENTS = 20000;

/** Reads a typed tip. Leaving the box empty is not the same as tipping 0. */
export function parseTip(
  text: string,
): { cents: number; error: null } | { cents: null; error: string } {
  const typed = text.trim().replace(/^\$/, "");
  if (typed === "") {
    return { cents: null, error: "Enter a tip, or 0 for no tip." };
  }
  if (!/^(\d+\.?\d{0,2}|\.\d{1,2})$/.test(typed)) {
    return { cents: null, error: "Enter the tip as a number, such as 4.50." };
  }
  const cents = Math.round(Number(typed) * 100);
  if (cents > MAX_TIP_CENTS) {
    return {
      cents: null,
      error: `The most you can tip here is $${MAX_TIP_CENTS / 100}.`,
    };
  }
  return { cents, error: null };
}

// ------------------------------------------------------------------- Cart

/** The most of one dish, with the same choices, in one order. */
export const MAX_QUANTITY = 20;

/**
 * A key for one checkout. Sending the same key again returns the order that
 * was already placed, so it only has to be different each time, not secret.
 */
export function newCheckoutKey(): string {
  const part = () => Math.random().toString(36).slice(2, 12).padEnd(10, "0");
  return `${Date.now().toString(36)}-${part()}-${part()}`;
}

/** The same dish with the same choices is one line in a cart. */
export function cartLineKey(menuItemId: string, optionIds: string[]): string {
  return [menuItemId, ...[...optionIds].sort()].join("|");
}

/** Whether two carts hold the same dishes, choices and quantities. */
export function sameLines(
  a: { key: string; quantity: number }[],
  b: { key: string; quantity: number }[],
): boolean {
  return (
    a.length === b.length &&
    a.every((l) => b.some((x) => x.key === l.key && x.quantity === l.quantity))
  );
}

/** Brings the prices saved in a cart up to date with the menu. */
export function repriceLines<
  T extends { menuItemId: string; optionIds: string[]; unitPriceCents: number },
>(
  lines: T[],
  items: {
    id: string;
    priceCents: number;
    optionGroups: { options: { id: string; extraCents: number }[] }[];
  }[],
): T[] {
  return lines.map((line) => {
    const item = items.find((i) => i.id === line.menuItemId);
    if (!item) return line;
    const extras = item.optionGroups
      .flatMap((g) => g.options)
      .filter((o) => line.optionIds.includes(o.id))
      .reduce((sum, o) => sum + o.extraCents, 0);
    return { ...line, unitPriceCents: item.priceCents + extras };
  });
}

// ------------------------------------------------------------------- Time

/** Where OpenDash runs. Opening hours and "today" follow this clock. */
export const TIME_ZONE = "America/New_York";

/** The day of the week in the launch city, with Sunday as 0. */
export function localWeekday(at: Date = new Date()): number {
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    weekday: "short",
  }).format(at);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(day);
}

// ----------------------------------------------------------------- Errors

const FIELD_NAMES: Record<string, string> = {
  dropoff: "delivery address",
  address: "address",
  line1: "street address",
  line2: "apartment or unit",
  city: "city",
  state: "state",
  postalCode: "ZIP code",
  name: "name",
  phone: "phone number",
  email: "email address",
  staffEmail: "email address",
  tipCents: "tip",
  lines: "items in your cart",
  note: "note",
  notes: "note for the driver",
  body: "message",
  label: "name for this address",
  reason: "reason",
  description: "description",
  priceCents: "price",
  groups: "choices",
  hours: "opening hours",
  prepMinutes: "minutes to prepare an order",
  readyInMinutes: "ready time",
  items: "items",
  amountCents: "refund amount",
  maxDeliveryMiles: "farthest delivery",
  reply: "reply",
  contactPhone: "contact phone number",
  contactEmail: "contact email address",
};

/**
 * One plain sentence for an error from the server. Input that failed a check
 * comes back as a list of fields, which nobody should have to read raw.
 */
export function errorText(error: unknown): string {
  const e = (error ?? {}) as {
    message?: string;
    data?: {
      code?: string;
      zodError?: {
        formErrors?: string[];
        fieldErrors?: Record<string, string[] | undefined>;
      } | null;
    } | null;
  };
  const zod = e.data?.zodError;
  if (zod) {
    const [field, messages] = Object.entries(zod.fieldErrors ?? {})[0] ?? [];
    const message = messages?.[0] ?? zod.formErrors?.[0];
    // Messages we wrote ourselves are already sentences.
    if (message && !/^(Invalid|Too (small|big)|Unrecognized)/.test(message)) {
      return message;
    }
    const label = field ? FIELD_NAMES[field] : undefined;
    return label
      ? `Check the ${label} and try again.`
      : "Something you entered isn’t right. Check it and try again.";
  }
  if (e.data?.code === "INTERNAL_SERVER_ERROR") {
    return "Something went wrong on our side. Try again in a moment.";
  }
  const message = e.message ?? "";
  if (!e.data && /fetch|network|load failed|json/i.test(message)) {
    return "We couldn’t reach OpenDash. Check your connection and try again.";
  }
  // An error without its own words carries only a code, such as NOT_FOUND.
  if (!message || /^[A-Z_]+$/.test(message)) {
    return "That didn’t work. Refresh and try again.";
  }
  return message;
}

// --------------------------------------------------------------- Statuses

/** What the customer reads when a restaurant never answered. */
export const NO_ANSWER_REASON =
  "The restaurant didn't answer, so we cancelled your order and you were not charged.";

export const ORDER_STATUS_LABEL = {
  pending_payment: "Waiting for payment",
  placed: "New",
  accepted: "Being prepared",
  ready: "Ready for pickup",
  picked_up: "On its way",
  delivered: "Delivered",
  failed: "Not delivered",
  rejected: "Rejected",
  cancelled: "Cancelled",
} as const;

export const DELIVERY_STATUS_LABEL = {
  open: "Finding a driver",
  claimed: "Driver on the way",
  picked_up: "Picked up",
  delivered: "Delivered",
  failed: "Failed",
} as const;

/** How long a driver waits at the door for a customer who isn't answering. */
export const DOOR_WAIT_MINUTES = 5;

/** What a driver can say when they can't finish a delivery. */
export const DRIVER_FAIL_REASONS = ["driver_issue", "food_issue"] as const;

/** Why a restaurant can't make an order it already accepted. */
export const KITCHEN_CANCEL_REASONS = {
  out_of_ingredient: {
    label: "Out of an ingredient",
    customer: "ran out of an ingredient",
  },
  too_busy: {
    label: "Too busy",
    customer: "is too busy to make it",
  },
  closing: { label: "Closing", customer: "is closing" },
} as const;
export type KitchenCancelReason = keyof typeof KITCHEN_CANCEL_REASONS;

/** The extra minutes a kitchen can ask for. */
export const MORE_MINUTES = [5, 10, 15] as const;

/** How long after delivery a customer can report a problem. */
export const REPORT_HOURS = 48;

export const PROBLEM_KIND_LABEL = {
  missing_items: "Missing items",
  bad_items: "Wrong or poor quality item",
  never_arrived: "Never arrived",
  other: "Something else",
} as const;
export type ProblemKind = keyof typeof PROBLEM_KIND_LABEL;

/** The kinds of problem that are about particular items. */
export function asksForItems(kind: ProblemKind) {
  return kind === "missing_items" || kind === "bad_items";
}

export const PROBLEM_SENT_TEXT =
  "Thanks. OpenDash will look at this and reply here, usually within a day.";

/** What the customer reads when a driver couldn't bring the food. */
export function failedText(
  reason: string | null,
  driver: string,
  note?: string | null,
) {
  if (reason === "driver_issue") {
    return `${driver} couldn’t finish the delivery, so your food isn’t coming.`;
  }
  if (reason === "food_issue") {
    return "Something happened to your food on the way, so it isn’t coming.";
  }
  const why = note?.trim().replace(/[.!?]+$/, "");
  return `Your food isn’t coming.${why ? ` Reason: ${why}.` : ""}`;
}

/** Time left on a countdown, such as "4:05". */
export function countdown(until: Date, now: number = Date.now()) {
  const left = Math.max(0, Math.ceil((until.getTime() - now) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

/** What a customer can say about the food or the delivery. */
export type Thumb = "up" | "down";
export const THUMB_LABEL: Record<Thumb, string> = {
  up: "Good",
  down: "Not good",
};

/** How long after delivery a customer can rate it, or change their answer. */
export const RATE_HOURS = 48;

/** "95% thumbs up from 20 ratings", or a plain line when there are none. */
export function ratingText(r: { up: number; down: number }) {
  const count = r.up + r.down;
  if (count === 0) return "No ratings yet";
  return `${Math.round((r.up / count) * 100)}% thumbs up from ${count} ${count === 1 ? "rating" : "ratings"}`;
}

/** What a restaurant or driver reads about getting in touch when paused. */
export function contactText(
  contact: { phone: string | null; email: string | null } | null | undefined,
) {
  const ways = [contact?.phone, contact?.email].filter(Boolean).join(" or ");
  return ways ? `Contact OpenDash at ${ways}.` : "Contact OpenDash.";
}

/** The three ways a dish can stand, as the kitchen sets them. */
export const DISH_STATES = ["available", "sold_out_today", "hidden"] as const;
export type DishState = (typeof DISH_STATES)[number];
export const DISH_STATE_LABEL: Record<DishState, string> = {
  available: "Available",
  sold_out_today: "Sold out today",
  hidden: "Hidden",
};

export const VEHICLE_LABEL = {
  bike: "Bike",
  scooter: "Scooter",
  car: "Car",
  foot: "On foot",
} as const;

// ------------------------------------------------------------ Input shapes

export const AddressInput = z.object({
  line1: z.string().trim().min(3).max(120),
  line2: z.string().trim().max(60).optional(),
  city: z.string().trim().min(2).max(60),
  state: z.string().trim().min(2).max(30),
  postalCode: z.string().trim().min(3).max(12),
  notes: z.string().trim().max(240).optional(),
  /** Where it is on the map, when the phone has looked it up. */
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
export type AddressInput = z.infer<typeof AddressInput>;

export const CartLineInput = z.object({
  menuItemId: z.uuid(),
  quantity: z.number().int().min(1).max(MAX_QUANTITY),
  optionIds: z.array(z.uuid()).max(20).default([]),
  note: z.string().trim().max(140).optional(),
});
export type CartLineInput = z.infer<typeof CartLineInput>;

export const PlaceOrderInput = z.object({
  restaurantId: z.uuid(),
  lines: z.array(CartLineInput).min(1).max(40),
  dropoff: AddressInput,
  tipCents: z.number().int().min(0).max(MAX_TIP_CENTS),
  /** The "at most" total on the screen. The order is refused if it costs more. */
  expectedTotalCents: z.number().int().min(0),
  /** From newCheckoutKey(). The same key never makes a second order. */
  idempotencyKey: z.string().min(16).max(64),
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().min(7).max(20),
  note: z.string().trim().max(240).optional(),
});
export type PlaceOrderInput = z.infer<typeof PlaceOrderInput>;

export const ReportProblemInput = z
  .object({
    orderId: z.uuid(),
    kind: z.enum(["missing_items", "bad_items", "never_arrived", "other"]),
    items: z
      .array(
        z.object({
          orderItemId: z.uuid(),
          quantity: z.number().int().min(1).max(MAX_QUANTITY),
        }),
      )
      .max(40)
      .default([]),
    note: z.string().trim().max(500).optional(),
  })
  .refine((p) => !asksForItems(p.kind) || p.items.length > 0, {
    path: ["items"],
    message: "Pick the items this is about.",
  })
  .refine((p) => p.kind !== "other" || !!p.note, {
    path: ["note"],
    message: "Tell us what was wrong.",
  });
export type ReportProblemInput = z.infer<typeof ReportProblemInput>;

export const MenuItemInput = z.object({
  id: z.uuid().optional(),
  restaurantId: z.uuid(),
  categoryId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).optional(),
  priceCents: z.number().int().min(0).max(100000),
  /** Left out when an edit should not change it. */
  isAvailable: z.boolean().optional(),
});
export type MenuItemInput = z.infer<typeof MenuItemInput>;
