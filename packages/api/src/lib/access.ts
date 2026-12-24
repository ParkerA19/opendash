import { TRPCError } from "@trpc/server";

import { and, asc, eq, isNull, sql } from "@opendash/db";
import {
  coopMember,
  courierProfile,
  invite,
  restaurantStaff,
} from "@opendash/db/schema";

import type { DbOrTx } from "./db";

/**
 * Turns pending invites for this email into real roles. Called whenever we
 * load a person's roles, so an invited person gets access the first time they
 * sign in.
 */
export async function applyInvites(
  db: DbOrTx,
  user: { id: string; email: string },
) {
  const pending = await db
    .select()
    .from(invite)
    .where(
      and(
        eq(sql`lower(${invite.email})`, user.email.toLowerCase()),
        isNull(invite.acceptedAt),
      ),
    );

  for (const inv of pending) {
    if (inv.role === "restaurant_staff" && inv.restaurantId) {
      // The first person in, whom the operator invited, runs the restaurant.
      const owner = await db.query.restaurantStaff.findFirst({
        where: and(
          eq(restaurantStaff.restaurantId, inv.restaurantId),
          eq(restaurantStaff.role, "owner"),
        ),
      });
      await db
        .insert(restaurantStaff)
        .values({
          userId: user.id,
          restaurantId: inv.restaurantId,
          role: owner ? "staff" : "owner",
        })
        .onConflictDoNothing();
    } else if (inv.role === "courier") {
      await db
        .insert(coopMember)
        .values({ userId: user.id, coopId: inv.coopId, role: "courier" })
        .onConflictDoNothing();
      await db
        .insert(courierProfile)
        .values({
          userId: user.id,
          coopId: inv.coopId,
          vehicle: inv.vehicle ?? "bike",
        })
        .onConflictDoNothing();
    } else if (inv.role === "admin") {
      await db
        .insert(coopMember)
        .values({ userId: user.id, coopId: inv.coopId, role: "admin" })
        .onConflictDoNothing();
    }
    await db
      .update(invite)
      .set({ acceptedAt: new Date() })
      .where(eq(invite.id, inv.id));
  }
}

/**
 * Takes someone off every restaurant they work for, for when they delete
 * their account. Where that leaves staff without an owner, whoever has been
 * there longest becomes the owner, so somebody can still manage the rest.
 */
export async function leaveRestaurants(db: DbOrTx, userId: string) {
  const left = await db
    .delete(restaurantStaff)
    .where(eq(restaurantStaff.userId, userId))
    .returning();
  for (const { restaurantId } of left.filter((s) => s.role === "owner")) {
    const rest = await db.query.restaurantStaff.findMany({
      where: eq(restaurantStaff.restaurantId, restaurantId),
      orderBy: asc(restaurantStaff.createdAt),
    });
    const next = rest[0];
    if (next && !rest.some((s) => s.role === "owner")) {
      await db
        .update(restaurantStaff)
        .set({ role: "owner" })
        .where(eq(restaurantStaff.id, next.id));
    }
  }
}

export async function getRoles(db: DbOrTx, userId: string) {
  const [memberships, courier, staff] = await Promise.all([
    db.query.coopMember.findMany({
      where: eq(coopMember.userId, userId),
      with: { coop: true },
    }),
    db.query.courierProfile.findFirst({
      where: eq(courierProfile.userId, userId),
      with: { coop: true },
    }),
    db.query.restaurantStaff.findMany({
      where: eq(restaurantStaff.userId, userId),
      with: { restaurant: true },
    }),
  ]);

  const adminOf = memberships
    .filter((m) => m.role === "admin" && m.status === "active")
    .map((m) => ({ coopId: m.coopId, coopName: m.coop.name }));
  const driving = memberships.find(
    (m) => m.role === "courier" && m.coopId === courier?.coopId,
  );

  return {
    adminOf,
    courier:
      courier && driving
        ? {
            coopId: courier.coopId,
            coopName: courier.coop.name,
            vehicle: courier.vehicle,
            state: courier.state,
            /** Suspended: no new deliveries, but the rest of the app works. */
            paused: driving.status === "suspended",
          }
        : null,
    // One the operator took off OpenDash no longer has any screens.
    restaurants: staff
      .filter((s) => !s.restaurant.removedAt)
      .map((s) => ({
        id: s.restaurantId,
        name: s.restaurant.name,
        slug: s.restaurant.slug,
        coopId: s.restaurant.coopId,
        role: s.role,
      })),
  };
}

export type Roles = Awaited<ReturnType<typeof getRoles>>;

export function requireAdminCoop(roles: Roles): string {
  const first = roles.adminOf[0];
  if (!first) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only the operator can do this.",
    });
  }
  return first.coopId;
}

export function requireCourier(roles: Roles) {
  if (!roles.courier) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only a driver can do this.",
    });
  }
  return roles.courier;
}

export function requireStaff(roles: Roles, restaurantId: string) {
  const found = roles.restaurants.find((r) => r.id === restaurantId);
  if (!found) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You don't manage this restaurant.",
    });
  }
  return found;
}
