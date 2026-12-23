/**
 * Fills a development database with one co-op, four restaurants and four
 * people, one for each role. Run with `pnpm db:seed`. It wipes the app's
 * tables first, so it refuses to run against anything but a local database
 * unless SEED_ALLOW_REMOTE=1 is set.
 */
import { sql } from "drizzle-orm";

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
    truncate table ledger_entry, payment, order_event, delivery,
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
      person("seed-staff", "Luna Reyes", "luna@opendash.test", "555-0103"),
      person("seed-customer", "Dana Rivera", "dana@opendash.test", "555-0104"),
    ]);

  const [coop] = await db
    .insert(s.coop)
    .values({
      name: "Eastside Couriers Co-op",
      slug: "eastside",
      city: "Oakland",
    })
    .returning();
  if (!coop) throw new Error("coop not created");
  const coopId = coop.id;

  await db.insert(s.coopMember).values([
    { userId: "seed-admin", coopId, role: "admin" },
    { userId: "seed-courier", coopId, role: "courier" },
    { userId: "seed-courier-2", coopId, role: "courier" },
  ]);
  await db.insert(s.courierProfile).values([
    { userId: "seed-courier", coopId, vehicle: "bike" },
    { userId: "seed-courier-2", coopId, vehicle: "car" },
  ]);
  await db.insert(s.address).values({
    userId: "seed-customer",
    line1: "412 Alder St",
    line2: "Apt 3",
    city: "Oakland",
    state: "CA",
    postalCode: "94607",
    lat: 37.8044,
    lng: -122.2712,
    notes: "Gate code 4410. Leave at the door.",
  });

  async function addRestaurant(input: {
    name: string;
    slug: string;
    cuisine: string;
    line1: string;
    lat: number;
    lng: number;
    isOpen?: boolean;
    prepMinutes?: number;
    menu: {
      category: string;
      items: {
        name: string;
        description?: string;
        priceCents: number;
        isAvailable?: boolean;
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
        city: "Oakland",
        state: "CA",
        postalCode: "94607",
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
            isAvailable: item.isAvailable ?? true,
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
    line1: "88 Marsh Ave",
    lat: 37.8151,
    lng: -122.2585,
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
            isAvailable: false,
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

  await addRestaurant({
    name: "Green Bowl",
    slug: "green-bowl",
    cuisine: "Salads and grain bowls",
    line1: "20 Fenn Ave",
    lat: 37.8099,
    lng: -122.2651,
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
  await addRestaurant({
    name: "Noodle Bar 9",
    slug: "noodle-bar-9",
    cuisine: "Noodles and dumplings",
    line1: "9 Canal St",
    lat: 37.7989,
    lng: -122.2743,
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
    line1: "301 Grove St",
    lat: 37.8072,
    lng: -122.2801,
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

  console.log("Seeded. Sign in with any of these emails:");
  console.log("  admin@opendash.test  (co-op admin)");
  console.log("  luna@opendash.test   (restaurant staff, Luna's Kitchen)");
  console.log("  sam@opendash.test    (courier)");
  console.log("  alex@opendash.test   (courier)");
  console.log("  dana@opendash.test   (customer)");
  process.exit(0);
}

void main();
