import { runTick } from "@opendash/api";
import { db } from "@opendash/db/client";

const EVERY_MS = 10_000;

const globalForTick = globalThis as unknown as {
  opendashTick?: ReturnType<typeof setInterval>;
};

/**
 * Keeps orders moving when nobody has a screen open: offers deliveries to the
 * next driver and cancels orders a restaurant never answered. Several servers
 * can do this at the same time.
 */
export function startTicking() {
  if (globalForTick.opendashTick) return;
  let running = false;
  globalForTick.opendashTick = setInterval(() => {
    if (running) return;
    running = true;
    runTick(db)
      .catch((error: unknown) => console.error("Background tick failed", error))
      .finally(() => {
        running = false;
      });
  }, EVERY_MS);
}
