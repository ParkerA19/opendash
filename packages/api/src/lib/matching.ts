import { TRPCError } from "@trpc/server";

import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  notInArray,
  or,
  sql,
} from "@opendash/db";
import {
  coop,
  coopMember,
  courierProfile,
  delivery,
  deliveryOffer,
  order,
} from "@opendash/db/schema";
import { straightLineMiles } from "@opendash/validators";

import type { Db, DbOrTx, Tx } from "./db";
import { brokeUnique } from "./errors";
import { assignCourierLedger, moveDelivery } from "./flow";
import { driverPaused, isSuspended, suspendedDrivers } from "./standing";

/**
 * The app checks in every few seconds while it is open, with or without
 * location access. A driver not heard from for this long has closed it or
 * lost signal, so an offer would only run out on them.
 */
const DRIVER_SEEN_MS = 2 * 60 * 1000;

/** Whether a driver is online and their phone is still checking in. */
export function isOnline(p: { state: string; lastSeenAt: Date | null }) {
  return (
    p.state !== "offline" &&
    p.lastSeenAt != null &&
    Date.now() - p.lastSeenAt.getTime() <= DRIVER_SEEN_MS
  );
}

/**
 * Finding a driver. Each delivery is offered to one driver at a time,
 * closest first, each with a short time to answer. After a while every
 * online driver can also see it and take it.
 *
 * This runs every few seconds in the background (see tick.ts) and whenever a
 * driver's, customer's or kitchen's screen refreshes. It is safe to run often
 * and from several places at once.
 */
export async function advanceMatching(db: Db, coopId: string) {
  const settings = await db.query.coop.findFirst({
    where: eq(coop.id, coopId),
  });
  if (!settings) return;
  const now = new Date();

  await db
    .update(deliveryOffer)
    .set({ status: "expired", respondedAt: now })
    .where(
      and(
        eq(deliveryOffer.status, "pending"),
        lte(deliveryOffer.expiresAt, now),
      ),
    );

  const anyOpen = await db.query.delivery.findFirst({
    where: and(eq(delivery.coopId, coopId), eq(delivery.status, "open")),
    columns: { id: true },
  });
  if (!anyOpen) return;

  await db.transaction(async (tx) => {
    // One run at a time per operator, or two could offer the same driver
    // different deliveries at once. Released when the transaction ends.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`matching:${coopId}`}))`,
    );
    const waiting = await tx
      .select()
      .from(delivery)
      .where(
        and(
          eq(delivery.coopId, coopId),
          eq(delivery.status, "open"),
          or(isNull(delivery.matchFrom), lte(delivery.matchFrom, now)),
        ),
      )
      .orderBy(asc(delivery.createdAt))
      .for("update", { skipLocked: true });
    if (waiting.length === 0) return;

    const [couriers, offers, pendingAnywhere] = await Promise.all([
      tx.query.courierProfile.findMany({
        where: and(
          eq(courierProfile.coopId, coopId),
          eq(courierProfile.state, "available"),
          gte(
            courierProfile.lastSeenAt,
            new Date(now.getTime() - DRIVER_SEEN_MS),
          ),
          notInArray(courierProfile.userId, suspendedDrivers(tx, coopId)),
        ),
      }),
      tx.query.deliveryOffer.findMany({
        where: inArray(
          deliveryOffer.deliveryId,
          waiting.map((d) => d.id),
        ),
      }),
      tx.query.deliveryOffer.findMany({
        where: eq(deliveryOffer.status, "pending"),
      }),
    ]);
    const holdingAnOffer = new Set(pendingAnywhere.map((o) => o.courierId));

    for (const job of waiting) {
      const mine = offers.filter((o) => o.deliveryId === job.id);
      if (mine.some((o) => o.status === "pending")) continue;
      const asked = new Set(mine.map((o) => o.courierId));

      const next = couriers
        .filter(
          (c) =>
            !asked.has(c.userId) &&
            !holdingAnOffer.has(c.userId) &&
            (c.maxTripMiles == null ||
              job.tripMiles == null ||
              job.tripMiles <= c.maxTripMiles),
        )
        .map((c) => ({
          courier: c,
          miles: straightLineMiles(
            { lat: c.lastLat, lng: c.lastLng },
            { lat: job.pickupLat, lng: job.pickupLng },
          ),
        }))
        .sort(
          (a, b) =>
            (a.miles ?? Infinity) - (b.miles ?? Infinity) ||
            (b.courier.lastSeenAt?.getTime() ?? 0) -
              (a.courier.lastSeenAt?.getTime() ?? 0),
        )[0];

      if (next) {
        await tx.insert(deliveryOffer).values({
          deliveryId: job.id,
          courierId: next.courier.userId,
          expiresAt: new Date(now.getTime() + settings.offerSeconds * 1000),
        });
        holdingAnOffer.add(next.courier.userId);
      } else if (
        couriers.every((c) => asked.has(c.userId)) &&
        (job.openToAllAt == null || job.openToAllAt > now)
      ) {
        // Everyone online has been asked, so stop waiting to open it up.
        await tx
          .update(delivery)
          .set({ openToAllAt: now })
          .where(eq(delivery.id, job.id));
      }
    }
  });
}

export function activeDelivery(db: DbOrTx, courierId: string) {
  return db.query.delivery.findFirst({
    where: and(
      eq(delivery.courierId, courierId),
      inArray(delivery.status, ["claimed", "picked_up"]),
    ),
    with: {
      order: { with: { items: { with: { options: true } } } },
    },
  });
}

/** Gives an open delivery to a driver and closes any offers still out. */
export async function claimDelivery(
  tx: Tx,
  input: {
    deliveryId: string;
    courierId: string;
    actorId: string;
    note?: string;
  },
) {
  const alreadyBusy = () =>
    new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        input.actorId === input.courierId
          ? "Finish your current delivery first."
          : "That driver is already on a delivery.",
    });
  if (await activeDelivery(tx, input.courierId)) throw alreadyBusy();
  // Held, so the operator can't suspend them halfway through.
  await tx
    .select({ id: coopMember.id })
    .from(coopMember)
    .where(eq(coopMember.userId, input.courierId))
    .for("share");
  if (await isSuspended(tx, input.courierId)) {
    if (input.actorId === input.courierId) {
      const job = await tx.query.delivery.findFirst({
        where: eq(delivery.id, input.deliveryId),
      });
      if (job) throw await driverPaused(tx, job.coopId);
    }
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "That driver is suspended. Reinstate them first.",
    });
  }
  const now = new Date();
  const job = await moveDelivery(tx, {
    deliveryId: input.deliveryId,
    to: "claimed",
    from: ["open"],
    actorId: input.actorId,
    note: input.note,
    set: { courierId: input.courierId, claimedAt: now },
  }).catch((error: unknown) => {
    // Two accepts at the same moment both pass the check above. The database
    // only lets one of them through.
    if (brokeUnique(error, "delivery_one_active_per_courier")) {
      throw alreadyBusy();
    }
    throw error;
  });
  await tx
    .update(deliveryOffer)
    .set({ status: "expired", respondedAt: now })
    .where(
      and(
        eq(deliveryOffer.deliveryId, job.id),
        eq(deliveryOffer.status, "pending"),
      ),
    );
  if (job.orderId) {
    await assignCourierLedger(tx, job.orderId, input.courierId);
    const o = await tx.query.order.findFirst({
      where: eq(order.id, job.orderId),
      with: { coop: true },
    });
    // When the kitchen waits for a driver, its clock starts now.
    if (o?.coop.cookAfterMatch && o.readyInMinutes && o.status === "accepted") {
      await tx
        .update(order)
        .set({
          estimatedReadyAt: new Date(
            now.getTime() + o.readyInMinutes * 60 * 1000,
          ),
        })
        .where(eq(order.id, o.id));
    }
  }
  await tx
    .update(courierProfile)
    .set({ state: "busy", lastSeenAt: now })
    .where(eq(courierProfile.userId, input.courierId));
  return job;
}
