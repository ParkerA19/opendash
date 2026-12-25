/**
 * Runs one order through the whole system against the seeded development
 * database: customer orders, restaurant accepts, courier delivers, and the
 * ledger adds up. Run with `pnpm -F @opendash/api test` after `pnpm db:seed`.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";

import { and, eq, inArray } from "@opendash/db";
import { db } from "@opendash/db/client";
import {
  address,
  coop,
  courierProfile,
  delivery,
  deliveryOffer,
  ledgerEntry,
  menuItem,
  message,
  order,
  restaurant,
  user,
} from "@opendash/db/schema";
import {
  cardCostCents,
  errorText,
  newCheckoutKey,
  NO_ANSWER_REASON,
  parseTip,
  processingFeeFor,
} from "@opendash/validators";

import { arrivalWindow } from "./lib/arrival";
import { plausible, zipCenter } from "./lib/geocode";
import { settle } from "./lib/money";
import { runTick } from "./lib/tick";
import { nextOpening, openNow, startOfDay } from "./lib/time";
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

/** Sent with orders where the total is not what is being tested. */
const anyTotal = () => ({
  expectedTotalCents: 1_000_000,
  idempotencyKey: newCheckoutKey(),
});

/** A new person with their own account, for tests that change roles. */
async function newPerson(name: string) {
  const id = `test-${crypto.randomUUID()}`;
  const email = `${id}@opendash.test`;
  await db.insert(user).values({
    id,
    name,
    email,
    emailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return { id, email, api: as(id, email) };
}

/** A clear field: no driver is online or holding an offer. */
async function everyoneOffline() {
  await db.update(courierProfile).set({ state: "offline" });
  await db
    .update(deliveryOffer)
    .set({ status: "expired" })
    .where(eq(deliveryOffer.status, "pending"));
}

test.before(async () => {
  // The tests run at any time of day.
  await db
    .update(restaurant)
    .set({ hours: null, isOpen: true })
    .where(eq(restaurant.slug, "lunas-kitchen"));
});

async function placeOrder(from = customer) {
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
  const placed = await from.order.place({
    ...anyTotal(),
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
  assert.equal(o.totals.processingFeeCents, cardCost);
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
  const waiting = await sam.courier.active();
  assert.equal(waiting?.unread, 1);
  assert.equal(waiting.unreadIds.length, 1);
  const thread = await sam.chat.thread({ orderId: placed.id });
  assert.deepEqual(
    thread.messages.map((m) => [m.body, m.mine]),
    [["Buzzer is broken", false]],
  );
  await sam.chat.send({ orderId: placed.id, body: "I'll call when I'm there" });
  assert.equal((await customer.order.byId({ id: placed.id })).chat.unread, 1);
  // The order list carries what the phone alerts on, without opening the order.
  const inList = async () =>
    (await customer.order.mine()).find((o) => o.id === placed.id);
  const listed = await inList();
  assert.equal(listed?.courierFirstName, "Sam");
  assert.equal(listed.arrived, false);
  assert.equal(listed.unreadIds.length, 1);
  await customer.chat.thread({ orderId: placed.id });
  assert.deepEqual((await inList())?.unreadIds, []);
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
  assert.equal(o.ledger.coopCents, 0, "OpenDash keeps nothing");
  assert.equal(o.ledger.processorCents, o.totals.processingFeeCents);
  const written = await ledgerOf(placed.id);
  assert.equal(written.of("coop", "service_fee"), 0);
  assert.equal(o.chat.open, false);
  await assert.rejects(
    customer.chat.send({ orderId: placed.id, body: "Thanks" }),
  );

  // With the delivery done, the driver no longer sees how to reach them.
  const past = await sam.order.byId({ id: placed.id });
  assert.equal(past.customerPhone, null);
  assert.equal(past.dropoff.line2, null);
  assert.equal(past.dropoff.notes, null);
  assert.equal(o.customerPhone, "555-0104");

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
      ...anyTotal(),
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
      ...anyTotal(),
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
      ...anyTotal(),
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

void test("opening hours follow the New York clock, past midnight too", () => {
  // Friday 17:00 to 02:00, closed every other day. December is UTC-5.
  const late = [null, null, null, null, null, ["17:00", "02:00"], null] as (
    | [string, string]
    | null
  )[];
  const at = (iso: string) => new Date(iso);
  assert.equal(openNow(late, at("2026-12-25T21:59:00Z")), false); // Fri 16:59
  assert.equal(openNow(late, at("2026-12-25T22:00:00Z")), true); // Fri 17:00
  assert.equal(openNow(late, at("2026-12-26T05:30:00Z")), true); // Sat 00:30
  assert.equal(openNow(late, at("2026-12-26T07:00:00Z")), false); // Sat 02:00
  // Thursday is closed, so 00:30 on Friday is not left over from it.
  assert.equal(openNow(late, at("2026-12-25T05:30:00Z")), false); // Fri 00:30
  assert.equal(openNow(null, at("2026-12-25T05:30:00Z")), null);

  assert.equal(nextOpening(late, at("2026-12-25T12:00:00Z")), "at 5:00 pm");
  assert.equal(
    nextOpening(late, at("2026-12-24T12:00:00Z")),
    "tomorrow at 5:00 pm",
  );
  assert.equal(
    nextOpening(late, at("2026-12-26T12:00:00Z")),
    "on Friday at 5:00 pm",
  );
  assert.equal(nextOpening(Array(7).fill(null) as null[]), null);
});

void test("a day starts at midnight in New York", () => {
  const start = (iso: string, ago = 0) =>
    startOfDay(ago, new Date(iso)).toISOString();
  // Late evening in New York is already tomorrow in UTC.
  assert.equal(start("2026-12-25T03:00:00Z"), "2026-12-24T05:00:00.000Z");
  // The clocks went forward on Sunday March 8, 2026.
  assert.equal(start("2026-03-09T12:00:00Z"), "2026-03-09T04:00:00.000Z");
  assert.equal(start("2026-03-09T12:00:00Z", 1), "2026-03-08T05:00:00.000Z");
});

void test("a closed restaurant refuses the order and says when it opens", async () => {
  const { menu, taco } = await placeOrder();
  // Open for one minute, twelve hours from now, every day.
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(Date.now() + 12 * 60 * 60 * 1000));
  const [h = "00", m = "00"] = time.split(":");
  const end = `${h}:${String(Math.min(59, Number(m) + 1)).padStart(2, "0")}`;
  const start = `${h}:${String(Math.min(58, Number(m))).padStart(2, "0")}`;
  const hours = Array.from({ length: 7 }, (): [string, string] => [start, end]);
  await db.update(restaurant).set({ hours }).where(eq(restaurant.id, menu.id));
  try {
    await assert.rejects(
      customer.order.place({
        ...anyTotal(),
        restaurantId: menu.id,
        lines: [{ menuItemId: taco.id, quantity: 1, optionIds: [] }],
        dropoff,
        tipCents: 0,
        name: "Dana",
        phone: "555-0104",
      }),
      /Luna's Kitchen is closed right now\. It opens (tomorrow )?at \d+:\d\d [ap]m\./,
    );
    const quote = await customer.order.quote({ restaurantId: menu.id });
    assert.match(quote.closedMessage ?? "", /closed right now/);
    // The kitchen's switch is still on, but it is told customers see Closed.
    const board = await staff.kitchen.board({ restaurantId: menu.id });
    assert.equal(board.restaurant.isOpen, true);
    assert.equal(board.restaurant.outsideHours, true);
    assert.ok(board.restaurant.opensNext);
  } finally {
    await db
      .update(restaurant)
      .set({ hours: null })
      .where(eq(restaurant.id, menu.id));
  }
});

void test("an order that costs more than was shown is refused", async () => {
  const { placed, menu, taco } = await placeOrder();
  const one = await customer.order.byId({ id: placed.id });
  assert.ok(one.totals.totalCents > 0);
  const send = (expectedTotalCents: number) =>
    customer.order.place({
      restaurantId: menu.id,
      lines: [{ menuItemId: taco.id, quantity: 1, optionIds: [] }],
      dropoff,
      tipCents: 0,
      name: "Dana Rivera",
      phone: "555-0104",
      expectedTotalCents,
      idempotencyKey: newCheckoutKey(),
    });
  const first = await send(1_000_000);
  const { totals } = await customer.order.byId({ id: first.id });
  // Exactly what was shown is fine, and so is less.
  await send(totals.totalCents);
  await db
    .update(menuItem)
    .set({ priceCents: taco.priceCents + 100 })
    .where(eq(menuItem.id, taco.id));
  try {
    await assert.rejects(send(totals.totalCents), {
      code: "CONFLICT",
      message: "The price changed. Here is the new total.",
    });
  } finally {
    await db
      .update(menuItem)
      .set({ priceCents: taco.priceCents })
      .where(eq(menuItem.id, taco.id));
  }
});

void test("sending the same checkout again returns the same order", async () => {
  const { menu, taco } = await placeOrder();
  const input = {
    ...anyTotal(),
    restaurantId: menu.id,
    lines: [{ menuItemId: taco.id, quantity: 1, optionIds: [] }],
    dropoff,
    tipCents: 0,
    name: "Dana Rivera",
    phone: "555-0104",
  };
  const [a, b] = await Promise.all([
    customer.order.place(input),
    customer.order.place(input),
  ]);
  const again = await customer.order.place(input);
  assert.equal(a.id, b.id);
  assert.equal(a.id, again.id);
  // Someone else's order is never handed over, even with the same key.
  const other = await as("seed-customer-2", "maya@opendash.test").order.place({
    ...input,
    name: "Maya Chen",
    phone: "555-0105",
  });
  assert.notEqual(other.id, a.id);
});

void test("a cancel and an accept at the same moment cannot both win", async () => {
  for (let i = 0; i < 5; i++) {
    const { placed } = await placeOrder();
    const [cancelled, accepted] = await Promise.allSettled([
      customer.order.cancel({ id: placed.id }),
      staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 30 }),
    ]);
    assert.notEqual(cancelled.status, accepted.status);
    const o = await customer.order.byId({ id: placed.id });
    const won = cancelled.status === "fulfilled";
    assert.equal(o.status, won ? "cancelled" : "accepted");
    assert.equal(o.refunded, won);
    assert.equal(o.delivery === null, won);
    if (!won) {
      await assert.rejects(
        customer.order.cancel({ id: placed.id }),
        /already started/,
      );
    }
  }
});

void test("a driver whose phone went quiet is not offered deliveries", async () => {
  await everyoneOffline();
  const { placed } = await placeOrder();
  await sam.courier.setOnline({ online: true });
  await db
    .update(courierProfile)
    .set({ lastSeenAt: new Date(Date.now() - 3 * 60 * 1000) })
    .where(eq(courierProfile.userId, "seed-courier"));
  const pending = () =>
    db.$count(
      deliveryOffer,
      and(
        eq(deliveryOffer.courierId, "seed-courier"),
        eq(deliveryOffer.status, "pending"),
      ),
    );
  await staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 5 });
  await runTick(db);
  assert.equal(await pending(), 0);
  assert.equal((await admin.admin.overview()).counts.couriersOnline, 0);

  // Opening the app is enough to count again. No location is needed.
  await sam.courier.home();
  assert.equal(await pending(), 1);
  assert.equal((await admin.admin.overview()).counts.couriersOnline, 1);
});

void test("many rounds at once offer a driver one delivery at a time", async () => {
  await everyoneOffline();
  for (let i = 0; i < 3; i++) {
    const { placed } = await placeOrder();
    await staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 5 });
  }
  await sam.courier.setOnline({ online: true });
  await Promise.all(Array.from({ length: 6 }, () => runTick(db)));
  const offers = await db.query.deliveryOffer.findMany({
    where: eq(deliveryOffer.status, "pending"),
  });
  assert.equal(offers.length, 1);
});

void test("a driver cannot take two deliveries at once", async () => {
  await everyoneOffline();
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const { placed } = await placeOrder();
    await staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 5 });
    const [job] = await db
      .update(delivery)
      .set({ openToAllAt: new Date(Date.now() - 1000) })
      .where(eq(delivery.orderId, placed.id))
      .returning();
    assert.ok(job);
    ids.push(job.id);
  }
  await sam.courier.setOnline({ online: true });
  const results = await Promise.allSettled(
    ids.map((deliveryId) => sam.courier.claim({ deliveryId })),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const lost = results.find((r) => r.status === "rejected");
  assert.match(String(lost?.reason), /Finish your current delivery first/);

  // The next driver does not see what was said to the one before them, and
  // the kitchen is not told that they already arrived.
  const active = await sam.courier.active();
  assert.ok(active?.orderId);
  const orderId = active.orderId;
  await customer.chat.send({ orderId, body: "Hi Sam" });
  await sam.chat.send({ orderId, body: "On my way" });
  await sam.courier.markArrived({ deliveryId: active.id });
  await admin.admin.assignCourier({
    deliveryId: active.id,
    courierUserId: "seed-courier-2",
  });
  const theirs = await alex.courier.active();
  assert.equal(theirs?.arrivedAt, null);
  assert.equal(theirs.unread, 0);
  assert.deepEqual((await alex.chat.thread({ orderId })).messages, []);
  assert.equal((await customer.chat.thread({ orderId })).messages.length, 2);
  await assert.rejects(sam.order.byId({ id: orderId }));
  await alex.courier.release({ deliveryId: active.id });
});

void test("an order the restaurant never answers is cancelled and refunded", async () => {
  const { placed } = await placeOrder();
  const placedAgo = (minutes: number) =>
    db
      .update(order)
      .set({ placedAt: new Date(Date.now() - minutes * 60 * 1000) })
      .where(eq(order.id, placed.id));
  const read = () => customer.order.byId({ id: placed.id });
  assert.equal((await read()).noAnswerNotice, false);

  await placedAgo(9);
  await runTick(db);
  let o = await read();
  assert.equal(o.status, "placed");
  assert.equal(o.noAnswerNotice, true);
  const row = (await admin.admin.overview()).orders.find(
    (x) => x.id === placed.id,
  );
  assert.equal(row?.unanswered, true);
  await customer.order.keepWaiting({ id: placed.id });
  assert.equal((await read()).noAnswerNotice, false);

  await placedAgo(17);
  await Promise.all([runTick(db), runTick(db)]);
  o = await read();
  assert.equal(o.status, "cancelled");
  assert.equal(o.refunded, true);
  assert.equal(o.ledger, null);
  assert.equal(o.events.filter((e) => e.note === NO_ANSWER_REASON).length, 1);
  await assert.rejects(
    staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 15 }),
    /cancelled/,
  );
});

void test("choices that make no sense are refused", async () => {
  const menu = await nobody.restaurant.bySlug({ slug: "lunas-kitchen" });
  const taco = menu.categories
    .flatMap((c) => c.items)
    .find((i) => i.name === "Carnitas taco");
  assert.ok(taco);
  const save = (minChoices: number, maxChoices: number, ...extras: number[]) =>
    staff.kitchen.saveOptions({
      restaurantId: menu.id,
      itemId: taco.id,
      groups: [
        {
          name: "Size",
          minChoices,
          maxChoices,
          options: extras.map((extraCents, i) => ({
            name: `Choice ${i + 1}`,
            extraCents,
          })),
        },
      ],
    });
  await assert.rejects(save(3, 3, 0, 0), /only 2 to choose from/);
  await assert.rejects(save(2, 1, 0, 0), /allows only 1/);
  await assert.rejects(save(0, 1, -500), /less than \$0/);
  // Two discounts that are fine alone but not together.
  await assert.rejects(save(0, 2, -300, -300), /less than \$0/);
  await save(0, 1, -300, -300);
  // Nor can the price drop below what the choices take off.
  const category = menu.categories.find((c) =>
    c.items.some((i) => i.id === taco.id),
  );
  assert.ok(category);
  await assert.rejects(
    staff.kitchen.saveItem({
      id: taco.id,
      restaurantId: menu.id,
      categoryId: category.id,
      name: taco.name,
      priceCents: 200,
    }),
    /less than \$0/,
  );
  await staff.kitchen.saveOptions({
    restaurantId: menu.id,
    itemId: taco.id,
    groups: [],
  });
});

void test("the first person in owns the restaurant and only owners remove people", async () => {
  const first = await newPerson("First Person");
  const second = await newPerson("Second Person");
  const { id: restaurantId } = await admin.admin.addRestaurant({
    name: "Test Diner",
    address: {
      line1: "1 Test St",
      city: "Brooklyn",
      state: "NY",
      postalCode: "11211",
    },
    staffEmail: first.email,
  });
  assert.equal((await first.api.me.get())?.roles.restaurants[0]?.role, "owner");
  await first.api.kitchen.inviteStaff({ restaurantId, email: second.email });
  assert.equal(
    (await second.api.me.get())?.roles.restaurants[0]?.role,
    "staff",
  );
  const profile = await second.api.kitchen.profile({ restaurantId });
  assert.ok(profile.staff.every((s) => !s.canRemove));
  await assert.rejects(
    second.api.kitchen.removeStaff({ restaurantId, userId: first.id }),
    /Only an owner/,
  );
  await assert.rejects(
    first.api.kitchen.removeStaff({ restaurantId, userId: first.id }),
    /at least one owner/,
  );
  await first.api.kitchen.removeStaff({ restaurantId, userId: second.id });
  assert.equal((await second.api.me.get())?.roles.restaurants.length, 0);
});

void test("deleting an account clears the person from past deliveries", async () => {
  const person = await newPerson("Going Away");
  const { placed } = await placeOrder(person.api);
  await staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 30 });
  await db.insert(message).values({
    orderId: placed.id,
    senderId: person.id,
    senderRole: "customer",
    body: "I live above the bakery",
  });
  await admin.admin.cancelOrder({ orderId: placed.id, reason: "test" });
  await person.api.me.deleteAccount();
  const o = await db.query.order.findFirst({
    where: eq(order.id, placed.id),
    with: { delivery: true, messages: true },
  });
  assert.ok(o?.delivery);
  const left = JSON.stringify(o);
  for (const personal of [
    "Dana Rivera",
    "555-0104",
    "412 Driggs",
    "Apt 3",
    "Buzzer",
    "bakery",
  ]) {
    assert.ok(!left.includes(personal), `${personal} is gone`);
  }
});

void test("marking paid covers exactly what the money page shows", async () => {
  const mine = async () =>
    (await admin.admin.money()).couriers.find((c) => c.id === "seed-courier");
  const before = await mine();
  assert.ok(before && before.owedCents > 0);
  // An old order is still owed.
  const old = await db.query.delivery.findFirst({
    where: and(
      eq(delivery.courierId, "seed-courier"),
      eq(delivery.status, "delivered"),
    ),
  });
  assert.ok(old?.orderId);
  await db
    .update(order)
    .set({ createdAt: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000) })
    .where(eq(order.id, old.orderId));
  assert.equal((await mine())?.owedCents, before.owedCents);
  const pay = (owedCents: number) =>
    admin.admin.markPaidOut({ type: "courier", id: "seed-courier", owedCents });
  await assert.rejects(pay(before.owedCents - 1), /just changed/);
  assert.equal((await mine())?.owedCents, before.owedCents);
  await pay(before.owedCents);
  assert.equal((await mine())?.owedCents, 0);
});

/** An order Sam has accepted, and picked up unless told otherwise. */
async function withSam({ pickUp = true } = {}) {
  await everyoneOffline();
  await db
    .update(delivery)
    .set({ status: "failed" })
    .where(
      and(
        eq(delivery.courierId, "seed-courier"),
        inArray(delivery.status, ["claimed", "picked_up"]),
      ),
    );
  const { placed, menu } = await placeOrder();
  await staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 30 });
  const [job] = await db
    .update(delivery)
    .set({ openToAllAt: new Date(Date.now() - 1000) })
    .where(eq(delivery.orderId, placed.id))
    .returning();
  assert.ok(job);
  await sam.courier.setOnline({ online: true });
  await sam.courier.claim({ deliveryId: job.id });
  if (pickUp) {
    await sam.courier.markPickedUp({
      deliveryId: job.id,
      orderNumber: placed.number,
    });
  }
  return {
    orderId: placed.id,
    number: placed.number,
    deliveryId: job.id,
    restaurantId: menu.id,
    payCents: job.basePayCents,
    read: () => customer.order.byId({ id: placed.id }),
  };
}

/** An order's ledger as "who reason" and cents, and what it adds up to. */
async function ledgerOf(orderId: string) {
  const rows = await db.query.ledgerEntry.findMany({
    where: eq(ledgerEntry.orderId, orderId),
  });
  return {
    sum: rows.reduce((s, l) => s + l.amountCents, 0),
    of: (type: string, reason: string) =>
      rows
        .filter((l) => l.recipientType === type && l.reason === reason)
        .reduce((s, l) => s + l.amountCents, 0),
  };
}

const owedTo = async (type: "couriers" | "restaurants", id: string) =>
  (await admin.admin.money())[type].find((r) => r.id === id)?.owedCents ?? 0;

void test("a customer who doesn't answer gets 5 minutes, then the food stays at the door", async () => {
  const { orderId, deliveryId, read } = await withSam();
  await assert.rejects(sam.courier.leaveAtDoor({ deliveryId }), /5 minutes/);
  await assert.rejects(alex.courier.startDoorWait({ deliveryId }));
  await sam.courier.startDoorWait({ deliveryId });
  await assert.rejects(sam.courier.leaveAtDoor({ deliveryId }), /5 minutes/);

  let wait = (await read()).delivery?.doorWait;
  assert.ok(wait);
  assert.equal(wait.answered, false);
  const left = wait.until.getTime() - Date.now();
  assert.ok(left > 4 * 60 * 1000 && left <= 5 * 60 * 1000 + 1000);
  // Pressing it again does not start the time over.
  await sam.courier.startDoorWait({ deliveryId });
  assert.deepEqual((await read()).delivery?.doorWait?.until, wait.until);
  const row = (await admin.admin.overview()).orders.find(
    (o) => o.id === orderId,
  );
  assert.equal(row?.trouble, "door_wait");

  await customer.chat.send({ orderId, body: "Coming down" });
  assert.equal((await sam.courier.active())?.doorWait?.answered, true);

  await db
    .update(delivery)
    .set({ doorWaitStartedAt: new Date(Date.now() - 6 * 60 * 1000) })
    .where(eq(delivery.id, deliveryId));
  await sam.courier.leaveAtDoor({ deliveryId });
  const o = await read();
  wait = o.delivery?.doorWait;
  assert.equal(wait, null);
  assert.equal(o.status, "delivered");
  assert.equal(o.delivery?.leftAtDoor, true);
  assert.equal(o.totals.settled, true);
  assert.equal((await ledgerOf(orderId)).sum, o.totals.totalCents);
});

void test("a failed delivery costs the customer nothing and still pays the driver", async () => {
  const { orderId, number, deliveryId, restaurantId, payCents, read } =
    await withSam();
  const before = {
    money: await admin.admin.money(),
    sam: await owedTo("couriers", "seed-courier"),
    luna: await owedTo("restaurants", restaurantId),
    today: (await sam.courier.home()).today,
  };
  await assert.rejects(
    alex.courier.cantDeliver({ deliveryId, reason: "food_issue" }),
  );
  const result = await sam.courier.cantDeliver({
    deliveryId,
    reason: "driver_issue",
  });
  assert.equal(result.payCents, payCents);

  const o = await read();
  assert.equal(o.status, "failed");
  assert.equal(o.refunded, true);
  assert.equal(o.totals.settled, false);
  assert.equal(o.ledger, null);
  assert.equal(o.delivery?.failReason, "driver_issue");

  // The customer paid nothing, so the operator's cost cancels the rest out.
  const ledger = await ledgerOf(orderId);
  assert.equal(ledger.sum, 0);
  assert.equal(ledger.of("courier", "delivery_fee"), payCents);
  assert.equal(ledger.of("courier", "tip"), 0);
  assert.equal(ledger.of("restaurant", "food"), 2300);
  assert.equal(ledger.of("coop", "failed_delivery"), -(2300 + payCents));

  const money = await admin.admin.money();
  assert.equal(money.chargedCents, before.money.chargedCents);
  assert.equal(money.failed.count, before.money.failed.count + 1);
  assert.equal(money.failed.cents, before.money.failed.cents + 2300 + payCents);
  assert.equal(await owedTo("couriers", "seed-courier"), before.sam + payCents);
  assert.equal(await owedTo("restaurants", restaurantId), before.luna + 2300);

  // The driver sees what happened, is paid for it and is not sent the next one.
  const home = await sam.courier.home();
  assert.equal(home.state, "offline");
  assert.equal(home.activeDeliveryId, null);
  assert.equal(home.ended?.orderNumber, number);
  assert.equal(home.ended.outcome, "failed");
  assert.equal(home.today.payCents, before.today.payCents + payCents);
  assert.equal(home.today.deliveries, before.today.deliveries);

  const trouble = async () =>
    (await admin.admin.overview()).orders.find((x) => x.id === orderId)
      ?.trouble;
  assert.equal(await trouble(), "failed");
  await admin.admin.clearTrouble({ orderId });
  assert.equal(await trouble(), null);
  await assert.rejects(admin.admin.markDelivered({ orderId }));
});

void test("the operator can finish or fail a picked-up order", async () => {
  const first = await withSam();
  await admin.admin.markDelivered({ orderId: first.orderId });
  const done = await first.read();
  assert.equal(done.status, "delivered");
  assert.equal((await ledgerOf(first.orderId)).sum, done.totals.totalCents);
  const home = await sam.courier.home();
  assert.equal(home.state, "available");
  assert.equal(home.ended?.outcome, "delivered");

  const second = await withSam();
  await assert.rejects(
    customer.admin.failDelivery({ orderId: second.orderId, reason: "x y" }),
  );
  await admin.admin.failDelivery({
    orderId: second.orderId,
    reason: "The driver had an accident",
  });
  const failed = await second.read();
  assert.equal(failed.status, "failed");
  assert.equal(failed.refunded, true);
  assert.equal((await ledgerOf(second.orderId)).sum, 0);
  assert.equal(
    (await sam.courier.home()).ended?.reason,
    "The driver had an accident",
  );
});

void test("a reported problem is refunded in part and the money still adds up", async () => {
  const { orderId, deliveryId, restaurantId, read } = await withSam();
  const report = (
    items: { orderItemId: string; quantity: number }[],
    from = customer,
  ) => from.order.reportProblem({ orderId, kind: "missing_items", items });
  let o = await read();
  const taco = o.items.find((i) => i.name === "Carnitas taco");
  assert.ok(taco);
  const one = [{ orderItemId: taco.id, quantity: 1 }];
  assert.equal(o.canReportProblem, false);
  await assert.rejects(report(one), /once the order is delivered/);
  await sam.courier.markDelivered({ deliveryId });
  o = await read();
  assert.equal(o.canReportProblem, true);

  await assert.rejects(report([]), /Pick the items/);
  await assert.rejects(report([{ orderItemId: taco.id, quantity: 3 }]));
  await assert.rejects(report(one, alex));
  await report(one);
  await assert.rejects(report(one), /already reported/);
  o = await read();
  assert.equal(o.canReportProblem, false);
  assert.equal(o.problems[0]?.status, "open");
  // The driver is not shown what the customer said.
  assert.deepEqual((await sam.order.byId({ id: orderId })).problems, []);

  const problem = (await admin.admin.problems()).find(
    (p) => p.order.id === orderId,
  );
  assert.ok(problem);
  assert.equal(problem.itemsCents, 450);
  assert.equal(problem.refundableCents, o.totals.totalCents);
  assert.equal(problem.order.driverName, "Sam Okafor");
  const refund = (
    problemId: string,
    amountCents: number,
    paidBy: "restaurant" | "operator",
  ) =>
    admin.admin.refundProblem({
      problemId,
      amountCents,
      paidBy,
      reply: "Sorry about that.",
    });
  await assert.rejects(
    refund(problem.id, o.totals.totalCents + 1, "restaurant"),
    /at most/,
  );
  // The refused refund left the report open.
  assert.equal((await read()).problems[0]?.status, "open");

  const salesBefore = await staff.kitchen.sales({ restaurantId });
  const moneyBefore = await admin.admin.money();
  const before = await ledgerOf(orderId);
  await refund(problem.id, 450, "restaurant");
  await assert.rejects(refund(problem.id, 450, "restaurant"), /already/);
  o = await read();
  assert.equal(o.totals.refundedCents, 450);
  assert.equal(o.problems[0]?.status, "refunded");
  assert.equal(o.problems[0].reply, "Sorry about that.");
  assert.equal(o.ledger?.restaurantCents, 2300 - 450);
  let after = await ledgerOf(orderId);
  assert.equal(after.sum, o.totals.totalCents - 450);

  const sales = await staff.kitchen.sales({ restaurantId });
  assert.equal(sales.today.refundCents, salesBefore.today.refundCents + 450);
  assert.equal(sales.today.keptCents, salesBefore.today.keptCents - 450);
  assert.equal(
    sales.orders.find((x) => x.id === orderId)?.problems[0]?.items[0]?.name,
    "Carnitas taco",
  );
  let money = await admin.admin.money();
  assert.equal(money.chargedCents, moneyBefore.chargedCents - 450);
  assert.equal(
    money.refunds.restaurantCents,
    moneyBefore.refunds.restaurantCents + 450,
  );

  // A second report, for the rest. The restaurant covers no more than the
  // food, and the driver's pay and tip stay as they were.
  await customer.order.reportProblem({ orderId, kind: "never_arrived" });
  const second = (await admin.admin.problems()).find(
    (p) => p.order.id === orderId && p.status === "open",
  );
  assert.ok(second);
  assert.equal(second.refundableCents, o.totals.totalCents - 450);
  await assert.rejects(
    refund(second.id, o.totals.totalCents, "restaurant"),
    /at most/,
  );
  await refund(second.id, second.refundableCents, "restaurant");
  after = await ledgerOf(orderId);
  assert.equal(after.sum, 0);
  assert.equal(after.of("restaurant", "refund"), -2300);
  assert.equal(after.of("courier", "tip"), before.of("courier", "tip"));
  assert.equal(
    after.of("courier", "delivery_fee"),
    before.of("courier", "delivery_fee"),
  );
  money = await admin.admin.money();
  assert.equal(
    money.restaurantCents +
      money.courierCents +
      money.processorCents +
      money.operatorCents,
    money.chargedCents,
  );
});

void test("a report can be closed with a reply, and only for 48 hours", async () => {
  const { orderId, deliveryId, read } = await withSam();
  await sam.courier.markDelivered({ deliveryId });
  await assert.rejects(
    customer.order.reportProblem({ orderId, kind: "other" }),
    /Tell us what was wrong/,
  );
  const { id } = await customer.order.reportProblem({
    orderId,
    kind: "other",
    note: "The bag was open",
  });
  await admin.admin.closeProblem({ problemId: id, reply: "We told them." });
  let o = await read();
  assert.equal(o.problems[0]?.status, "closed");
  assert.equal(o.problems[0].reply, "We told them.");
  assert.equal(o.totals.refundedCents, 0);
  await db
    .update(delivery)
    .set({ deliveredAt: new Date(Date.now() - 49 * 60 * 60 * 1000) })
    .where(eq(delivery.id, deliveryId));
  o = await read();
  assert.equal(o.canReportProblem, false);
  await assert.rejects(
    customer.order.reportProblem({ orderId, kind: "never_arrived" }),
    /48 hours/,
  );
});

void test("a kitchen that needs more time tells the customer and the driver", async () => {
  const { orderId, deliveryId, number, read } = await withSam({
    pickUp: false,
  });
  const before = (await read()).estimatedReadyAt;
  assert.ok(before);
  await assert.rejects(sam.kitchen.needMoreTime({ orderId, minutes: 10 }));
  await staff.kitchen.needMoreTime({ orderId, minutes: 10 });
  const o = await read();
  assert.equal(o.delayMinutes, 10);
  assert.equal(
    o.estimatedReadyAt?.getTime(),
    before.getTime() + 10 * 60 * 1000,
  );
  const active = await sam.courier.active();
  assert.equal(active?.delayMinutes, 10);
  assert.deepEqual(active.estimatedReadyAt, o.estimatedReadyAt);

  // Already late: the new time counts from now.
  await db
    .update(order)
    .set({ estimatedReadyAt: new Date(Date.now() - 20 * 60 * 1000) })
    .where(eq(order.id, orderId));
  const { readyAt } = await staff.kitchen.needMoreTime({ orderId, minutes: 5 });
  assert.ok(Math.abs(readyAt.getTime() - Date.now() - 5 * 60 * 1000) < 5000);

  await sam.courier.markPickedUp({ deliveryId, orderNumber: number });
  assert.equal((await read()).delayMinutes, null);
  await assert.rejects(
    staff.kitchen.needMoreTime({ orderId, minutes: 5 }),
    /being prepared/,
  );
  await assert.rejects(
    staff.kitchen.cancelAccepted({ orderId, reason: "too_busy" }),
    /picked up/,
  );
});

void test("a kitchen that cancels after accepting refunds the customer and pays the driver", async () => {
  const { orderId, restaurantId, number, read } = await withSam({
    pickUp: false,
  });
  const board = await staff.kitchen.board({ restaurantId });
  const payCents = board.restaurant.cancellationPayCents;
  assert.equal(payCents, 300);
  const samBefore = await owedTo("couriers", "seed-courier");
  const lunaBefore = await owedTo("restaurants", restaurantId);
  await staff.kitchen.cancelAccepted({ orderId, reason: "out_of_ingredient" });

  const o = await read();
  assert.equal(o.status, "cancelled");
  assert.equal(o.refunded, true);
  assert.equal(o.ledger, null);
  assert.ok(
    o.events.some((e) => e.note === "Luna's Kitchen ran out of an ingredient"),
  );
  const ledger = await ledgerOf(orderId);
  assert.equal(ledger.sum, 0);
  assert.equal(ledger.of("courier", "cancellation_pay"), payCents);
  assert.equal(ledger.of("restaurant", "cancellation_pay"), -payCents);
  assert.equal(await owedTo("couriers", "seed-courier"), samBefore + payCents);
  assert.equal(
    await owedTo("restaurants", restaurantId),
    lunaBefore - payCents,
  );
  const home = await sam.courier.home();
  assert.equal(home.state, "available");
  assert.equal(home.ended?.orderNumber, number);
  assert.equal(home.ended.outcome, "cancelled");
  assert.equal(home.ended.payCents, payCents);
  const sales = await staff.kitchen.sales({ restaurantId });
  assert.equal(
    sales.orders.find((x) => x.id === orderId)?.cancelledCents,
    payCents,
  );

  // With no driver yet, nobody is owed anything.
  await everyoneOffline();
  const { placed } = await placeOrder();
  await staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 30 });
  await staff.kitchen.cancelAccepted({ orderId: placed.id, reason: "closing" });
  assert.equal(
    await db.$count(ledgerEntry, eq(ledgerEntry.orderId, placed.id)),
    0,
  );
});

/** Luna's Kitchen, and an order for one taco to a given address. */
async function tacoTo(
  from: typeof customer,
  to: Partial<typeof dropoff> & { lat?: number; lng?: number },
) {
  const menu = await nobody.restaurant.bySlug({ slug: "lunas-kitchen" });
  const taco = menu.categories
    .flatMap((c) => c.items)
    .find((i) => i.name === "Carnitas taco");
  assert.ok(taco);
  const full = { ...dropoff, line2: undefined, ...to };
  const quote = () =>
    from.order.quote({ restaurantId: menu.id, dropoff: full });
  const place = () =>
    from.order.place({
      ...anyTotal(),
      restaurantId: menu.id,
      lines: [{ menuItemId: taco.id, quantity: 1, optionIds: [] }],
      dropoff: full,
      tipCents: 0,
      name: "Pat Test",
      phone: "555-0199",
    });
  return { menu, quote, place };
}

void test("an address too far away is refused before and at checkout", async () => {
  const pat = await newPerson("Pat Test");
  // The north Bronx is a long way from Luna's Kitchen in Williamsburg.
  const far = await tacoTo(pat.api, {
    line1: "1 Far St",
    city: "Bronx",
    postalCode: "10471",
  });
  const q = await far.quote();
  assert.ok(q.trip.miles > 5);
  assert.equal(
    q.addressMessage,
    `Luna's Kitchen delivers up to 5 miles. This address is about ${q.trip.miles} miles away.`,
  );
  await assert.rejects(far.place(), /delivers up to 5 miles/);

  // The restaurant list says so too, once it knows where they live.
  assert.equal(
    (await pat.api.restaurant.list()).every((r) => r.tooFarFrom === null),
    true,
  );
  await pat.api.me.saveAddress({
    line1: "1 Far St",
    city: "Bronx",
    state: "NY",
    postalCode: "10471",
  });
  const luna = (await pat.api.restaurant.list()).find(
    (r) => r.id === far.menu.id,
  );
  assert.equal(luna?.tooFarFrom, "1 Far St");

  // The limit is the operator's to set.
  const { coop: settings } = await admin.admin.setup();
  assert.equal(settings.maxDeliveryMiles, 5);
  await db
    .update(coop)
    .set({ maxDeliveryMiles: 30 })
    .where(eq(coop.id, settings.id));
  try {
    assert.equal((await far.quote()).addressMessage, null);
  } finally {
    await db
      .update(coop)
      .set({ maxDeliveryMiles: 5 })
      .where(eq(coop.id, settings.id));
  }
});

void test("a new address is placed by its ZIP code until it is looked up", async () => {
  const pat = await newPerson("Pat Test");
  const near = await tacoTo(pat.api, {
    line1: "1 New St",
    postalCode: "11222",
  });
  const rough = await near.quote();
  assert.equal(rough.addressMessage, null);
  assert.equal(rough.trip.assumed, true);
  const farther = await tacoTo(pat.api, {
    line1: "1 New St",
    postalCode: "11215",
  });
  // Park Slope is farther than Greenpoint, not the same flat guess.
  assert.ok((await farther.quote()).trip.miles > rough.trip.miles);

  // The order and the saved address both say the position is approximate.
  const { id } = await near.place();
  const o = await db.query.order.findFirst({ where: eq(order.id, id) });
  assert.equal(o?.dropoffApproximate, true);
  assert.equal(o.dropoffLat, zipCenter("11222")?.lat);
  assert.equal(o.tripMiles, rough.trip.miles);
  assert.equal((await pat.api.me.addresses())[0]?.approximate, true);
  await pat.api.order.cancel({ id });

  // A position from the phone makes it exact, and is kept for next time.
  const at = { lat: 40.7305, lng: -73.9575 };
  const [saved] = await pat.api.me.addresses();
  assert.ok(saved);
  await pat.api.me.saveAddress({
    id: saved.id,
    line1: "1 New St",
    city: "Brooklyn",
    state: "NY",
    postalCode: "11222",
    ...at,
  });
  assert.equal((await near.quote()).trip.assumed, false);
  assert.equal((await pat.api.me.addresses())[0]?.approximate, false);

  // One that can't belong to the ZIP code is not believed.
  assert.equal(plausible(at, "11222"), true);
  const lying = await tacoTo(pat.api, {
    line1: "2 New St",
    postalCode: "11215",
    ...at,
  });
  assert.equal((await lying.quote()).trip.assumed, true);
  await assert.rejects(
    pat.api.me.saveAddress({ ...dropoff, lat: Infinity, lng: 0 }),
  );
});

void test("addresses outside New York City are refused", async () => {
  const pat = await newPerson("Pat Test");
  // Jersey City, Yonkers, and Great Neck just over the Queens line.
  for (const postalCode of ["07302", "10701", "11021"]) {
    const out = await tacoTo(pat.api, { line1: "1 Out St", postalCode });
    const message = "OpenDash only delivers in New York City for now.";
    assert.equal((await out.quote()).addressMessage, message);
    await assert.rejects(out.place(), { message });
    await assert.rejects(pat.api.me.saveAddress({ ...dropoff, postalCode }), {
      message,
    });
  }
  await assert.rejects(
    pat.api.me.saveAddress({ ...dropoff, postalCode: "1121" }),
    /5 numbers/,
  );
  for (const zip of ["10001", "10314", "10451", "11004", "11101", "11697"]) {
    const center = zipCenter(zip);
    assert.ok(center && plausible(center, zip), zip);
  }
});

void test("a restaurant is found again when its address changes", async () => {
  const added = await admin.admin.addRestaurant({
    name: "Map Test Cafe",
    address: {
      line1: "1 Test St",
      city: "Brooklyn",
      state: "NY",
      postalCode: "11211",
    },
    staffEmail: "luna@opendash.test",
  });
  const read = async () => {
    const r = await db.query.restaurant.findFirst({
      where: eq(restaurant.id, added.id),
      with: { address: true },
    });
    assert.ok(r);
    return r.address;
  };
  let at = await read();
  assert.deepEqual([at.lat, at.lng], Object.values(zipCenter("11211") ?? {}));
  assert.equal(at.approximate, true);

  // Signing in accepts the invite.
  await staff.me.get();
  const save = (next: { line1: string; postalCode: string; lat?: number }) =>
    staff.kitchen.updateProfile({
      restaurantId: added.id,
      name: "Map Test Cafe",
      prepMinutes: 20,
      hours: null,
      address: {
        city: "Brooklyn",
        state: "NY",
        ...next,
        ...(next.lat ? { lng: -73.9505 } : {}),
      },
    });
  await save({ line1: "2 Test St", postalCode: "11222" });
  at = await read();
  assert.deepEqual([at.lat, at.lng], Object.values(zipCenter("11222") ?? {}));

  // The phone looks it up, and saving something else later keeps that.
  await save({ line1: "2 Test St", postalCode: "11222", lat: 40.724 });
  await save({ line1: "2 Test St", postalCode: "11222" });
  at = await read();
  assert.deepEqual([at.lat, at.lng, at.approximate], [40.724, -73.9505, false]);

  await db.delete(restaurant).where(eq(restaurant.id, added.id));
  await db.delete(address).where(eq(address.id, at.id));
});

void test("the operator's own geocoder is used when it is set", async () => {
  const pat = await newPerson("Pat Test");
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(req.url ?? "");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify([{ lat: "40.7301", lon: "-73.9540" }]));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const bound = server.address();
  assert.ok(bound && typeof bound === "object");
  const before = process.env.GEOCODER_URL;
  process.env.GEOCODER_URL = `http://127.0.0.1:${bound.port}/`;
  try {
    const { quote } = await tacoTo(pat.api, {
      line1: "3 Geocoder St",
      postalCode: "11222",
    });
    assert.equal((await quote()).trip.assumed, false);
    await quote();
    // The same address is only looked up once.
    assert.equal(asked.length, 1);
    assert.match(asked[0] ?? "", /^\/search\?format=jsonv2&street=3\+Geocoder/);
  } finally {
    if (before === undefined) delete process.env.GEOCODER_URL;
    else process.env.GEOCODER_URL = before;
    server.close();
  }
});

void test("typed tips and errors read as plain sentences", () => {
  assert.equal(parseTip("4.50").cents, 450);
  assert.equal(parseTip("0").cents, 0);
  for (const bad of ["", "abc", "-1", "200.01", "1.234", "."]) {
    assert.ok(parseTip(bad).error, bad);
  }
  const zod = (field: string, message: string) => ({
    message: "[{...}]",
    data: { zodError: { formErrors: [], fieldErrors: { [field]: [message] } } },
  });
  assert.equal(
    errorText(zod("phone", "Too small: expected string")),
    "Check the phone number and try again.",
  );
  assert.equal(errorText(zod("x", "Pick a size.")), "Pick a size.");
});

test.after(() => {
  setTimeout(() => process.exit(0), 50);
});

// ------------------------------------------------- What the operator manages

/** Nobody driving and nothing under way for Sam. */
async function samFree() {
  await everyoneOffline();
  await db
    .update(delivery)
    .set({ status: "failed" })
    .where(
      and(
        eq(delivery.courierId, "seed-courier"),
        inArray(delivery.status, ["claimed", "picked_up"]),
      ),
    );
}

const suspendSam = (suspended: boolean) =>
  admin.admin.setDriverSuspended({ userId: "seed-courier", suspended });

/** A new restaurant with one dish, its owner, and a free-standing menu. */
async function newRestaurant(name: string) {
  const owner = await newPerson(`${name} Owner`);
  const { id, slug } = await admin.admin.addRestaurant({
    name,
    address: {
      line1: "188 Bedford Ave",
      city: "Brooklyn",
      state: "NY",
      postalCode: "11211",
    },
    staffEmail: owner.email,
  });
  await owner.api.me.get();
  const restaurantId = id;
  await owner.api.kitchen.setOpen({ restaurantId, isOpen: true });
  const section = await owner.api.kitchen.addCategory({
    restaurantId,
    name: "Mains",
  });
  assert.ok(section.id);
  const addDish = async (dish: string, categoryId = section.id ?? "") => {
    const saved = await owner.api.kitchen.saveItem({
      restaurantId,
      categoryId,
      name: dish,
      priceCents: 1200,
    });
    assert.ok(saved.id);
    return saved.id;
  };
  const buy = (menuItemId: string, optionIds: string[] = [], quantity = 1) =>
    customer.order.place({
      ...anyTotal(),
      restaurantId,
      lines: [{ menuItemId, quantity, optionIds }],
      dropoff,
      tipCents: 0,
      name: "Dana Rivera",
      phone: "555-0104",
    });
  return { restaurantId, slug, api: owner.api, section, addDish, buy };
}

void test("a suspended driver gets no offers and can't go online", async () => {
  await samFree();
  await sam.courier.setOnline({ online: true });
  await suspendSam(true);
  try {
    let home = await sam.courier.home();
    assert.equal(home.state, "offline");
    assert.ok(home.paused);
    assert.equal(home.offer, null);
    assert.deepEqual(home.open, []);
    await assert.rejects(
      sam.courier.setOnline({ online: true }),
      /Your account is paused\. Contact OpenDash/,
    );

    // Even if they were still marked as available, nothing is offered.
    await db
      .update(courierProfile)
      .set({ state: "available", lastSeenAt: new Date() })
      .where(eq(courierProfile.userId, "seed-courier"));
    const { placed } = await placeOrder();
    await staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 5 });
    const [job] = await db
      .update(delivery)
      .set({ openToAllAt: new Date(Date.now() - 1000), matchFrom: new Date(0) })
      .where(eq(delivery.orderId, placed.id))
      .returning();
    assert.ok(job);
    await runTick(db);
    const offers = await db.query.deliveryOffer.findMany({
      where: eq(deliveryOffer.deliveryId, job.id),
    });
    assert.equal(offers.length, 0);
    home = await sam.courier.home();
    assert.equal(home.offer, null);
    await assert.rejects(
      sam.courier.claim({ deliveryId: job.id }),
      /Your account is paused/,
    );
    await assert.rejects(
      admin.admin.assignCourier({
        deliveryId: job.id,
        courierUserId: "seed-courier",
      }),
      /suspended/,
    );
    // They can still see what they earned.
    assert.ok((await sam.courier.earnings()).month);
    await admin.admin.cancelOrder({ orderId: placed.id, reason: "Test over" });
  } finally {
    await suspendSam(false);
  }
  await sam.courier.setOnline({ online: true });
  assert.equal((await sam.courier.home()).state, "available");
});

void test("a driver suspended mid-delivery finishes it and then goes offline", async () => {
  const { deliveryId, orderId } = await withSam();
  await suspendSam(true);
  try {
    const row = (await admin.admin.setup()).couriers.find(
      (c) => c.userId === "seed-courier",
    );
    assert.equal(row?.suspended, true);
    assert.equal(row.activeOrderId, orderId);
    await sam.courier.markDelivered({ deliveryId });
    assert.equal(
      (await customer.order.byId({ id: orderId })).status,
      "delivered",
    );
    assert.equal((await sam.courier.home()).state, "offline");
  } finally {
    await suspendSam(false);
  }
});

void test("a paused restaurant refuses orders until it is unpaused", async () => {
  const place = await newRestaurant("Pause Cafe");
  const dish = await place.addDish("Soup");
  const pause = (paused: boolean) =>
    admin.admin.setRestaurantPaused({
      restaurantId: place.restaurantId,
      paused,
    });
  await pause(true);
  await assert.rejects(place.buy(dish), /Temporarily unavailable/);
  const seen = await nobody.restaurant.bySlug({ slug: place.slug });
  assert.equal(seen.isOpen, false);
  assert.equal(seen.unavailable, true);
  // The kitchen's own switch does not undo it.
  await place.api.kitchen.setOpen({
    restaurantId: place.restaurantId,
    isOpen: true,
  });
  await assert.rejects(place.buy(dish), /Temporarily unavailable/);
  const board = await place.api.kitchen.board({
    restaurantId: place.restaurantId,
  });
  assert.ok(board.restaurant.paused);
  await pause(false);
  assert.ok((await place.buy(dish)).id);
});

void test("a restaurant with open orders can't be removed, and its records stay", async () => {
  const place = await newRestaurant("Remove Cafe");
  const dish = await place.addDish("Stew");
  const placed = await place.buy(dish);
  const remove = () =>
    admin.admin.removeRestaurant({ restaurantId: place.restaurantId });
  await assert.rejects(remove(), /still has 1 open order/);
  await admin.admin.cancelOrder({ orderId: placed.id, reason: "Test over" });
  await assert.rejects(
    staff.admin.removeRestaurant({ restaurantId: place.restaurantId }),
    /Only the operator/,
  );
  await remove();
  await assert.rejects(nobody.restaurant.bySlug({ slug: place.slug }));
  assert.ok(
    !(await nobody.restaurant.list()).some((r) => r.id === place.restaurantId),
  );
  await assert.rejects(place.buy(dish), /no longer on OpenDash/);
  assert.equal((await place.api.me.get())?.roles.restaurants.length, 0);
  // The order is still there for the customer and the operator.
  assert.equal(
    (await customer.order.byId({ id: placed.id })).canOrderAgain,
    false,
  );
  await assert.rejects(
    customer.order.again({ id: placed.id }),
    /no longer on OpenDash/,
  );
  const found = await admin.admin.orders({
    restaurantId: place.restaurantId,
    search: `#${placed.number}`,
  });
  assert.equal(found.total, 1);
});

void test("invites can be taken back, and operators added and removed", async () => {
  const late = await newPerson("Late Driver");
  await admin.admin.inviteCourier({ email: late.email, vehicle: "bike" });
  const waiting = async () =>
    (await admin.admin.setup()).courierInvites.find(
      (i) => i.email === late.email,
    );
  const sent = await waiting();
  assert.ok(sent);
  assert.equal(
    (await admin.admin.renewInvite({ inviteId: sent.id })).email,
    late.email,
  );
  await admin.admin.revokeInvite({ inviteId: sent.id });
  assert.equal(await waiting(), undefined);
  assert.equal((await late.api.me.get())?.roles.courier, null);
  await assert.rejects(
    admin.admin.revokeInvite({ inviteId: sent.id }),
    /already used or taken back/,
  );

  const second = await newPerson("Second Operator");
  await assert.rejects(second.api.admin.setup(), /Only the operator/);
  await admin.admin.inviteOperator({ email: second.email });
  await assert.rejects(
    admin.admin.inviteOperator({ email: second.email }),
    /already has an invite/,
  );
  assert.equal((await second.api.me.get())?.roles.adminOf.length, 1);
  await assert.rejects(
    admin.admin.removeOperator({ userId: "seed-admin" }),
    /remove yourself/,
  );
  await admin.admin.removeOperator({ userId: second.id });
  await assert.rejects(second.api.admin.setup(), /Only the operator/);
});

void test("all orders can be searched and filtered, and one opened in full", async () => {
  const { placed } = await placeOrder();
  const ids = async (input: Parameters<typeof admin.admin.orders>[0]) =>
    (await admin.admin.orders(input)).orders.map((o) => o.id);
  assert.deepEqual(await ids({ search: String(placed.number) }), [placed.id]);
  assert.ok((await ids({ search: "dana@open" })).includes(placed.id));
  assert.ok((await ids({ search: "rivera" })).includes(placed.id));
  assert.deepEqual(await ids({ search: "100%_nobody" }), []);
  assert.ok((await ids({ status: "placed" })).includes(placed.id));
  assert.ok(!(await ids({ status: "delivered" })).includes(placed.id));
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
  }).format(new Date());
  assert.ok((await ids({ from: today, to: today })).includes(placed.id));
  assert.ok(!(await ids({ to: "2020-01-01" })).includes(placed.id));
  const full = await admin.admin.order({ id: placed.id });
  assert.equal(full.row.number, placed.number);
  assert.equal(full.customerEmail, "dana@opendash.test");
  assert.ok(full.events.length > 0);
  await assert.rejects(staff.admin.orders({}), /Only the operator/);
  await assert.rejects(
    staff.admin.order({ id: placed.id }),
    /Only the operator/,
  );
  await admin.admin.cancelOrder({ orderId: placed.id, reason: "Test over" });
});

// --------------------------------------------------- Menu, again and ratings

void test("a sold-out choice or dish is refused, and hidden dishes disappear", async () => {
  const place = await newRestaurant("Choice Cafe");
  const { restaurantId, api } = place;
  const toast = await place.addDish("Toast");
  await api.kitchen.saveOptions({
    restaurantId,
    itemId: toast,
    groups: [
      {
        name: "Topping",
        minChoices: 1,
        maxChoices: 1,
        options: [
          { name: "Avocado", extraCents: 200 },
          { name: "Butter", extraCents: 0 },
        ],
      },
    ],
  });
  const dish = async () =>
    (await nobody.restaurant.bySlug({ slug: place.slug })).categories
      .flatMap((c) => c.items)
      .find((i) => i.id === toast);
  const choice = async (name: string) => {
    const found = (await dish())?.optionGroups[0]?.options.find(
      (o) => o.name === name,
    );
    assert.ok(found);
    return found;
  };
  const set = async (name: string, isAvailable: boolean) =>
    api.kitchen.setOptionAvailable({
      restaurantId,
      optionId: (await choice(name)).id,
      isAvailable,
    });
  const avocado = await choice("Avocado");
  await assert.rejects(
    staff.kitchen.setOptionAvailable({
      restaurantId,
      optionId: avocado.id,
      isAvailable: false,
    }),
    /don't manage/,
  );
  await set("Avocado", false);
  assert.equal((await choice("Avocado")).isAvailable, false);
  await assert.rejects(
    place.buy(toast, [avocado.id]),
    /Avocado just sold out\. Remove Toast/,
  );
  assert.ok((await place.buy(toast, [(await choice("Butter")).id])).id);
  // With no required choice left, the dish itself is sold out.
  await set("Butter", false);
  assert.equal((await dish())?.isAvailable, false);
  await set("Butter", true);

  const setState = (state: "available" | "sold_out_today" | "hidden") =>
    api.kitchen.setItemState({ restaurantId, itemId: toast, state });
  const butter = (await choice("Butter")).id;
  await setState("sold_out_today");
  assert.equal((await dish())?.isAvailable, false);
  await assert.rejects(place.buy(toast, [butter]), /just sold out/);
  // It ends at the next midnight in New York, without anyone doing anything.
  const row = await db.query.menuItem.findFirst({
    where: eq(menuItem.id, toast),
  });
  assert.deepEqual(row?.soldOutUntil, startOfDay(-1));
  await db
    .update(menuItem)
    .set({ soldOutUntil: new Date(Date.now() - 1000) })
    .where(eq(menuItem.id, toast));
  assert.equal((await dish())?.isAvailable, true);
  await setState("hidden");
  assert.equal(await dish(), undefined);
  await assert.rejects(place.buy(toast, [butter]), /not on the menu right now/);
});

void test("sections and dishes can be renamed, reordered, moved and deleted", async () => {
  const place = await newRestaurant("Section Cafe");
  const { restaurantId, api } = place;
  const [one, two] = [await place.addDish("One"), await place.addDish("Two")];
  const mains = place.section.id ?? "";
  const { id: sides = "" } = await api.kitchen.addCategory({
    restaurantId,
    name: "Sides",
  });
  const shape = async () =>
    (await api.kitchen.menu({ restaurantId })).map((c) => [
      c.name,
      ...c.items.map((i) => i.name),
    ]);
  await api.kitchen.moveItem({ restaurantId, itemId: two, direction: "up" });
  await api.kitchen.moveCategory({
    restaurantId,
    categoryId: sides,
    direction: "up",
  });
  // Already at the top, so this changes nothing.
  await api.kitchen.moveCategory({
    restaurantId,
    categoryId: sides,
    direction: "up",
  });
  await api.kitchen.renameCategory({
    restaurantId,
    categoryId: sides,
    name: "Extras",
  });
  assert.deepEqual(await shape(), [["Extras"], ["Mains", "Two", "One"]]);
  await assert.rejects(
    api.kitchen.deleteCategory({ restaurantId, categoryId: mains }),
    /still has dishes/,
  );
  await api.kitchen.deleteCategory({
    restaurantId,
    categoryId: mains,
    moveItemsTo: sides,
  });
  assert.deepEqual(await shape(), [["Extras", "Two", "One"]]);
  const placed = await place.buy(one);
  await api.kitchen.deleteItem({ restaurantId, itemId: one });
  assert.deepEqual(await shape(), [["Extras", "Two"]]);
  const past = await customer.order.byId({ id: placed.id });
  assert.equal(past.items[0]?.name, "One");
});

void test("order again uses today's prices and says what was left out", async () => {
  const place = await newRestaurant("Again Cafe");
  const { restaurantId, api, section } = place;
  const names = ["Kept", "Sold", "Gone", "Bowl"] as const;
  const dishes = [];
  for (const name of names) dishes.push(await place.addDish(name));
  const [kept = "", sold = "", gone = "", bowl = ""] = dishes;
  await api.kitchen.saveOptions({
    restaurantId,
    itemId: bowl,
    groups: [
      {
        name: "Extras",
        minChoices: 0,
        maxChoices: 2,
        options: [
          { name: "Avocado", extraCents: 200 },
          { name: "Egg", extraCents: 150 },
        ],
      },
    ],
  });
  const extras = async () =>
    (await api.kitchen.menu({ restaurantId }))
      .flatMap((c) => c.items)
      .find((i) => i.id === bowl)?.optionGroups[0]?.options ?? [];
  const placed = await customer.order.place({
    ...anyTotal(),
    restaurantId,
    lines: [
      { menuItemId: kept, quantity: 2, optionIds: [] },
      { menuItemId: sold, quantity: 1, optionIds: [] },
      { menuItemId: gone, quantity: 1, optionIds: [] },
      {
        menuItemId: bowl,
        quantity: 1,
        optionIds: (await extras()).map((o) => o.id),
      },
    ],
    dropoff,
    tipCents: 0,
    name: "Dana Rivera",
    phone: "555-0104",
  });
  await api.kitchen.saveItem({
    id: kept,
    restaurantId,
    categoryId: section.id ?? "",
    name: "Kept",
    priceCents: 1500,
  });
  await api.kitchen.setItemState({
    restaurantId,
    itemId: sold,
    state: "sold_out_today",
  });
  await api.kitchen.deleteItem({ restaurantId, itemId: gone });
  const avocado = (await extras()).find((o) => o.name === "Avocado");
  assert.ok(avocado);
  await api.kitchen.setOptionAvailable({
    restaurantId,
    optionId: avocado.id,
    isAvailable: false,
  });
  await api.kitchen.setOpen({ restaurantId, isOpen: false });

  const again = await customer.order.again({ id: placed.id });
  assert.deepEqual(
    again.lines.map((l) => [l.name, l.quantity, l.unitPriceCents]).sort(),
    [
      ["Bowl", 1, 1350],
      ["Kept", 2, 1500],
    ],
  );
  assert.deepEqual([...again.notes].sort(), [
    "Bowl was added without Avocado, which is sold out.",
    "Gone is no longer on the menu and was left out.",
    "Sold is sold out today and was left out.",
  ]);
  assert.match(again.closedMessage ?? "", /not taking orders/);
  // Only for the person who ordered it.
  await assert.rejects(alex.order.again({ id: placed.id }));
});

void test("only the customer can rate, after delivery and within 48 hours", async () => {
  const { orderId, deliveryId, restaurantId } = await withSam();
  const rate = (
    from: typeof customer,
    input: { thumb: "up" | "down"; note?: string },
    about: "food" | "delivery" = "food",
  ) => from.order.rate({ orderId, about, ...input });
  await assert.rejects(rate(customer, { thumb: "up" }), /once it is delivered/);
  await sam.courier.markDelivered({ deliveryId });
  await assert.rejects(rate(sam, { thumb: "up" }));
  await assert.rejects(rate(staff, { thumb: "up" }));

  const before = {
    food: (await staff.kitchen.sales({ restaurantId })).rating,
    driver: (await sam.courier.earnings()).rating,
  };
  await rate(customer, { thumb: "up", note: "Lovely" });
  await rate(customer, { thumb: "up" }, "delivery");
  // Changing the answer replaces it, and leaves the note alone.
  await rate(customer, { thumb: "down" });
  const mine = await customer.order.byId({ id: orderId });
  assert.deepEqual(mine.rating, {
    food: "down",
    foodNote: "Lovely",
    delivery: "up",
    deliveryNote: null,
  });
  assert.equal((await sam.order.byId({ id: orderId })).rating, null);
  const sales = await staff.kitchen.sales({ restaurantId });
  assert.equal(sales.rating.down, before.food.down + 1);
  assert.equal(sales.rating.up, before.food.up);
  assert.equal(sales.ratingNotes[0]?.note, "Lovely");
  assert.equal((await sam.courier.earnings()).rating.up, before.driver.up + 1);

  await db
    .update(delivery)
    .set({ deliveredAt: new Date(Date.now() - 49 * 60 * 60 * 1000) })
    .where(eq(delivery.id, deliveryId));
  await assert.rejects(rate(customer, { thumb: "up" }), /48 hours/);
  assert.equal((await customer.order.byId({ id: orderId })).canRate, false);
});

// ----------------------------------------------------- When the food arrives

void test("the card fee is the card cost to the cent, so the operator keeps nothing", () => {
  for (let base = 1; base <= 50_000; base++) {
    const fee = processingFeeFor(base);
    assert.equal(fee, cardCostCents(base + fee), `on ${base} cents`);
  }
  for (let payCents = 400; payCents <= 1500; payCents++) {
    const settled = settle(
      {
        subtotalCents: 2300,
        deliveryFeeCents: 1500,
        serviceFeeCents: 0,
        taxCents: 0,
        tipCents: 300,
      },
      payCents,
      true,
    );
    assert.equal(settled.operatorCents, 0);
    assert.equal(settled.refundCents, 1500 - payCents);
  }
});

void test("the arrival window covers what is left to do, or says nothing", () => {
  const now = new Date("2026-01-05T18:00:00Z");
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
  const rates = {
    payPerMinuteCents: 40,
    payHandlingMinutes: 5,
    payPerMileCents: 50,
    minHourlyCents: 2000,
    driveAllowanceMinutes: 5,
    minutesPerMile: 6,
    fallbackTripTenthMiles: 20,
  };
  const base = {
    status: "accepted",
    estimatedReadyAt: at(20) as Date | null,
    tripMinutes: 15 as number | null,
    pickedUpAt: null as Date | null,
    hasDriver: false,
    arrivedAt: null as Date | null,
    waitingToCook: false,
    driver: null,
    pickup: null,
  };
  const window = (change: Partial<typeof base>) =>
    arrivalWindow({ ...base, ...change }, rates, now);

  // 20 minutes to cook, 5 to hand over, 15 to drive.
  assert.deepEqual(window({}), { from: at(40), to: at(50) });
  // Running late counts from now, not from a time that has gone.
  assert.deepEqual(window({ estimatedReadyAt: at(-10) }), {
    from: at(20),
    to: at(30),
  });
  assert.deepEqual(window({ status: "picked_up", pickedUpAt: at(-5) }), {
    from: at(10),
    to: at(20),
  });
  assert.deepEqual(window({ status: "ready", hasDriver: true }), {
    from: at(20),
    to: at(30),
  });

  // Nobody can say yet, or not any more.
  assert.equal(window({ status: "placed" }), null);
  assert.equal(window({ waitingToCook: true }), null);
  assert.equal(window({ status: "ready" }), null);
  assert.equal(window({ tripMinutes: null }), null);
  assert.equal(window({ status: "picked_up", pickedUpAt: at(-60) }), null);
  assert.equal(window({ status: "delivered" }), null);
});

void test("an offer says how far the restaurant is, and the customer when to expect food", async () => {
  await samFree();
  const [before] = await db.select().from(coop).limit(1);
  assert.ok(before);
  await db.update(coop).set({ cookAfterMatch: true });
  try {
    await sam.courier.setOnline({ online: true });
    const { placed } = await placeOrder();
    let o = await customer.order.byId({ id: placed.id });
    assert.equal(o.arrival, null);
    assert.equal(o.waitingToCook, false);

    await staff.kitchen.accept({ orderId: placed.id, readyInMinutes: 20 });
    o = await customer.order.byId({ id: placed.id });
    assert.equal(o.waitingToCook, true);
    assert.equal(o.arrival, null);

    let home = await sam.courier.home();
    for (let i = 0; i < 8 && home.offer?.id !== o.delivery?.id; i++) {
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
    assert.equal(offer.id, o.delivery?.id);
    const total =
      (offer.expiresAt.getTime() - offer.offeredAt.getTime()) / 1000;
    assert.ok(offer.secondsLeft > 0 && offer.secondsLeft <= Math.ceil(total));
    const { lat, lng } = offer.pickupPoint;
    assert.ok(lat != null && lng != null);
    assert.ok(offer.dropoffPoint.lat != null);

    // Standing at the restaurant, then a few miles north of it.
    await sam.courier.setLocation({ lat, lng });
    assert.equal((await sam.courier.home()).offer?.pickupMiles, 0.1);
    await sam.courier.setLocation({ lat: lat + 0.03, lng });
    const far = (await sam.courier.home()).offer?.pickupMiles;
    assert.ok(far && far > 2 && far < 4);

    await sam.courier.respondToOffer({ offerId: offer.offerId, accept: true });
    o = await customer.order.byId({ id: placed.id });
    assert.equal(o.waitingToCook, false);
    assert.ok(o.arrival);
    assert.equal(o.arrival.to.getTime() - o.arrival.from.getTime(), 600_000);
    assert.ok(o.arrival.from.getTime() > Date.now() + 20 * 60_000);
    const listed = (await customer.order.mine()).find((x) => x.id === o.id);
    assert.equal(listed?.waitingToCook, false);
  } finally {
    await db.update(coop).set({ cookAfterMatch: before.cookAfterMatch });
    await samFree();
  }
});
