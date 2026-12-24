import { createHash, timingSafeEqual } from "node:crypto";

import { runTick } from "@opendash/api";
import { db } from "@opendash/db/client";

import { env } from "~/env";

export const dynamic = "force-dynamic";

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Without a secret this only answers in development. */
function allowed(req: Request) {
  if (!env.CRON_SECRET) return env.NODE_ENV !== "production";
  return timingSafeEqual(
    digest(req.headers.get("authorization") ?? ""),
    digest(`Bearer ${env.CRON_SECRET}`),
  );
}

/** Runs one background round, for a scheduler to call. See ticker.ts. */
export async function GET(req: Request) {
  if (!allowed(req)) return new Response("Not allowed", { status: 401 });
  await runTick(db);
  return Response.json({ ok: true });
}
