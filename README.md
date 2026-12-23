# OpenDash

Open source food delivery software that the people doing the work can own. The goal is a delivery app a local worker co-op can run at cost, with no platform taking a cut off the top.

This project is at the planning stage. The code here is the starter template with no delivery features yet.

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

- Customers order on the website: `/`, `/r/[slug]`, `/checkout`, `/orders`.
- Restaurant staff use `/kitchen` (orders) and `/kitchen/menu`.
- Co-op admins use `/admin` (live orders) and `/admin/setup` (fees, restaurants, couriers).
- Couriers use the phone app.

Payments run through a test provider that approves every charge and moves no
money. See `packages/api/src/lib/payments.ts`.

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
