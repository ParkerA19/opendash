/**
 * Runs one order through the whole system against the seeded development
 * database: customer orders, restaurant accepts, courier delivers, and the
 * ledger adds up. Run with `pnpm -F @opendash/api test` after `pnpm db:seed`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { db } from "@opendash/db/client";
import { user } from "@opendash/db/schema";

import { createCaller } from "./root";

function as(userId: string, email: string) {
  return createCaller({
    db,
    session: {
      user: { id: userId, email, name: userId },
      session: { id: "test", userId },
    } as never,
  });
}

const customer = as("seed-customer", "dana@opendash.test");
const staff = as("seed-staff", "luna@opendash.test");
const sam = as("seed-courier", "sam@opendash.test");
const alex = as("seed-courier-2", "alex@opendash.test");
const admin = as("seed-admin", "admin@opendash.test");
const nobody = createCaller({ db, session: null });

const dropoff = {
  line1: "412 Alder St",
  line2: "Apt 3",
  city: "Oakland",
  state: "CA",
  postalCode: "94607",
  notes: "Gate code 4410.",
};

async function placeOrder() {
  const menu = await nobody.restaurant.bySlug({ slug: "lunas-kitchen" });
  const items = menu.categories.flatMap((c) => c.items);
  const taco = items.find((i) => i.name === "Carnitas taco");
  const plate = items.find((i) => i.name === "Taco plate");
  assert.ok(taco && plate);
  const pick = (group: string, name: string) => {
    const option = plate.optionGroups
      .find((g) => g.name === group)
      ?.options.find((o) => o.name === name);
    assert.ok(option);
    return option.id;
  };
  const placed = await customer.order.place({
    restaurantId: menu.id,
    lines: [
      { menuItemId: taco.id, quantity: 2, optionIds: [] },
      {
        menuItemId: plate.id,
        quantity: 1,
        optionIds: [
          pick("First taco", "Mushroom"),
          pick("Second taco", "Fish"),
        ],
      },
    ],
    dropoff,
    tipCents: 300,
    name: "Dana Rivera",
    phone: "555-0104",
  });
  return { placed, menu, taco, plate };
}

void test("an order goes from checkout to delivered and the money adds up", async () => {
  await sam.courier.setOnline({ online: true });
  await alex.courier.setOnline({ online: true });

  const { placed } = await placeOrder();
  let o = await customer.order.byId({ id: placed.id });
  // 2 x $4.50 + ($13.00 + $1.00 fish) = $23.00
  assert.equal(o.totals.subtotalCents, 2300);
  assert.equal(o.totals.serviceFeeCents, 230);
  assert.equal(o.totals.deliveryFeeCents, 400);
  assert.equal(o.totals.totalCents, 2300 + 230 + 400 + 300);
  assert.equal(o.status, "placed");
  assert.ok(o.ledger);
  assert.equal(
    o.ledger.restaurantCents +
      o.ledger.courierCents +
      o.ledger.coopCents +
      o.ledger.processorCents,
    o.totals.totalCents,
    "ledger adds up to the charge",
  );
  assert.equal(o.ledger.courierCents, 700);

  // Nobody else can read it.
  await assert.rejects(alex.order.byId({ id: placed.id }));
  await assert.rejects(nobody.order.byId({ id: placed.id }));

  // No delivery exists until the restaurant accepts.
  const before = new Set((await sam.courier.home()).open.map((d) => d.id));
  await assert.rejects(
    sam.kitchen.accept({ orderId: placed.id, readyInMinutes: 20 }),
  );
  await staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 20 });
  const board = await staff.kitchen.board({ restaurantId: o.restaurant.id });
  assert.ok(
    board.orders.some((b) => b.id === placed.id && b.status === "accepted"),
  );

  // Both couriers see it; only the first claim wins.
  const open = (await sam.courier.home()).open.filter((d) => !before.has(d.id));
  assert.equal(open.length, 1);
  const first = open[0];
  assert.ok(first);
  assert.equal(first.payCents, 700);
  assert.equal(first.dropoffStreet, "Alder St");
  const deliveryId = first.id;
  await sam.courier.claim({ deliveryId });
  await assert.rejects(alex.courier.claim({ deliveryId }), /already claimed/);

  // Sam hands it back, Alex takes it, and the admin moves it back to Sam.
  await sam.courier.release({ deliveryId });
  await alex.courier.claim({ deliveryId });
  await assert.rejects(sam.courier.markPickedUp({ deliveryId }));
  await admin.admin.assignCourier({
    deliveryId,
    courierUserId: "seed-courier",
  });
  assert.equal(await alex.courier.active(), null);

  await staff.kitchen.markReady({ orderId: placed.id });
  await assert.rejects(sam.courier.markDelivered({ deliveryId }));
  await sam.courier.markPickedUp({ deliveryId });
  const active = await sam.courier.active();
  assert.equal(active?.dropoff.phone, "555-0104");
  await sam.courier.markDelivered({ deliveryId });

  o = await customer.order.byId({ id: placed.id });
  assert.equal(o.status, "delivered");
  assert.equal(o.delivery?.status, "delivered");
  assert.equal(o.delivery.courierFirstName, "Sam");
  const home = await sam.courier.home();
  assert.equal(home.state, "available");
  assert.ok(home.today.earnedCents >= 700);
  // A finished order cannot be changed.
  await assert.rejects(
    admin.admin.cancelOrder({ orderId: placed.id, reason: "test" }),
  );
});

void test("a rejected order is refunded and leaves nothing in the ledger", async () => {
  const { placed } = await placeOrder();
  await staff.kitchen.reject({
    orderId: placed.id,
    reason: "Out of tortillas",
  });
  const o = await customer.order.byId({ id: placed.id });
  assert.equal(o.status, "rejected");
  assert.equal(o.refunded, true);
  assert.equal(o.ledger, null);
  assert.ok(o.events.some((e) => e.note === "Out of tortillas"));
});

void test("the server refuses bad carts and closed restaurants", async () => {
  const { menu, plate } = await placeOrder();
  // A plate without its required choices.
  await assert.rejects(
    customer.order.place({
      restaurantId: menu.id,
      lines: [{ menuItemId: plate.id, quantity: 1, optionIds: [] }],
      dropoff,
      tipCents: 0,
      name: "Dana",
      phone: "555-0104",
    }),
    /Choose 1/,
  );
  const sold = menu.categories
    .flatMap((c) => c.items)
    .find((i) => !i.isAvailable);
  assert.ok(sold);
  await assert.rejects(
    customer.order.place({
      restaurantId: menu.id,
      lines: [{ menuItemId: sold.id, quantity: 1, optionIds: [] }],
      dropoff,
      tipCents: 0,
      name: "Dana",
      phone: "555-0104",
    }),
    /sold out/,
  );
  const closed = await nobody.restaurant.bySlug({ slug: "pizzeria-sole" });
  const pizza = closed.categories[0]?.items[0];
  assert.ok(pizza);
  await assert.rejects(
    customer.order.place({
      restaurantId: closed.id,
      lines: [{ menuItemId: pizza.id, quantity: 1, optionIds: [] }],
      dropoff,
      tipCents: 0,
      name: "Dana",
      phone: "555-0104",
    }),
    /not taking orders/,
  );
  // Only admins and staff reach their own screens.
  await assert.rejects(customer.admin.overview());
  await assert.rejects(customer.kitchen.board({ restaurantId: menu.id }));
  await assert.rejects(customer.courier.home());
});

void test("an invited courier gets access the first time they sign in", async () => {
  const email = `new-${Date.now()}@opendash.test`;
  await admin.admin.inviteCourier({ email, vehicle: "scooter" });
  const id = `test-${Date.now()}`;
  await db.insert(user).values({
    id,
    name: "New Courier",
    email,
    emailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const me = await as(id, email).me.get();
  assert.equal(me?.roles.courier?.vehicle, "scooter");
});

test.after(() => {
  setTimeout(() => process.exit(0), 50);
});
