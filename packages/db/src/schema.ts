import { relations, sql } from "drizzle-orm";
import { index, pgTable, uniqueIndex } from "drizzle-orm/pg-core";

import { user } from "./auth-schema";

export * from "./auth-schema";

/**
 * Money is always stored as whole cents in integer columns ending in `Cents`.
 * Every restaurant, order, delivery and courier profile carries its co-op.
 */

export const COOP_ROLES = ["admin", "courier"] as const;
export const VEHICLES = ["bike", "scooter", "car", "foot"] as const;
export const COURIER_STATES = ["offline", "available", "busy"] as const;
export const ORDER_STATUSES = [
  "pending_payment",
  "placed",
  "accepted",
  "ready",
  "picked_up",
  "delivered",
  "failed",
  "rejected",
  "cancelled",
] as const;
export const DELIVERY_STATUSES = [
  "open",
  "claimed",
  "picked_up",
  "delivered",
  "failed",
] as const;
export const PAYMENT_STATUSES = [
  "pending",
  "authorized",
  "succeeded",
  "failed",
  "refunded",
] as const;
export const LEDGER_RECIPIENTS = [
  "restaurant",
  "courier",
  "coop",
  "processor",
] as const;
export const LEDGER_REASONS = [
  "food",
  "delivery_fee",
  "tip",
  "service_fee",
  "processing_fee",
  /** What the operator pays when food was picked up but never delivered. */
  "failed_delivery",
  /** Paid to a driver, by the restaurant, when it cancels after accepting. */
  "cancellation_pay",
  /** Money given back after delivery, as a minus for whoever bears it. */
  "refund",
] as const;
/** Why a delivery ended without the food reaching the customer. */
export const FAIL_REASONS = [
  "driver_issue",
  "food_issue",
  "operator",
  "order_cancelled",
] as const;
export const PROBLEM_KINDS = [
  "missing_items",
  "bad_items",
  "never_arrived",
  "other",
] as const;
export const PROBLEM_STATUSES = ["open", "refunded", "closed"] as const;
export const THUMBS = ["up", "down"] as const;
export const OFFER_STATUSES = [
  "pending",
  "accepted",
  "declined",
  "expired",
] as const;
export const MAPS_APPS = ["apple", "google"] as const;
export const INVITE_ROLES = ["admin", "courier", "restaurant_staff"] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
export type Vehicle = (typeof VEHICLES)[number];

// ---------------------------------------------------------------- People

export const coop = pgTable("coop", (t) => ({
  id: t.uuid().primaryKey().defaultRandom(),
  name: t.text().notNull(),
  slug: t.text().notNull().unique(),
  city: t.text().notNull(),
  timezone: t.text().notNull().default("America/New_York"),
  currency: t.text().notNull().default("usd"),
  /** Optional share of the food subtotal kept by the operator. Off by default. */
  serviceFeeBps: t.integer().notNull().default(0),
  /** When true the customer pays the card fee as its own line, at cost. */
  passProcessingFee: t.boolean().notNull().default(true),
  // Driver pay = payPerMinuteCents x (payHandlingMinutes + trip minutes)
  //            + payPerMileCents x trip miles, from restaurant to customer.
  payPerMinuteCents: t.integer().notNull().default(40),
  payHandlingMinutes: t.integer().notNull().default(10),
  payPerMileCents: t.integer().notNull().default(35),
  /**
   * Minimum pay per hour before tips, counted from accepting to drop-off.
   * New York City's rate. The delivery price is set so it covers this.
   */
  minHourlyCents: t.integer().notNull().default(2213),
  /** Minutes allowed in the delivery price for the drive to the restaurant. */
  driveAllowanceMinutes: t.integer().notNull().default(10),
  /** Drivers are offered an order this many minutes before the food is ready. */
  dispatchLeadMinutes: t.integer().notNull().default(10),
  /** Used to turn miles into minutes until a routing service is connected. */
  minutesPerMile: t.integer().notNull().default(5),
  /** Trip length assumed when an address has no map position, in tenths of a mile. */
  fallbackTripTenthMiles: t.integer().notNull().default(15),
  /** The longest trip, restaurant to customer, that can be ordered. */
  maxDeliveryMiles: t.doublePrecision().notNull().default(5),
  /** How long one driver has to answer an offer. */
  offerSeconds: t.integer().notNull().default(30),
  /** After this long every online driver can see and take the delivery. */
  openToAllSeconds: t.integer().notNull().default(180),
  /** After this long the customer is told no driver has been found yet. */
  noDriverNoticeSeconds: t.integer().notNull().default(600),
  /**
   * After this long without an answer from the restaurant the customer is told
   * and given a choice. After twice this long the order is cancelled.
   */
  restaurantNoticeSeconds: t.integer().notNull().default(480),
  /** When true the kitchen is asked to start cooking once a driver accepts. */
  cookAfterMatch: t.boolean().notNull().default(false),
  /** What a restaurant pays a driver who had accepted when it cancels. */
  cancellationPayCents: t.integer().notNull().default(300),
  /** How restaurants and drivers reach the operator. Shown when they are paused. */
  contactPhone: t.text(),
  contactEmail: t.text(),
  createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
}));

export const coopMember = pgTable(
  "coop_member",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    userId: t
      .text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    coopId: t
      .uuid()
      .notNull()
      .references(() => coop.id, { onDelete: "cascade" }),
    role: t.text({ enum: COOP_ROLES }).notNull(),
    status: t
      .text({ enum: ["active", "suspended"] })
      .notNull()
      .default("active"),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [
    uniqueIndex("coop_member_unique").on(
      table.userId,
      table.coopId,
      table.role,
    ),
  ],
);

export const courierProfile = pgTable(
  "courier_profile",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    userId: t
      .text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    coopId: t
      .uuid()
      .notNull()
      .references(() => coop.id, { onDelete: "cascade" }),
    vehicle: t.text({ enum: VEHICLES }).notNull().default("bike"),
    state: t.text({ enum: COURIER_STATES }).notNull().default("offline"),
    /** Longest restaurant-to-customer trip this driver will be offered. */
    maxTripMiles: t.doublePrecision(),
    avoidBridgesTunnels: t.boolean().notNull().default(false),
    mapsApp: t.text({ enum: MAPS_APPS }).notNull().default("apple"),
    lastLat: t.doublePrecision(),
    lastLng: t.doublePrecision(),
    lastSeenAt: t.timestamp({ withTimezone: true }),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [
    uniqueIndex("courier_profile_unique").on(table.userId, table.coopId),
  ],
);

export const address = pgTable("address", (t) => ({
  id: t.uuid().primaryKey().defaultRandom(),
  /** The customer who saved it. Empty for a restaurant's address. */
  userId: t.text().references(() => user.id, { onDelete: "cascade" }),
  label: t.text(),
  line1: t.text().notNull(),
  line2: t.text(),
  city: t.text().notNull(),
  state: t.text().notNull(),
  postalCode: t.text().notNull(),
  lat: t.doublePrecision(),
  lng: t.doublePrecision(),
  /** The position is only the middle of the ZIP code, not the real door. */
  approximate: t.boolean().notNull().default(false),
  notes: t.text(),
  createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
}));

// ------------------------------------------------- Restaurants and menus

export const restaurant = pgTable(
  "restaurant",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    coopId: t
      .uuid()
      .notNull()
      .references(() => coop.id, { onDelete: "cascade" }),
    name: t.text().notNull(),
    slug: t.text().notNull(),
    cuisine: t.text(),
    description: t.text(),
    /**
     * Opening hours, one entry per weekday starting on Sunday. Each is
     * ["11:00", "21:00"] or null when closed. Empty means no hours are set.
     */
    hours: t.jsonb().$type<([string, string] | null)[]>(),
    addressId: t
      .uuid()
      .notNull()
      .references(() => address.id),
    phone: t.text(),
    isOpen: t.boolean().notNull().default(true),
    prepMinutes: t.integer().notNull().default(25),
    stripeAccountId: t.text(),
    /** Set while the operator has paused it. The kitchen can't undo this. */
    pausedAt: t.timestamp({ withTimezone: true }),
    /** When the operator took it off OpenDash. Its orders and money stay. */
    removedAt: t.timestamp({ withTimezone: true }),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [uniqueIndex("restaurant_slug_unique").on(table.slug)],
);

export const restaurantStaff = pgTable(
  "restaurant_staff",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    userId: t
      .text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    restaurantId: t
      .uuid()
      .notNull()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    role: t
      .text({ enum: ["owner", "staff"] })
      .notNull()
      .default("staff"),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [
    uniqueIndex("restaurant_staff_unique").on(table.userId, table.restaurantId),
  ],
);

export const invite = pgTable(
  "invite",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    email: t.text().notNull(),
    role: t.text({ enum: INVITE_ROLES }).notNull(),
    coopId: t
      .uuid()
      .notNull()
      .references(() => coop.id, { onDelete: "cascade" }),
    restaurantId: t
      .uuid()
      .references(() => restaurant.id, { onDelete: "cascade" }),
    vehicle: t.text({ enum: VEHICLES }),
    invitedBy: t.text().references(() => user.id, { onDelete: "set null" }),
    acceptedAt: t.timestamp({ withTimezone: true }),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [index("invite_email_idx").on(table.email)],
);

export const menuCategory = pgTable("menu_category", (t) => ({
  id: t.uuid().primaryKey().defaultRandom(),
  restaurantId: t
    .uuid()
    .notNull()
    .references(() => restaurant.id, { onDelete: "cascade" }),
  name: t.text().notNull(),
  position: t.integer().notNull().default(0),
}));

export const menuItem = pgTable("menu_item", (t) => ({
  id: t.uuid().primaryKey().defaultRandom(),
  restaurantId: t
    .uuid()
    .notNull()
    .references(() => restaurant.id, { onDelete: "cascade" }),
  categoryId: t
    .uuid()
    .notNull()
    .references(() => menuCategory.id, { onDelete: "cascade" }),
  name: t.text().notNull(),
  description: t.text(),
  priceCents: t.integer().notNull(),
  /** Off means hidden: customers don't see the dish at all. */
  isAvailable: t.boolean().notNull().default(true),
  /** Shown as sold out until this moment, the start of the next day. */
  soldOutUntil: t.timestamp({ withTimezone: true }),
  imageUrl: t.text(),
  position: t.integer().notNull().default(0),
}));

export const optionGroup = pgTable("option_group", (t) => ({
  id: t.uuid().primaryKey().defaultRandom(),
  menuItemId: t
    .uuid()
    .notNull()
    .references(() => menuItem.id, { onDelete: "cascade" }),
  name: t.text().notNull(),
  minChoices: t.integer().notNull().default(0),
  maxChoices: t.integer().notNull().default(1),
  position: t.integer().notNull().default(0),
}));

export const option = pgTable("option", (t) => ({
  id: t.uuid().primaryKey().defaultRandom(),
  optionGroupId: t
    .uuid()
    .notNull()
    .references(() => optionGroup.id, { onDelete: "cascade" }),
  name: t.text().notNull(),
  extraCents: t.integer().notNull().default(0),
  /** Off means sold out: customers see it but can't pick it. */
  isAvailable: t.boolean().notNull().default(true),
  position: t.integer().notNull().default(0),
}));

// ---------------------------------------------------------------- Orders

export const order = pgTable(
  "order",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    /** Short number people can read out, such as #1042. */
    number: t
      .integer()
      .notNull()
      .generatedAlwaysAsIdentity({ startWith: 1001 }),
    coopId: t
      .uuid()
      .notNull()
      .references(() => coop.id),
    customerId: t
      .text()
      .notNull()
      .references(() => user.id),
    restaurantId: t
      .uuid()
      .notNull()
      .references(() => restaurant.id),
    status: t.text({ enum: ORDER_STATUSES }).notNull(),
    /** Made by the customer's device per checkout, so a retry can't order twice. */
    idempotencyKey: t.text(),
    // Copied at order time so later edits never change a past order.
    customerName: t.text().notNull(),
    customerPhone: t.text(),
    dropoffLine1: t.text().notNull(),
    dropoffLine2: t.text(),
    dropoffCity: t.text().notNull(),
    dropoffState: t.text().notNull(),
    dropoffPostalCode: t.text().notNull(),
    dropoffLat: t.doublePrecision(),
    dropoffLng: t.doublePrecision(),
    dropoffApproximate: t.boolean().notNull().default(false),
    dropoffNotes: t.text(),
    subtotalCents: t.integer().notNull(),
    deliveryFeeCents: t.integer().notNull(),
    serviceFeeCents: t.integer().notNull(),
    taxCents: t.integer().notNull().default(0),
    tipCents: t.integer().notNull().default(0),
    /** The card fee passed on to the customer, when the operator does that. */
    processingFeeCents: t.integer().notNull().default(0),
    totalCents: t.integer().notNull(),
    /** The total held on the card at checkout. The final total is never more. */
    holdCents: t.integer().notNull().default(0),
    /** What the driver earns before the tip. An estimate until delivery. */
    deliveryPayCents: t.integer().notNull().default(0),
    /** Delivery price minus driver pay, which the customer is never charged. */
    deliveryRefundCents: t.integer().notNull().default(0),
    /** When the final amount was worked out and charged. */
    settledAt: t.timestamp({ withTimezone: true }),
    tripMiles: t.doublePrecision(),
    tripMinutes: t.integer(),
    note: t.text(),
    /** Minutes the kitchen said it needs, kept so the clock can start at match. */
    readyInMinutes: t.integer(),
    /** Set when the customer chooses to keep waiting for a driver or an answer. */
    keepWaitingAt: t.timestamp({ withTimezone: true }),
    estimatedReadyAt: t.timestamp({ withTimezone: true }),
    /** The extra minutes the kitchen last asked for. Empty if it never did. */
    delayMinutes: t.integer(),
    placedAt: t.timestamp({ withTimezone: true }),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [
    index("order_restaurant_idx").on(table.restaurantId, table.status),
    index("order_customer_idx").on(table.customerId),
    uniqueIndex("order_idempotency_unique").on(
      table.customerId,
      table.idempotencyKey,
    ),
  ],
);

export const orderItem = pgTable("order_item", (t) => ({
  id: t.uuid().primaryKey().defaultRandom(),
  orderId: t
    .uuid()
    .notNull()
    .references(() => order.id, { onDelete: "cascade" }),
  menuItemId: t.uuid().references(() => menuItem.id, { onDelete: "set null" }),
  name: t.text().notNull(),
  unitPriceCents: t.integer().notNull(),
  quantity: t.integer().notNull(),
  note: t.text(),
}));

export const orderItemOption = pgTable("order_item_option", (t) => ({
  id: t.uuid().primaryKey().defaultRandom(),
  orderItemId: t
    .uuid()
    .notNull()
    .references(() => orderItem.id, { onDelete: "cascade" }),
  groupName: t.text().notNull(),
  name: t.text().notNull(),
  extraCents: t.integer().notNull().default(0),
}));

// -------------------------------------------------------------- Delivery

/**
 * A generic job: pick up here, drop off there, pay the courier this much.
 * The order link is optional so other kinds of work can reuse it later.
 */
export const delivery = pgTable(
  "delivery",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    coopId: t
      .uuid()
      .notNull()
      .references(() => coop.id),
    orderId: t
      .uuid()
      .unique()
      .references(() => order.id, { onDelete: "cascade" }),
    courierId: t.text().references(() => user.id),
    status: t.text({ enum: DELIVERY_STATUSES }).notNull().default("open"),
    pickupName: t.text().notNull(),
    pickupPhone: t.text(),
    pickupLine1: t.text().notNull(),
    pickupCity: t.text().notNull(),
    pickupLat: t.doublePrecision(),
    pickupLng: t.doublePrecision(),
    pickupApproximate: t.boolean().notNull().default(false),
    dropoffName: t.text().notNull(),
    dropoffPhone: t.text(),
    dropoffLine1: t.text().notNull(),
    dropoffLine2: t.text(),
    dropoffCity: t.text().notNull(),
    dropoffLat: t.doublePrecision(),
    dropoffLng: t.doublePrecision(),
    dropoffApproximate: t.boolean().notNull().default(false),
    dropoffNotes: t.text(),
    /** Base pay plus tip. */
    courierPayCents: t.integer().notNull(),
    basePayCents: t.integer().notNull().default(0),
    tipCents: t.integer().notNull().default(0),
    tripMiles: t.doublePrecision(),
    tripMinutes: t.integer(),
    /** When drivers start being offered it, timed to the food being ready. */
    matchFrom: t.timestamp({ withTimezone: true }),
    /** When every online driver can see it, not only the one being offered it. */
    openToAllAt: t.timestamp({ withTimezone: true }),
    arrivedAt: t.timestamp({ withTimezone: true }),
    claimedAt: t.timestamp({ withTimezone: true }),
    pickedUpAt: t.timestamp({ withTimezone: true }),
    deliveredAt: t.timestamp({ withTimezone: true }),
    /** When the driver, at the door, started waiting for the customer. */
    doorWaitStartedAt: t.timestamp({ withTimezone: true }),
    leftAtDoor: t.boolean().notNull().default(false),
    failedAt: t.timestamp({ withTimezone: true }),
    failReason: t.text({ enum: FAIL_REASONS }),
    /** When the operator dealt with a failed delivery, so it stops showing. */
    failSeenAt: t.timestamp({ withTimezone: true }),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [
    index("delivery_status_idx").on(table.coopId, table.status),
    index("delivery_courier_idx").on(table.courierId),
    // A driver can only be on one delivery at a time.
    uniqueIndex("delivery_one_active_per_courier")
      .on(table.courierId)
      .where(sql`status in ('claimed', 'picked_up')`),
  ],
);

/** One driver being asked to take one delivery, with a time limit. */
export const deliveryOffer = pgTable(
  "delivery_offer",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    deliveryId: t
      .uuid()
      .notNull()
      .references(() => delivery.id, { onDelete: "cascade" }),
    courierId: t
      .text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: t.text({ enum: OFFER_STATUSES }).notNull().default("pending"),
    expiresAt: t.timestamp({ withTimezone: true }).notNull(),
    respondedAt: t.timestamp({ withTimezone: true }),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [
    index("delivery_offer_delivery_idx").on(table.deliveryId),
    index("delivery_offer_courier_idx").on(table.courierId, table.status),
  ],
);

/** A text between the customer and the driver while an order is on its way. */
export const message = pgTable(
  "message",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    orderId: t
      .uuid()
      .notNull()
      .references(() => order.id, { onDelete: "cascade" }),
    senderId: t.text().references(() => user.id, { onDelete: "set null" }),
    senderRole: t.text({ enum: ["customer", "courier"] }).notNull(),
    body: t.text().notNull(),
    readAt: t.timestamp({ withTimezone: true }),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [index("message_order_idx").on(table.orderId)],
);

/** One change to an order or to its delivery, kept as an audit trail. */
export const orderEvent = pgTable(
  "order_event",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    orderId: t.uuid().references(() => order.id, { onDelete: "cascade" }),
    deliveryId: t.uuid().references(() => delivery.id, { onDelete: "cascade" }),
    subject: t.text({ enum: ["order", "delivery"] }).notNull(),
    fromStatus: t.text(),
    toStatus: t.text().notNull(),
    actorId: t.text().references(() => user.id, { onDelete: "set null" }),
    note: t.text(),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [index("order_event_order_idx").on(table.orderId)],
);

// ----------------------------------------------------------------- Money

export const payment = pgTable("payment", (t) => ({
  id: t.uuid().primaryKey().defaultRandom(),
  orderId: t
    .uuid()
    .notNull()
    .references(() => order.id, { onDelete: "cascade" }),
  provider: t.text({ enum: ["test", "stripe"] }).notNull(),
  providerPaymentId: t.text(),
  amountCents: t.integer().notNull(),
  processingFeeCents: t.integer().notNull().default(0),
  /** The amount first held on the card. amountCents is what was charged. */
  authorizedCents: t.integer().notNull().default(0),
  /** Given back after the charge. The customer paid amountCents minus this. */
  refundedCents: t.integer().notNull().default(0),
  status: t.text({ enum: PAYMENT_STATUSES }).notNull().default("pending"),
  createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
}));

/**
 * One share of an order's money. An order's entries add up to what the
 * customer paid after refunds, so to zero when they paid nothing.
 */
export const ledgerEntry = pgTable(
  "ledger_entry",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    orderId: t
      .uuid()
      .notNull()
      .references(() => order.id, { onDelete: "cascade" }),
    recipientType: t.text({ enum: LEDGER_RECIPIENTS }).notNull(),
    /** Restaurant id, co-op id or courier user id. Empty until known. */
    recipientId: t.text(),
    amountCents: t.integer().notNull(),
    reason: t.text({ enum: LEDGER_REASONS }).notNull(),
    paidOutAt: t.timestamp({ withTimezone: true }),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [index("ledger_order_idx").on(table.orderId)],
);

/** Something a customer says was wrong with an order that was delivered. */
export const orderProblem = pgTable(
  "order_problem",
  (t) => ({
    id: t.uuid().primaryKey().defaultRandom(),
    orderId: t
      .uuid()
      .notNull()
      .references(() => order.id, { onDelete: "cascade" }),
    kind: t.text({ enum: PROBLEM_KINDS }).notNull(),
    /** Which of the order's items, and how many of each. */
    items: t
      .jsonb()
      .$type<{ orderItemId: string; quantity: number }[]>()
      .notNull()
      .default([]),
    note: t.text(),
    status: t.text({ enum: PROBLEM_STATUSES }).notNull().default("open"),
    refundCents: t.integer().notNull().default(0),
    /** What the operator wrote back. */
    reply: t.text(),
    resolvedBy: t.text().references(() => user.id, { onDelete: "set null" }),
    resolvedAt: t.timestamp({ withTimezone: true }),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [
    index("order_problem_order_idx").on(table.orderId),
    // One open report at a time, even when it is sent twice at once.
    uniqueIndex("order_problem_one_open")
      .on(table.orderId)
      .where(sql`status = 'open'`),
  ],
);

/** What the customer thought of the food and the delivery. Both are optional. */
export const orderRating = pgTable("order_rating", (t) => ({
  id: t.uuid().primaryKey().defaultRandom(),
  orderId: t
    .uuid()
    .notNull()
    .unique()
    .references(() => order.id, { onDelete: "cascade" }),
  food: t.text({ enum: THUMBS }),
  foodNote: t.text(),
  delivery: t.text({ enum: THUMBS }),
  deliveryNote: t.text(),
  createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
}));

// ------------------------------------------------------------- Relations

export const coopRelations = relations(coop, ({ many }) => ({
  members: many(coopMember),
  restaurants: many(restaurant),
  couriers: many(courierProfile),
}));

export const coopMemberRelations = relations(coopMember, ({ one }) => ({
  user: one(user, { fields: [coopMember.userId], references: [user.id] }),
  coop: one(coop, { fields: [coopMember.coopId], references: [coop.id] }),
}));

export const courierProfileRelations = relations(courierProfile, ({ one }) => ({
  user: one(user, { fields: [courierProfile.userId], references: [user.id] }),
  coop: one(coop, { fields: [courierProfile.coopId], references: [coop.id] }),
}));

export const restaurantRelations = relations(restaurant, ({ one, many }) => ({
  coop: one(coop, { fields: [restaurant.coopId], references: [coop.id] }),
  address: one(address, {
    fields: [restaurant.addressId],
    references: [address.id],
  }),
  staff: many(restaurantStaff),
  invites: many(invite),
  categories: many(menuCategory),
  items: many(menuItem),
}));

export const restaurantStaffRelations = relations(
  restaurantStaff,
  ({ one }) => ({
    user: one(user, {
      fields: [restaurantStaff.userId],
      references: [user.id],
    }),
    restaurant: one(restaurant, {
      fields: [restaurantStaff.restaurantId],
      references: [restaurant.id],
    }),
  }),
);

export const inviteRelations = relations(invite, ({ one }) => ({
  coop: one(coop, { fields: [invite.coopId], references: [coop.id] }),
  restaurant: one(restaurant, {
    fields: [invite.restaurantId],
    references: [restaurant.id],
  }),
}));

export const menuCategoryRelations = relations(
  menuCategory,
  ({ one, many }) => ({
    restaurant: one(restaurant, {
      fields: [menuCategory.restaurantId],
      references: [restaurant.id],
    }),
    items: many(menuItem),
  }),
);

export const menuItemRelations = relations(menuItem, ({ one, many }) => ({
  restaurant: one(restaurant, {
    fields: [menuItem.restaurantId],
    references: [restaurant.id],
  }),
  category: one(menuCategory, {
    fields: [menuItem.categoryId],
    references: [menuCategory.id],
  }),
  optionGroups: many(optionGroup),
}));

export const optionGroupRelations = relations(optionGroup, ({ one, many }) => ({
  menuItem: one(menuItem, {
    fields: [optionGroup.menuItemId],
    references: [menuItem.id],
  }),
  options: many(option),
}));

export const optionRelations = relations(option, ({ one }) => ({
  group: one(optionGroup, {
    fields: [option.optionGroupId],
    references: [optionGroup.id],
  }),
}));

export const orderRelations = relations(order, ({ one, many }) => ({
  coop: one(coop, { fields: [order.coopId], references: [coop.id] }),
  customer: one(user, { fields: [order.customerId], references: [user.id] }),
  restaurant: one(restaurant, {
    fields: [order.restaurantId],
    references: [restaurant.id],
  }),
  items: many(orderItem),
  events: many(orderEvent),
  delivery: one(delivery),
  payments: many(payment),
  ledger: many(ledgerEntry),
  messages: many(message),
  problems: many(orderProblem),
  rating: one(orderRating),
}));

export const orderRatingRelations = relations(orderRating, ({ one }) => ({
  order: one(order, { fields: [orderRating.orderId], references: [order.id] }),
}));

export const orderProblemRelations = relations(orderProblem, ({ one }) => ({
  order: one(order, {
    fields: [orderProblem.orderId],
    references: [order.id],
  }),
}));

export const orderItemRelations = relations(orderItem, ({ one, many }) => ({
  order: one(order, { fields: [orderItem.orderId], references: [order.id] }),
  options: many(orderItemOption),
}));

export const orderItemOptionRelations = relations(
  orderItemOption,
  ({ one }) => ({
    orderItem: one(orderItem, {
      fields: [orderItemOption.orderItemId],
      references: [orderItem.id],
    }),
  }),
);

export const orderEventRelations = relations(orderEvent, ({ one }) => ({
  order: one(order, { fields: [orderEvent.orderId], references: [order.id] }),
  actor: one(user, { fields: [orderEvent.actorId], references: [user.id] }),
}));

export const deliveryOfferRelations = relations(deliveryOffer, ({ one }) => ({
  delivery: one(delivery, {
    fields: [deliveryOffer.deliveryId],
    references: [delivery.id],
  }),
  courier: one(user, {
    fields: [deliveryOffer.courierId],
    references: [user.id],
  }),
}));

export const messageRelations = relations(message, ({ one }) => ({
  order: one(order, { fields: [message.orderId], references: [order.id] }),
}));

export const deliveryRelations = relations(delivery, ({ one, many }) => ({
  offers: many(deliveryOffer),
  order: one(order, { fields: [delivery.orderId], references: [order.id] }),
  courier: one(user, { fields: [delivery.courierId], references: [user.id] }),
  coop: one(coop, { fields: [delivery.coopId], references: [coop.id] }),
}));

export const paymentRelations = relations(payment, ({ one }) => ({
  order: one(order, { fields: [payment.orderId], references: [order.id] }),
}));

export const ledgerEntryRelations = relations(ledgerEntry, ({ one }) => ({
  order: one(order, { fields: [ledgerEntry.orderId], references: [order.id] }),
}));
