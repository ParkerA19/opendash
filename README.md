# OpenDash

Open source food delivery software that the people doing the work can own. The goal is a delivery app a local worker co-op can run at cost, with no platform taking a cut off the top.

The first launch city is New York. The website and the phone app both cover the launch screens for customers, drivers, restaurants and the operator. Payments, maps, push notifications and emailed sign-in codes still run on local stand-ins.

## Stack

A [Turborepo](https://turborepo.com) monorepo using pnpm and TypeScript, started from [create-t3-turbo](https://github.com/t3-oss/create-t3-turbo).

```text
apps
  ├─ expo             Phone app (Expo, React Native, NativeWind)
  └─ nextjs           Web app (Next.js, Tailwind CSS)
packages
  ├─ api              tRPC router
  ├─ auth             Authentication with Better Auth
  ├─ db               Drizzle schema and database client
  ├─ ui               Shared UI components (shadcn/ui)
  └─ validators       Shared Zod schemas
tooling               Shared ESLint, Prettier, Tailwind and TypeScript config
```

Packages use the `@opendash` scope, for example `@opendash/api`.

## Getting started

Requires Node 22.21 or newer and pnpm 10.19 or newer (see `package.json#engines`).

```bash
pnpm i
cp .env.example .env
createdb opendash_dev        # a local Postgres database
pnpm db:push                 # create the tables
pnpm db:seed                 # one co-op, four restaurants, five test people
pnpm -F @opendash/nextjs dev # the website, on http://localhost:3000
```

`POSTGRES_URL` in `.env` points at the database, as shown in `.env.example`.

### Signing in while developing

Sign-in is a one-time code sent by email. No email service is connected yet,
so in development the code is printed in the website's server log, and
`AUTH_DEV_OTP` in `.env` fixes it to one value. The seed creates these people:

| Email                                        | Role                                |
| -------------------------------------------- | ----------------------------------- |
| `dana@opendash.test`                         | Customer                            |
| `luna@opendash.test`                         | Restaurant staff at Luna's Kitchen  |
| `sam@opendash.test`                          | Courier with a week of deliveries   |
| `alex@opendash.test`                         | Courier                             |
| `priya@opendash.test`                        | Courier in the middle of a delivery |
| `maya@opendash.test`, `jordan@opendash.test` | More customers                      |
| `admin@opendash.test`                        | Co-op admin                         |

Any other email address signs in as a new customer.

### The phone app

One app serves customers, couriers and restaurants. When you sign in you choose
what you are signing in as (order food, deliver, or run a restaurant) and that
account only ever shows that experience. You can add more accounts, with the
same email or different ones, and switch between them from the round button at
the top right. Delivering and running a restaurant need an email the co-op has
invited; anyone can order.

The website asks the same question at sign-in. Delivering is app-only, and
co-op admin is website-only.

The app in `apps/expo` talks to the website's server, so start the website
first.

```bash
cd apps/expo
pnpm ios   # builds and opens the app in the iOS simulator
```

### What is where

One phone app and one website. You choose what you are signing in as, and that
account only shows that experience.

- Customers (website and app): restaurants with search and filters, menu, cart,
  checkout, order tracking with chat, receipt, account and saved addresses.
- Drivers (app): go online, delivery offers with pay and tip shown up front,
  pickup and drop-off steps, chat, earnings and pay statements, driving
  preferences.
- Restaurants (website `/kitchen` and app): order board, menu and choices,
  sales, restaurant page and hours, staff.
- Operator (website `/admin`): live orders, money, and setup for pay rates,
  fees, offer timings, restaurants and drivers.

### How the money works

- The customer is quoted a fixed delivery price at checkout. Their card is held
  for that total and only charged when the food arrives.
- Driver pay is `(handling minutes + trip minutes) x per-minute rate + miles x
per-mile rate`, and never less than the hourly minimum for the time from
  accepting to drop-off. The fixed price leaves room for that minimum.
- The customer is charged what the driver actually earned, so the rest of the
  delivery price is never charged. The driver keeps the whole tip.
- The only fee is the card processing cost. Restaurants keep the full menu
  price.
- Orders are offered to one driver at a time, closest first, then opened to
  every driver nearby. If nobody takes it, the customer can keep waiting or
  cancel and pay nothing.
- A restaurant that has not answered after 8 minutes is flagged to the customer
  and the operator. After 16 the order is cancelled and refunded.

The website server does this every 10 seconds on its own, even with no screen
open (`apps/nextjs/src/ticker.ts`). On hosting that sleeps between visits, set
`CRON_SECRET` and have a scheduler call `GET /api/tick` instead.

Opening hours and "today" follow New York time (`TIME_ZONE` in
`packages/validators`). Luna's Kitchen has no hours in the sample data, so
there is always somewhere to order from.

Every rate and timing above is a setting on `/admin/setup`. The maths lives in
`packages/validators/src/index.ts` and `packages/api/src/lib/`.

Payments run through a test provider that approves every charge and moves no
money. See `packages/api/src/lib/payments.ts`.

### Maps and tracking

- The driver's delivery screen shows an Apple map with the route to the next
  stop and an estimate. "Start navigation" hands off to Apple or Google Maps
  for turn-by-turn. The route comes from MapKit through a small local module,
  `apps/expo/modules/route-directions`.
- While a driver is on a delivery the app sends their position every few
  seconds, including while Maps is in front, and stops when the delivery ends.
  While they are only online it is read just while the app is open. See
  `apps/expo/src/utils/tracking.ts`.
- The customer sees the driver on a live map in the app and on the website. The
  website draws a straight dashed line, not a route
  (`apps/nextjs/src/components/trip-map.tsx`).
- The website's map pictures come from OpenStreetMap's public tile server by
  default. That server is not meant for a busy site, so a production deployment
  should set `NEXT_PUBLIC_MAP_TILES_URL` to its own tile provider and add any
  credit that provider asks for. Tile requests carry tile numbers and no names
  or addresses, but the tile server does see the visitor's IP address and which
  part of the city they are looking at.

### Addresses and the delivery area

- The phone app looks addresses up with the phone's own geocoder (Apple's on
  iOS), which needs no key.
- The website has no lookup by default. Set `GEOCODER_URL` to a
  Nominatim-compatible server you run and new addresses are placed exactly.
  There is no public default on purpose: it would send customers' addresses to
  an outside company.
- Without either, an address is placed at the middle of its ZIP code and marked
  as approximate. The ZIP code points in `packages/api/src/lib/zips.ts` come
  from the U.S. Census Bureau.
- "Farthest delivery" on `/admin/setup` sets how far a restaurant delivers (5
  miles to start with), and addresses outside New York City are refused.

Adding a native package means regenerating and rebuilding the iOS app:
`pnpm exec expo prebuild --platform ios`, then `pod install` in
`apps/expo/ios`, then build.

### Not wired up yet

These need outside accounts: real cards and payouts (Stripe), emailed sign-in
codes, and push notifications (Apple developer account).

### Checks

```bash
pnpm typecheck
pnpm lint
pnpm -F @opendash/api test   # runs an order end to end against the seeded database
```

## License

Copyright (C) 2026 OpenDash contributors.

OpenDash is free software, licensed under the [GNU Affero General Public License v3.0](./LICENSE). You can use, change and share it. If you run a modified version as a service that other people use, you must make your modified source code available to them under the same license.

OpenDash was started from the create-t3-turbo template, which is MIT licensed. See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
