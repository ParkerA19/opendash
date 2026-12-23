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

The database and auth steps need a Postgres database, which is not set up yet.

## License

MIT. See [LICENSE](./LICENSE).
