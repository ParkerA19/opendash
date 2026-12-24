import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { and, desc, eq, inArray, sql } from "@opendash/db";
import {
  account,
  address,
  coopMember,
  courierProfile,
  delivery,
  invite,
  message,
  order,
  orderProblem,
  orderRating,
  session,
  user,
} from "@opendash/db/schema";
import { AddressInput } from "@opendash/validators";

import { applyInvites, getRoles, leaveRestaurants } from "../lib/access";
import { locate, relocate, requireCityZip } from "../lib/places";
import { publicProcedure, roleProcedure } from "../trpc";

export const meRouter = {
  /** The signed-in person and what they are allowed to do, or null. */
  get: publicProcedure.query(async ({ ctx }) => {
    if (!ctx.session?.user) return null;
    await applyInvites(ctx.db, ctx.session.user);
    const me = ctx.session.user.id;
    const [roles, row, lastOrder, saved] = await Promise.all([
      getRoles(ctx.db, me),
      ctx.db.query.user.findFirst({ where: eq(user.id, me) }),
      ctx.db.query.order.findFirst({
        where: eq(order.customerId, me),
        orderBy: desc(order.createdAt),
      }),
      ctx.db.query.address.findFirst({
        where: eq(address.userId, me),
        orderBy: desc(address.createdAt),
      }),
    ]);
    // Where they last had food sent, to fill in checkout for them.
    const lastDropoff = lastOrder
      ? {
          line1: lastOrder.dropoffLine1,
          line2: lastOrder.dropoffLine2,
          city: lastOrder.dropoffCity,
          state: lastOrder.dropoffState,
          postalCode: lastOrder.dropoffPostalCode,
          notes: lastOrder.dropoffNotes,
        }
      : saved
        ? {
            line1: saved.line1,
            line2: saved.line2,
            city: saved.city,
            state: saved.state,
            postalCode: saved.postalCode,
            notes: saved.notes,
          }
        : null;
    return {
      id: ctx.session.user.id,
      email: ctx.session.user.email,
      name: row?.name ?? "",
      phone: row?.phone ?? null,
      lastDropoff,
      roles,
    };
  }),

  updateProfile: roleProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(80),
        phone: z.string().trim().min(7).max(20).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .update(user)
        .set({ name: input.name, phone: input.phone })
        .where(eq(user.id, ctx.session.user.id));
      return { ok: true };
    }),

  /** The customer's saved delivery addresses, newest first. */
  addresses: roleProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db.query.address.findMany({
      where: eq(address.userId, ctx.session.user.id),
      orderBy: desc(address.createdAt),
    });
    return rows.map((a) => ({
      id: a.id,
      label: a.label,
      line1: a.line1,
      line2: a.line2,
      city: a.city,
      state: a.state,
      postalCode: a.postalCode,
      notes: a.notes,
      /** The map position is missing or only the middle of the ZIP code. */
      approximate: a.approximate || a.lat == null,
    }));
  }),

  saveAddress: roleProcedure
    .input(
      AddressInput.extend({
        id: z.uuid().optional(),
        label: z.string().trim().max(30).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...values } = input;
      requireCityZip(values.postalCode);
      if (id) {
        const current = await ctx.db.query.address.findFirst({
          where: and(
            eq(address.id, id),
            eq(address.userId, ctx.session.user.id),
          ),
        });
        if (!current) throw new TRPCError({ code: "NOT_FOUND" });
        await ctx.db
          .update(address)
          .set({
            ...values,
            line2: values.line2 ?? null,
            notes: values.notes ?? null,
            label: values.label ?? null,
            ...(await relocate(current, values)),
          })
          .where(eq(address.id, id));
        return { id };
      }
      const [created] = await ctx.db
        .insert(address)
        .values({
          ...values,
          ...(await locate(values)),
          userId: ctx.session.user.id,
        })
        .returning();
      return { id: created?.id };
    }),

  deleteAddress: roleProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .delete(address)
        .where(
          and(
            eq(address.id, input.id),
            eq(address.userId, ctx.session.user.id),
          ),
        );
      return { ok: true };
    }),

  /**
   * Deletes the account. Past orders have to stay for the restaurant's and
   * driver's records, so the person is removed from them: their name, email,
   * phone, addresses, messages, roles and sign-ins all go.
   */
  deleteAccount: roleProcedure.mutation(async ({ ctx }) => {
    const me = ctx.session.user.id;
    const [inProgress, onDelivery] = await Promise.all([
      ctx.db.query.order.findFirst({
        where: and(
          eq(order.customerId, me),
          inArray(order.status, ["placed", "accepted", "ready", "picked_up"]),
        ),
      }),
      ctx.db.query.delivery.findFirst({
        where: and(
          eq(delivery.courierId, me),
          inArray(delivery.status, ["claimed", "picked_up"]),
        ),
      }),
    ]);
    if (inProgress ?? onDelivery) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "You have an order in progress. Try again once it is done.",
      });
    }
    await ctx.db.transaction(async (tx) => {
      await tx.delete(address).where(eq(address.userId, me));
      await leaveRestaurants(tx, me);
      await tx
        .delete(invite)
        .where(
          eq(sql`lower(${invite.email})`, ctx.session.user.email.toLowerCase()),
        );
      await tx.delete(courierProfile).where(eq(courierProfile.userId, me));
      await tx.delete(coopMember).where(eq(coopMember.userId, me));
      await tx
        .update(order)
        .set({
          customerName: "Deleted account",
          customerPhone: null,
          dropoffLine1: "Address removed",
          dropoffLine2: null,
          dropoffNotes: null,
          dropoffLat: null,
          dropoffLng: null,
          note: null,
        })
        .where(eq(order.customerId, me));
      // The delivery has its own copy of who and where.
      await tx
        .update(delivery)
        .set({
          dropoffName: "Deleted account",
          dropoffPhone: null,
          dropoffLine1: "Address removed",
          dropoffLine2: null,
          dropoffNotes: null,
          dropoffLat: null,
          dropoffLng: null,
        })
        .where(
          inArray(
            delivery.orderId,
            tx
              .select({ id: order.id })
              .from(order)
              .where(eq(order.customerId, me)),
          ),
        );
      await tx
        .update(orderProblem)
        .set({ note: null })
        .where(
          inArray(
            orderProblem.orderId,
            tx
              .select({ id: order.id })
              .from(order)
              .where(eq(order.customerId, me)),
          ),
        );
      await tx
        .update(orderRating)
        .set({ foodNote: null, deliveryNote: null })
        .where(
          inArray(
            orderRating.orderId,
            tx
              .select({ id: order.id })
              .from(order)
              .where(eq(order.customerId, me)),
          ),
        );
      await tx
        .update(message)
        .set({ body: "Message removed" })
        .where(eq(message.senderId, me));
      await tx.delete(session).where(eq(session.userId, me));
      await tx.delete(account).where(eq(account.userId, me));
      await tx
        .update(user)
        .set({
          name: "Deleted account",
          email: `deleted-${crypto.randomUUID()}@deleted.invalid`,
          phone: null,
          image: null,
        })
        .where(eq(user.id, me));
    });
    return { ok: true };
  }),
} satisfies TRPCRouterRecord;
