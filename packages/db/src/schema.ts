import { relations } from "drizzle-orm";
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
] as const;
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
  timezone: t.text().notNull().default("America/Los_Angeles"),
  currency: t.text().notNull().default("usd"),
  /** Share of the food subtotal kept to cover running costs, in basis points. */
  serviceFeeBps: t.integer().notNull().default(1000),
  /** Flat fee per delivery, paid in full to the courier. */
  deliveryFeeCents: t.integer().notNull().default(400),
  processingPaidBy: t
    .text({ enum: ["coop", "restaurant"] })
    .notNull()
    .default("coop"),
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
  line1: t.text().notNull(),
  line2: t.text(),
  city: t.text().notNull(),
  state: t.text().notNull(),
  postalCode: t.text().notNull(),
  lat: t.doublePrecision(),
  lng: t.doublePrecision(),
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
    addressId: t
      .uuid()
      .notNull()
      .references(() => address.id),
    phone: t.text(),
    isOpen: t.boolean().notNull().default(true),
    prepMinutes: t.integer().notNull().default(25),
    stripeAccountId: t.text(),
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
  isAvailable: t.boolean().notNull().default(true),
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
    dropoffNotes: t.text(),
    subtotalCents: t.integer().notNull(),
    deliveryFeeCents: t.integer().notNull(),
    serviceFeeCents: t.integer().notNull(),
    taxCents: t.integer().notNull().default(0),
    tipCents: t.integer().notNull().default(0),
    totalCents: t.integer().notNull(),
    note: t.text(),
    estimatedReadyAt: t.timestamp({ withTimezone: true }),
    placedAt: t.timestamp({ withTimezone: true }),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [
    index("order_restaurant_idx").on(table.restaurantId, table.status),
    index("order_customer_idx").on(table.customerId),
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
    dropoffName: t.text().notNull(),
    dropoffPhone: t.text(),
    dropoffLine1: t.text().notNull(),
    dropoffLine2: t.text(),
    dropoffCity: t.text().notNull(),
    dropoffLat: t.doublePrecision(),
    dropoffLng: t.doublePrecision(),
    dropoffNotes: t.text(),
    courierPayCents: t.integer().notNull(),
    claimedAt: t.timestamp({ withTimezone: true }),
    pickedUpAt: t.timestamp({ withTimezone: true }),
    deliveredAt: t.timestamp({ withTimezone: true }),
    createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
  }),
  (table) => [
    index("delivery_status_idx").on(table.coopId, table.status),
    index("delivery_courier_idx").on(table.courierId),
  ],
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
  status: t.text({ enum: PAYMENT_STATUSES }).notNull().default("pending"),
  createdAt: t.timestamp({ withTimezone: true }).notNull().defaultNow(),
}));

/** One share of an order's money. An order's entries add up to its payment. */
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

export const deliveryRelations = relations(delivery, ({ one }) => ({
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
