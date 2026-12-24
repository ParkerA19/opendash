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
  line1: "412 Driggs Ave",
  line2: "Apt 3",
  city: "Brooklyn",
  state: "NY",
  postalCode: "11211",
  notes: "Buzzer 3.",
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

  const { placed, menu } = await placeOrder();
  const quote = await customer.order.quote({
    restaurantId: menu.id,
    dropoff,
  });
  let o = await customer.order.byId({ id: placed.id });
  // 2 x $4.50 + ($13.00 + $1.00 fish) = $23.00
  assert.equal(o.totals.subtotalCents, 2300);
  assert.equal(o.totals.serviceFeeCents, 0);
  // The delivery price is the one quoted, and covers more than the trip pay.
  assert.equal(o.totals.deliveryFeeCents, quote.deliveryFeeCents);
  assert.equal(quote.trip.assumed, false);
  assert.ok(quote.deliveryFeeCents > quote.driverPayCents);
  const base = 2300 + quote.deliveryFeeCents + 300;
  assert.equal(o.totals.totalCents, base + o.totals.processingFeeCents);
  assert.equal(o.totals.holdCents, o.totals.totalCents);
  // The fee covers what the card processor takes, to the cent.
  const cardCost = Math.round(o.totals.totalCents * 0.029) + 30;
  assert.ok(o.totals.processingFeeCents >= cardCost);
  assert.ok(o.totals.processingFeeCents - cardCost <= 1);
  assert.equal(o.status, "placed");
  assert.equal(o.canCancel, true);
  assert.ok(o.ledger);

  // Nobody else can read it.
  await assert.rejects(alex.order.byId({ id: placed.id }));
  await assert.rejects(nobody.order.byId({ id: placed.id }));

  // No delivery exists until the restaurant accepts.
  await assert.rejects(
    sam.kitchen.accept({ orderId: placed.id, readyInMinutes: 5 }),
  );
  await staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 5 });
  const board = await staff.kitchen.board({ restaurantId: o.restaurant.id });
  assert.ok(
    board.orders.some((b) => b.id === placed.id && b.status === "accepted"),
  );
  o = await customer.order.byId({ id: placed.id });
  assert.equal(o.waitingForDriver, true);
  assert.equal(o.canCancel, false);
  const deliveryId = o.delivery?.id;
  assert.ok(deliveryId);

  // It is not on the open list yet: drivers are offered it one at a time.
  // Sam declines other offers until this one reaches him.
  let home = await sam.courier.home();
  assert.ok(!home.open.some((d) => d.id === deliveryId));
  await assert.rejects(sam.courier.claim({ deliveryId }), /offered/);
  for (let i = 0; i < 8 && home.offer?.id !== deliveryId; i++) {
    if (home.offer) {
      await sam.courier.respondToOffer({
        offerId: home.offer.offerId,
        accept: false,
      });
    }
    home = await sam.courier.home();
  }
  const offer = home.offer;
  assert.ok(offer);
  assert.equal(offer.id, deliveryId);
  // The offer shows pay, tip, both full addresses, distance and time.
  assert.equal(offer.basePayCents, quote.driverPayCents);
  assert.equal(offer.tipCents, 300);
  assert.equal(offer.dropoffLine1, "412 Driggs Ave");
  assert.equal(offer.miles, quote.trip.miles);
  await sam.courier.respondToOffer({ offerId: offer.offerId, accept: true });
  await assert.rejects(alex.courier.claim({ deliveryId }), /already took/);

  // Sam hands it back, so everyone can see it. Alex takes it, and the
  // operator moves it back to Sam.
  await sam.courier.release({ deliveryId });
  const alexHome = await alex.courier.home();
  if (alexHome.offer) {
    await alex.courier.respondToOffer({
      offerId: alexHome.offer.offerId,
      accept: false,
    });
  }
  await alex.courier.claim({ deliveryId });
  await assert.rejects(
    sam.courier.markPickedUp({ deliveryId, orderNumber: placed.number }),
  );
  await admin.admin.assignCourier({
    deliveryId,
    courierUserId: "seed-courier",
  });
  assert.equal(await alex.courier.active(), null);

  // Customer and driver can text each other while it is on its way.
  await customer.chat.send({ orderId: placed.id, body: "Buzzer is broken" });
  assert.equal((await sam.courier.active())?.unread, 1);
  const thread = await sam.chat.thread({ orderId: placed.id });
  assert.deepEqual(
    thread.messages.map((m) => [m.body, m.mine]),
    [["Buzzer is broken", false]],
  );
  await sam.chat.send({ orderId: placed.id, body: "I'll call when I'm there" });
  assert.equal((await customer.order.byId({ id: placed.id })).chat.unread, 1);
  await assert.rejects(alex.chat.thread({ orderId: placed.id }));

  await staff.kitchen.markReady({ orderId: placed.id });
  await assert.rejects(sam.courier.markDelivered({ deliveryId }));
  await sam.courier.markArrived({ deliveryId });
  // The number on the bag has to match.
  await assert.rejects(
    sam.courier.markPickedUp({ deliveryId, orderNumber: 1 }),
    /doesn't match/,
  );
  await sam.courier.markPickedUp({ deliveryId, orderNumber: placed.number });
  const active = await sam.courier.active();
  assert.equal(active?.dropoff.phone, "555-0104");
  await sam.courier.markDelivered({ deliveryId });

  o = await customer.order.byId({ id: placed.id });
  assert.equal(o.status, "delivered");
  assert.equal(o.delivery?.status, "delivered");
  assert.equal(o.delivery.courierFirstName, "Sam");
  // The final charge: delivery costs what the driver was paid, the rest of
  // the delivery price is never charged, and the total only went down.
  assert.equal(o.totals.settled, true);
  assert.equal(o.totals.deliveryPayCents, quote.driverPayCents);
  assert.equal(
    o.totals.deliveryRefundCents,
    quote.deliveryFeeCents - quote.driverPayCents,
  );
  assert.ok(o.totals.totalCents < o.totals.holdCents);
  assert.ok(o.ledger);
  assert.equal(
    o.ledger.restaurantCents +
      o.ledger.courierCents +
      o.ledger.coopCents +
      o.ledger.processorCents,
    o.totals.totalCents,
    "ledger adds up to the charge",
  );
  assert.equal(o.ledger.restaurantCents, 2300);
  assert.equal(o.ledger.courierCents, quote.driverPayCents + 300);
  assert.ok(o.ledger.coopCents >= 0 && o.ledger.coopCents <= 1);
  assert.equal(o.chat.open, false);
  await assert.rejects(
    customer.chat.send({ orderId: placed.id, body: "Thanks" }),
  );

  home = await sam.courier.home();
  assert.equal(home.state, "available");
  assert.ok(home.today.earnedCents >= quote.driverPayCents + 300);
  const earnings = await sam.courier.earnings();
  assert.ok(earnings.week.payCents >= earnings.today.payCents);
  const money = await admin.admin.money();
  assert.ok(money.couriers.some((c) => c.name === "Sam Okafor"));
  // A finished order cannot be changed.
  await assert.rejects(
    admin.admin.cancelOrder({ orderId: placed.id, reason: "test" }),
  );
});

void test("a customer can cancel before the kitchen accepts", async () => {
  const { placed } = await placeOrder();
  await customer.order.cancel({ id: placed.id });
  const o = await customer.order.byId({ id: placed.id });
  assert.equal(o.status, "cancelled");
  assert.equal(o.refunded, true);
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
