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
  /** True when an address had no map position and a typical trip was assumed. */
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

/** The fee to add to an amount so the card cost is covered exactly. */
export function processingFeeFor(baseCents: number): number {
  return (
    Math.ceil((baseCents + CARD_FIXED_CENTS) / (1 - CARD_RATE)) - baseCents
  );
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

// --------------------------------------------------------------- Statuses

export const ORDER_STATUS_LABEL = {
  pending_payment: "Waiting for payment",
  placed: "New",
  accepted: "Being prepared",
  ready: "Ready for pickup",
  picked_up: "On its way",
  delivered: "Delivered",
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
});
export type AddressInput = z.infer<typeof AddressInput>;

export const CartLineInput = z.object({
  menuItemId: z.uuid(),
  quantity: z.number().int().min(1).max(20),
  optionIds: z.array(z.uuid()).max(20).default([]),
  note: z.string().trim().max(140).optional(),
});
export type CartLineInput = z.infer<typeof CartLineInput>;

export const PlaceOrderInput = z.object({
  restaurantId: z.uuid(),
  lines: z.array(CartLineInput).min(1).max(40),
  dropoff: AddressInput,
  tipCents: z.number().int().min(0).max(20000),
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().min(7).max(20),
  note: z.string().trim().max(240).optional(),
});
export type PlaceOrderInput = z.infer<typeof PlaceOrderInput>;

export const MenuItemInput = z.object({
  id: z.uuid().optional(),
  restaurantId: z.uuid(),
  categoryId: z.uuid(),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).optional(),
  priceCents: z.number().int().min(0).max(100000),
  isAvailable: z.boolean().default(true),
});
export type MenuItemInput = z.infer<typeof MenuItemInput>;
