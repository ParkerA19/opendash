import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

if (!process.env.POSTGRES_URL) {
  throw new Error("Missing POSTGRES_URL");
}

// Reuse one connection pool across hot reloads in development.
const globalForDb = globalThis as unknown as {
  pgClient?: ReturnType<typeof postgres>;
};

// `prepare: false` keeps this compatible with Supabase's transaction pooler.
const client =
  globalForDb.pgClient ??
  postgres(process.env.POSTGRES_URL, { prepare: false });

if (process.env.NODE_ENV !== "production") globalForDb.pgClient = client;

export const db = drizzle({
  client,
  schema,
  casing: "snake_case",
});
