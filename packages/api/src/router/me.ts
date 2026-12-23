import type { TRPCRouterRecord } from "@trpc/server";
import { z } from "zod/v4";

import { desc, eq } from "@opendash/db";
import { address, order, user } from "@opendash/db/schema";

import { applyInvites, getRoles } from "../lib/access";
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
} satisfies TRPCRouterRecord;
