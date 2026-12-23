import { TRPCError } from "@trpc/server";

import { and, eq, isNull, sql } from "@opendash/db";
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
      await db
        .insert(restaurantStaff)
        .values({ userId: user.id, restaurantId: inv.restaurantId })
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

export async function getRoles(db: DbOrTx, userId: string) {
  const [memberships, courier, staff] = await Promise.all([
    db.query.coopMember.findMany({
      where: and(
        eq(coopMember.userId, userId),
        eq(coopMember.status, "active"),
      ),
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
    .filter((m) => m.role === "admin")
    .map((m) => ({ coopId: m.coopId, coopName: m.coop.name }));
  const isActiveCourier = memberships.some(
    (m) => m.role === "courier" && m.coopId === courier?.coopId,
  );

  return {
    adminOf,
    courier:
      courier && isActiveCourier
        ? {
            coopId: courier.coopId,
            coopName: courier.coop.name,
            vehicle: courier.vehicle,
            state: courier.state,
          }
        : null,
    restaurants: staff.map((s) => ({
      id: s.restaurantId,
      name: s.restaurant.name,
      slug: s.restaurant.slug,
      coopId: s.restaurant.coopId,
    })),
  };
}

export type Roles = Awaited<ReturnType<typeof getRoles>>;

export function requireAdminCoop(roles: Roles): string {
  const first = roles.adminOf[0];
  if (!first) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only a co-op admin can do this.",
    });
  }
  return first.coopId;
}

export function requireCourier(roles: Roles) {
  if (!roles.courier) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only a courier can do this.",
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
