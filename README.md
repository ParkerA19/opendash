# OpenDash

Open source food delivery software that the people doing the work can own. The goal is a delivery app a local worker co-op can run at cost, with no platform taking a cut off the top.

This project is at the planning stage. The code here is the starter template with no delivery features yet.

## Stack

A [Turborepo](https://turborepo.com) monorepo using pnpm and TypeScript, started from [create-t3-turbo](https://github.com/t3-oss/create-t3-turbo).

```text
apps
  ├─ expo             Phone app (Expo, React Native, NativeWind)
  ├─ nextjs           Web app (Next.js, Tailwind CSS)
  └─ tanstack-start   Alternative web app (TanStack Start)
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
pnpm dev
```

The project needs a Postgres database. For local development:

```bash
createdb opendash_dev
pnpm -F @opendash/db push
```

Set `POSTGRES_URL` in `.env` to point at it, as shown in `.env.example`.

## License

Copyright (C) 2026 OpenDash contributors.

OpenDash is free software, licensed under the [GNU Affero General Public License v3.0](./LICENSE). You can use, change and share it. If you run a modified version as a service that other people use, you must make your modified source code available to them under the same license.

OpenDash was started from the create-t3-turbo template, which is MIT licensed. See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
