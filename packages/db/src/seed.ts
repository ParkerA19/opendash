/**
 * Fills a development database with one co-op, four restaurants, a person
 * for each role and a spread of sample orders at every stage. Run with `pnpm db:seed`. It wipes the app's
 * tables first, so it refuses to run against anything but a local database
 * unless SEED_ALLOW_REMOTE=1 is set.
 */
import { and, eq, sql } from "drizzle-orm";

import {
  cardCostCents,
  computeTotals,
  deliveryPriceCents,
  estimateTrip,
  formulaPayCents,
  processingFeeFor,
  straightLineMiles,
} from "@opendash/validators";

import { db } from "./client";
import * as s from "./schema";

/* eslint-disable turbo/no-undeclared-env-vars */
const url = process.env.POSTGRES_URL ?? "";
if (
  !/@(localhost|127\.0\.0\.1)[:/]/.test(url) &&
  !process.env.SEED_ALLOW_REMOTE
) {
  throw new Error("Refusing to seed a database that is not on localhost.");
}

const now = new Date();
function person(id: string, name: string, email: string, phone: string) {
  return {
    id,
    name,
    email,
    phone,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  };
}

async function main() {
  await db.execute(sql`
    truncate table order_rating, message, delivery_offer, ledger_entry, payment, order_event, delivery,
      order_item_option, order_item, "order", "option", option_group,
      menu_item, menu_category, invite, restaurant_staff, restaurant,
      address, courier_profile, coop_member, coop,
      session, account, verification, "user"
    restart identity cascade`);

  await db
    .insert(s.user)
    .values([
      person("seed-admin", "Ada Admin", "admin@opendash.test", "555-0100"),
      person("seed-courier", "Sam Okafor", "sam@opendash.test", "555-0101"),
      person("seed-courier-2", "Alex Tran", "alex@opendash.test", "555-0102"),
      person("seed-courier-3", "Priya Nair", "priya@opendash.test", "555-0107"),
      person("seed-staff", "Luna Reyes", "luna@opendash.test", "555-0103"),
      person("seed-customer", "Dana Rivera", "dana@opendash.test", "555-0104"),
      person("seed-customer-2", "Maya Chen", "maya@opendash.test", "555-0105"),
      person(
        "seed-customer-3",
        "Jordan Lee",
        "jordan@opendash.test",
        "555-0106",
      ),
    ]);

  const [coop] = await db
    .insert(s.coop)
    .values({
      name: "OpenDash Brooklyn",
      slug: "brooklyn",
      city: "Brooklyn",
      contactPhone: "555-0100",
      contactEmail: "admin@opendash.test",
    })
    .returning();
  if (!coop) throw new Error("coop not created");
  const coopId = coop.id;
  const fees = coop;

  await db.insert(s.coopMember).values([
    { userId: "seed-admin", coopId, role: "admin" },
    { userId: "seed-courier", coopId, role: "courier" },
    { userId: "seed-courier-2", coopId, role: "courier" },
    { userId: "seed-courier-3", coopId, role: "courier" },
  ]);
  await db.insert(s.courierProfile).values([
    { userId: "seed-courier", coopId, vehicle: "bike", state: "available" },
    { userId: "seed-courier-2", coopId, vehicle: "car", state: "available" },
    { userId: "seed-courier-3", coopId, vehicle: "scooter", state: "busy" },
  ]);
  await db.insert(s.address).values({
    userId: "seed-customer",
    label: "Home",
    line1: "412 Driggs Ave",
    line2: "Apt 3",
    city: "Brooklyn",
    state: "NY",
    postalCode: "11211",
    lat: 40.7195,
    lng: -73.954,
    notes: "Buzzer 3. Leave at the door.",
  });
  await db.insert(s.address).values({
    userId: "seed-customer",
    label: "Work",
    line1: "215 Knickerbocker Ave",
    city: "Brooklyn",
    state: "NY",
    postalCode: "11237",
    lat: 40.703,
    lng: -73.924,
  });
  // Sam and Alex are waiting near the restaurants.
  await db
    .update(s.courierProfile)
    .set({ lastLat: 40.7168, lastLng: -73.9575, lastSeenAt: now })
    .where(eq(s.courierProfile.userId, "seed-courier"));
  await db
    .update(s.courierProfile)
    .set({ lastLat: 40.7262, lastLng: -73.9512, lastSeenAt: now })
    .where(eq(s.courierProfile.userId, "seed-courier-2"));

  async function addRestaurant(input: {
    name: string;
    slug: string;
    cuisine: string;
    line1: string;
    lat: number;
    lng: number;
    postalCode: string;
    description?: string;
    isOpen?: boolean;
    /** No set hours, so it takes orders whenever its switch is on. */
    alwaysOpen?: boolean;
    prepMinutes?: number;
    menu: {
      category: string;
      items: {
        name: string;
        description?: string;
        priceCents: number;
        soldOutToday?: boolean;
        groups?: {
          name: string;
          min: number;
          max: number;
          options: [string, number][];
        }[];
      }[];
    }[];
  }) {
    const [addr] = await db
      .insert(s.address)
      .values({
        line1: input.line1,
        city: "Brooklyn",
        state: "NY",
        postalCode: input.postalCode,
        lat: input.lat,
        lng: input.lng,
      })
      .returning();
    if (!addr) throw new Error("address not created");
    const [r] = await db
      .insert(s.restaurant)
      .values({
        coopId,
        name: input.name,
        slug: input.slug,
        cuisine: input.cuisine,
        description: input.description,
        // Open every day, late on Friday and Saturday.
        hours: input.alwaysOpen
          ? null
          : [
              ["11:00", "22:00"],
              ["11:00", "22:00"],
              ["11:00", "22:00"],
              ["11:00", "22:00"],
              ["11:00", "22:00"],
              ["11:00", "23:59"],
              ["11:00", "23:59"],
            ],
        addressId: addr.id,
        phone: "555-0150",
        isOpen: input.isOpen ?? true,
        prepMinutes: input.prepMinutes ?? 25,
      })
      .returning();
    if (!r) throw new Error("restaurant not created");

    for (const [ci, c] of input.menu.entries()) {
      const [cat] = await db
        .insert(s.menuCategory)
        .values({ restaurantId: r.id, name: c.category, position: ci })
        .returning();
      if (!cat) continue;
      for (const [ii, item] of c.items.entries()) {
        const [mi] = await db
          .insert(s.menuItem)
          .values({
            restaurantId: r.id,
            categoryId: cat.id,
            name: item.name,
            description: item.description,
            priceCents: item.priceCents,
            soldOutUntil: item.soldOutToday
              ? new Date(Date.now() + 24 * 60 * 60 * 1000)
              : null,
            position: ii,
          })
          .returning();
        if (!mi) continue;
        for (const [gi, g] of (item.groups ?? []).entries()) {
          const [group] = await db
            .insert(s.optionGroup)
            .values({
              menuItemId: mi.id,
              name: g.name,
              minChoices: g.min,
              maxChoices: g.max,
              position: gi,
            })
            .returning();
          if (!group) continue;
          await db.insert(s.option).values(
            g.options.map(([name, extraCents], oi) => ({
              optionGroupId: group.id,
              name,
              extraCents,
              position: oi,
            })),
          );
        }
      }
    }
    return r;
  }

  const luna = await addRestaurant({
    name: "Luna's Kitchen",
    slug: "lunas-kitchen",
    cuisine: "Mexican",
    description: "Tacos and plates from a family kitchen on Bedford.",
    line1: "188 Bedford Ave",
    postalCode: "11211",
    lat: 40.7172,
    lng: -73.958,
    // So there is always somewhere to order from while developing.
    alwaysOpen: true,
    menu: [
      {
        category: "Tacos",
        items: [
          {
            name: "Carnitas taco",
            description: "Slow-cooked pork, onion, cilantro",
            priceCents: 450,
          },
          {
            name: "Mushroom taco",
            description: "Roasted mushrooms, salsa verde",
            priceCents: 425,
          },
          {
            name: "Fish taco",
            description: "Beer-battered cod, cabbage, crema",
            priceCents: 500,
            soldOutToday: true,
          },
        ],
      },
      {
        category: "Plates",
        items: [
          {
            name: "Taco plate",
            description: "Two tacos with rice and beans",
            priceCents: 1300,
            groups: [
              {
                name: "First taco",
                min: 1,
                max: 1,
                options: [
                  ["Carnitas", 0],
                  ["Mushroom", 0],
                  ["Fish", 100],
                ],
              },
              {
                name: "Second taco",
                min: 1,
                max: 1,
                options: [
                  ["Carnitas", 0],
                  ["Mushroom", 0],
                  ["Fish", 100],
                ],
              },
              {
                name: "Extras",
                min: 0,
                max: 2,
                options: [
                  ["Guacamole", 200],
                  ["Extra salsa", 50],
                ],
              },
            ],
          },
          {
            name: "Burrito",
            description: "Rice, beans, salsa, cheese",
            priceCents: 1100,
            groups: [
              {
                name: "Filling",
                min: 1,
                max: 1,
                options: [
                  ["Carnitas", 0],
                  ["Mushroom", 0],
                  ["Beans only", -100],
                ],
              },
            ],
          },
        ],
      },
      {
        category: "Sides",
        items: [
          {
            name: "Chips and salsa",
            description: "House salsa roja",
            priceCents: 350,
          },
          { name: "Rice and beans", priceCents: 400 },
        ],
      },
      {
        category: "Drinks",
        items: [
          { name: "Horchata", priceCents: 350 },
          {
            name: "Agua fresca",
            description: "Ask for today's flavor",
            priceCents: 350,
          },
        ],
      },
    ],
  });
  await db
    .insert(s.restaurantStaff)
    .values({ userId: "seed-staff", restaurantId: luna.id, role: "owner" });

  const greenBowl = await addRestaurant({
    name: "Green Bowl",
    slug: "green-bowl",
    cuisine: "Salads and grain bowls",
    description: "Grain bowls and salads, made to order.",
    line1: "95 Grand St",
    postalCode: "11249",
    lat: 40.7158,
    lng: -73.9642,
    prepMinutes: 20,
    menu: [
      {
        category: "Bowls",
        items: [
          {
            name: "Harvest bowl",
            description: "Farro, squash, kale, tahini",
            priceCents: 1250,
          },
          {
            name: "Miso tofu bowl",
            description: "Brown rice, tofu, greens",
            priceCents: 1200,
          },
        ],
      },
    ],
  });
  const noodleBar = await addRestaurant({
    name: "Noodle Bar 9",
    slug: "noodle-bar-9",
    cuisine: "Noodles and dumplings",
    description: "Hand-pulled noodles and dumplings.",
    line1: "620 Manhattan Ave",
    postalCode: "11222",
    lat: 40.724,
    lng: -73.9505,
    prepMinutes: 35,
    menu: [
      {
        category: "Noodles",
        items: [
          {
            name: "Dan dan noodles",
            description: "Sesame, chili oil, pork",
            priceCents: 1350,
          },
          {
            name: "Pork dumplings",
            description: "Eight, steamed or fried",
            priceCents: 950,
          },
        ],
      },
    ],
  });
  await addRestaurant({
    name: "Pizzeria Sole",
    slug: "pizzeria-sole",
    cuisine: "Pizza",
    description: "Wood-fired pizza by the pie.",
    line1: "301 Graham Ave",
    postalCode: "11211",
    lat: 40.7135,
    lng: -73.9442,
    isOpen: false,
    menu: [
      {
        category: "Pizza",
        items: [
          {
            name: "Margherita",
            description: "Tomato, mozzarella, basil",
            priceCents: 1600,
          },
        ],
      },
    ],
  });

  // ------------------------------------------------------- Sample orders
  // Written straight into the tables, following the same rules the app uses
  // when an order is placed, accepted, claimed and delivered.
  const customers = {
    dana: {
      id: "seed-customer",
      name: "Dana Rivera",
      phone: "555-0104",
      line1: "412 Driggs Ave",
      line2: "Apt 3",
      postalCode: "11211",
      lat: 40.7195,
      lng: -73.954,
      notes: "Buzzer 3. Leave at the door.",
    },
    maya: {
      id: "seed-customer-2",
      name: "Maya Chen",
      phone: "555-0105",
      line1: "77 Kent St",
      line2: null,
      postalCode: "11222",
      lat: 40.7305,
      lng: -73.9575,
      notes: "Blue house, side door.",
    },
    jordan: {
      id: "seed-customer-3",
      name: "Jordan Lee",
      phone: "555-0106",
      line1: "215 Knickerbocker Ave",
      line2: "Unit 12",
      postalCode: "11237",
      lat: 40.703,
      lng: -73.924,
      notes: null,
    },
  };
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60 * 1000);

  type Stage =
    | "placed"
    | "accepted"
    | "ready"
    | "claimed"
    | "picked_up"
    | "delivered";

  async function addOrder(input: {
    restaurant: typeof luna;
    customer: keyof typeof customers;
    items: [name: string, quantity: number][];
    tipCents: number;
    stage: Stage;
    /** Minutes since the order was placed. */
    placedAgo: number;
    courierId?: string;
    /** Something the customer reported, still waiting for an answer. */
    missing?: { item: string; note: string };
    rating?: Omit<typeof s.orderRating.$inferInsert, "orderId">;
  }) {
    const r = input.restaurant;
    const c = customers[input.customer];
    const placedAt = minutesAgo(input.placedAgo);
    // Each later step happens a few minutes after the one before it.
    const at = (step: number) =>
      new Date(Math.min(placedAt.getTime() + step * 8 * 60 * 1000, Date.now()));

    const lines = [];
    for (const [name, quantity] of input.items) {
      const item = await db.query.menuItem.findFirst({
        where: and(
          eq(s.menuItem.restaurantId, r.id),
          eq(s.menuItem.name, name),
        ),
      });
      if (!item) throw new Error(`No menu item called ${name}`);
      lines.push({ item, quantity });
    }
    const subtotalCents = lines.reduce(
      (sum, l) => sum + l.item.priceCents * l.quantity,
      0,
    );
    const pickup = await db.query.address.findFirst({
      where: eq(s.address.id, r.addressId),
    });
    if (!pickup) throw new Error("restaurant has no address");
    const trip = estimateTrip(straightLineMiles(pickup, c), fees);
    const deliveryFeeCents = deliveryPriceCents(trip, fees);
    const payCents = formulaPayCents(trip, fees);
    const held = computeTotals({
      subtotalCents,
      deliveryFeeCents,
      tipCents: input.tipCents,
      fees,
    });
    const delivered = input.stage === "delivered";
    // Once delivered the customer is charged the driver's pay for delivery,
    // not the full delivery price, and the card fee is worked out again.
    const base = subtotalCents + payCents + input.tipCents;
    const processingFeeCents = delivered
      ? processingFeeFor(base)
      : held.processingFeeCents;
    const totalCents = delivered ? base + processingFeeCents : held.totalCents;
    const cardFeeCents = cardCostCents(base + processingFeeFor(base));
    const serviceFeeCents = 0;

    const stages: Stage[] = [
      "placed",
      "accepted",
      "ready",
      "claimed",
      "picked_up",
      "delivered",
    ];
    const reached = (stage: Stage) =>
      stages.indexOf(input.stage) >= stages.indexOf(stage);
    const orderStatus = input.stage === "claimed" ? "ready" : input.stage;

    const [o] = await db
      .insert(s.order)
      .values({
        coopId,
        customerId: c.id,
        restaurantId: r.id,
        status: orderStatus,
        customerName: c.name,
        customerPhone: c.phone,
        dropoffLine1: c.line1,
        dropoffLine2: c.line2,
        dropoffCity: "Brooklyn",
        dropoffState: "NY",
        dropoffPostalCode: c.postalCode,
        dropoffLat: c.lat,
        dropoffLng: c.lng,
        dropoffNotes: c.notes,
        subtotalCents,
        deliveryFeeCents,
        serviceFeeCents,
        tipCents: input.tipCents,
        processingFeeCents,
        totalCents,
        holdCents: held.totalCents,
        deliveryPayCents: payCents,
        deliveryRefundCents: deliveryFeeCents - payCents,
        tripMiles: trip.miles,
        tripMinutes: trip.minutes,
        readyInMinutes: 25,
        settledAt: delivered ? at(4) : null,
        placedAt,
        estimatedReadyAt: reached("accepted")
          ? new Date(placedAt.getTime() + 25 * 60 * 1000)
          : null,
        createdAt: placedAt,
      })
      .returning();
    if (!o) throw new Error("order not created");

    const orderItems = await db
      .insert(s.orderItem)
      .values(
        lines.map((l) => ({
          orderId: o.id,
          menuItemId: l.item.id,
          name: l.item.name,
          unitPriceCents: l.item.priceCents,
          quantity: l.quantity,
        })),
      )
      .returning();
    if (input.missing) {
      const { item, note } = input.missing;
      const row = orderItems.find((i) => i.name === item);
      if (!row) throw new Error(`${item} was not ordered`);
      await db.insert(s.orderProblem).values({
        orderId: o.id,
        kind: "missing_items",
        items: [{ orderItemId: row.id, quantity: 1 }],
        note,
      });
    }
    if (input.rating) {
      await db.insert(s.orderRating).values({ orderId: o.id, ...input.rating });
    }
    await db.insert(s.payment).values({
      orderId: o.id,
      provider: "test",
      providerPaymentId: `test_seed_${o.number}`,
      amountCents: totalCents,
      authorizedCents: held.totalCents,
      processingFeeCents: cardFeeCents,
      status: delivered ? "succeeded" : "authorized",
      createdAt: placedAt,
    });

    const courierId = reached("claimed") ? (input.courierId ?? null) : null;
    await db.insert(s.ledgerEntry).values([
      {
        orderId: o.id,
        recipientType: "restaurant",
        recipientId: r.id,
        amountCents: subtotalCents,
        reason: "food",
      },
      {
        orderId: o.id,
        recipientType: "courier",
        recipientId: courierId,
        amountCents: payCents,
        reason: "delivery_fee",
      },
      {
        orderId: o.id,
        recipientType: "courier",
        recipientId: courierId,
        amountCents: input.tipCents,
        reason: "tip",
      },
      {
        orderId: o.id,
        recipientType: "coop",
        recipientId: coopId,
        amountCents: base + processingFeeFor(base) - base - cardFeeCents,
        reason: "service_fee",
      },
      {
        orderId: o.id,
        recipientType: "processor",
        recipientId: "test",
        amountCents: cardFeeCents,
        reason: "processing_fee",
      },
    ]);

    const events: (typeof s.orderEvent.$inferInsert)[] = [
      {
        orderId: o.id,
        subject: "order",
        fromStatus: "pending_payment",
        toStatus: "placed",
        actorId: c.id,
        createdAt: placedAt,
      },
    ];
    const orderStep = (from: string, to: string, step: number, actor: string) =>
      events.push({
        orderId: o.id,
        subject: "order",
        fromStatus: from,
        toStatus: to,
        actorId: actor,
        createdAt: at(step),
      });
    if (reached("accepted")) orderStep("placed", "accepted", 1, "seed-staff");
    if (reached("ready")) orderStep("accepted", "ready", 2, "seed-staff");

    if (reached("accepted")) {
      const deliveryStatus = !reached("claimed")
        ? "open"
        : (input.stage as "claimed" | "picked_up" | "delivered");
      const [d] = await db
        .insert(s.delivery)
        .values({
          coopId,
          orderId: o.id,
          courierId,
          status: deliveryStatus,
          pickupName: r.name,
          pickupPhone: r.phone,
          pickupLine1: pickup.line1,
          pickupCity: pickup.city,
          pickupLat: pickup.lat,
          pickupLng: pickup.lng,
          dropoffName: c.name,
          dropoffPhone: c.phone,
          dropoffLine1: c.line1,
          dropoffLine2: c.line2,
          dropoffCity: "Brooklyn",
          dropoffLat: c.lat,
          dropoffLng: c.lng,
          dropoffNotes: c.notes,
          courierPayCents: payCents + input.tipCents,
          basePayCents: payCents,
          tipCents: input.tipCents,
          tripMiles: trip.miles,
          tripMinutes: trip.minutes,
          matchFrom: at(1),
          openToAllAt: at(1),
          arrivedAt: reached("picked_up") ? at(3) : null,
          claimedAt: reached("claimed") ? at(2) : null,
          pickedUpAt: reached("picked_up") ? at(3) : null,
          deliveredAt: reached("delivered") ? at(4) : null,
          createdAt: at(1),
        })
        .returning();
      if (!d) throw new Error("delivery not created");
      const deliveryStep = (from: string | null, to: string, step: number) =>
        events.push({
          orderId: o.id,
          deliveryId: d.id,
          subject: "delivery",
          fromStatus: from,
          toStatus: to,
          actorId: to === "open" ? "seed-staff" : courierId,
          createdAt: at(step),
        });
      deliveryStep(null, "open", 1);
      if (reached("claimed")) deliveryStep("open", "claimed", 2);
      if (reached("picked_up")) {
        deliveryStep("claimed", "picked_up", 3);
        orderStep("ready", "picked_up", 3, courierId ?? "seed-staff");
      }
      if (reached("delivered")) {
        deliveryStep("picked_up", "delivered", 4);
        orderStep("picked_up", "delivered", 4, courierId ?? "seed-staff");
      }
    }
  }

  const sam = "seed-courier";
  const alex = "seed-courier-2";
  const priya = "seed-courier-3";
  const day = 24 * 60;
  // Sam's past week, oldest first.
  await addOrder({
    restaurant: luna,
    customer: "maya",
    items: [
      ["Carnitas taco", 3],
      ["Horchata", 1],
    ],
    tipCents: 400,
    stage: "delivered",
    placedAgo: 5 * day + 90,
    courierId: sam,
    rating: {
      food: "up",
      foodNote: "Best carnitas in the neighborhood.",
      delivery: "up",
    },
  });
  await addOrder({
    restaurant: noodleBar,
    customer: "jordan",
    items: [["Dan dan noodles", 2]],
    tipCents: 500,
    stage: "delivered",
    placedAgo: 4 * day + 30,
    courierId: sam,
  });
  await addOrder({
    restaurant: greenBowl,
    customer: "dana",
    items: [
      ["Harvest bowl", 1],
      ["Miso tofu bowl", 1],
    ],
    tipCents: 350,
    stage: "delivered",
    placedAgo: 2 * day + 200,
    courierId: sam,
  });
  await addOrder({
    restaurant: luna,
    customer: "jordan",
    items: [
      ["Mushroom taco", 4],
      ["Chips and salsa", 1],
    ],
    tipCents: 600,
    stage: "delivered",
    placedAgo: day + 60,
    courierId: sam,
    rating: {
      food: "down",
      foodNote: "The chips were stale.",
      delivery: "up",
    },
  });
  await addOrder({
    restaurant: noodleBar,
    customer: "maya",
    items: [["Pork dumplings", 2]],
    tipCents: 300,
    stage: "delivered",
    placedAgo: day + 20,
    courierId: alex,
    rating: { food: "up", delivery: "down", deliveryNote: "Arrived cold." },
  });
  // Earlier today.
  await addOrder({
    restaurant: greenBowl,
    customer: "maya",
    items: [["Miso tofu bowl", 2]],
    tipCents: 450,
    stage: "delivered",
    placedAgo: 170,
    courierId: sam,
    missing: {
      item: "Miso tofu bowl",
      note: "Only one bowl was in the bag.",
    },
  });
  await addOrder({
    restaurant: luna,
    customer: "dana",
    items: [
      ["Carnitas taco", 2],
      ["Rice and beans", 1],
      ["Agua fresca", 2],
    ],
    tipCents: 500,
    stage: "delivered",
    placedAgo: 95,
    courierId: sam,
  });
  // Happening now.
  await addOrder({
    restaurant: noodleBar,
    customer: "jordan",
    items: [
      ["Dan dan noodles", 1],
      ["Pork dumplings", 1],
    ],
    tipCents: 400,
    stage: "picked_up",
    placedAgo: 34,
    courierId: priya,
  });
  await addOrder({
    restaurant: luna,
    customer: "maya",
    items: [
      ["Mushroom taco", 2],
      ["Chips and salsa", 1],
    ],
    tipCents: 300,
    stage: "ready",
    placedAgo: 22,
  });
  await addOrder({
    restaurant: greenBowl,
    customer: "jordan",
    items: [["Harvest bowl", 2]],
    tipCents: 500,
    stage: "accepted",
    placedAgo: 12,
  });
  await addOrder({
    restaurant: noodleBar,
    customer: "dana",
    items: [
      ["Dan dan noodles", 2],
      ["Pork dumplings", 1],
    ],
    tipCents: 650,
    stage: "accepted",
    placedAgo: 8,
  });
  await addOrder({
    restaurant: luna,
    customer: "dana",
    items: [
      ["Carnitas taco", 3],
      ["Horchata", 2],
    ],
    tipCents: 400,
    stage: "placed",
    placedAgo: 2,
  });

  console.log("Seeded. Sign in with any of these emails:");
  console.log("  admin@opendash.test  (operator)");
  console.log("  luna@opendash.test   (restaurant staff, Luna's Kitchen)");
  console.log("  sam@opendash.test    (courier)");
  console.log("  alex@opendash.test   (courier)");
  console.log("  priya@opendash.test  (courier, mid-delivery)");
  console.log("  dana@opendash.test   (customer)");
  console.log("  maya@opendash.test   (customer)");
  console.log("  jordan@opendash.test (customer)");
  process.exit(0);
}

void main();
