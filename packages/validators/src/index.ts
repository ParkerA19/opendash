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
  deliveryFeeCents: number;
}

export interface Totals {
  subtotalCents: number;
  deliveryFeeCents: number;
  serviceFeeCents: number;
  taxCents: number;
  tipCents: number;
  totalCents: number;
}

/** What the customer pays. The server recomputes this; never trust a client. */
export function computeTotals(input: {
  subtotalCents: number;
  tipCents: number;
  fees: FeeSettings;
}): Totals {
  const serviceFeeCents = Math.round(
    (input.subtotalCents * input.fees.serviceFeeBps) / 10000,
  );
  const taxCents = 0;
  return {
    subtotalCents: input.subtotalCents,
    deliveryFeeCents: input.fees.deliveryFeeCents,
    serviceFeeCents,
    taxCents,
    tipCents: input.tipCents,
    totalCents:
      input.subtotalCents +
      input.fees.deliveryFeeCents +
      serviceFeeCents +
      taxCents +
      input.tipCents,
  };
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
  open: "No courier yet",
  claimed: "Courier claimed",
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
