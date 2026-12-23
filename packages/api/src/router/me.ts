import type { TRPCRouterRecord } from "@trpc/server";
import { z } from "zod/v4";

import { eq } from "@opendash/db";
import { user } from "@opendash/db/schema";

import { applyInvites, getRoles } from "../lib/access";
import { publicProcedure, roleProcedure } from "../trpc";

export const meRouter = {
  /** The signed-in person and what they are allowed to do, or null. */
  get: publicProcedure.query(async ({ ctx }) => {
    if (!ctx.session?.user) return null;
    await applyInvites(ctx.db, ctx.session.user);
    const [roles, row] = await Promise.all([
      getRoles(ctx.db, ctx.session.user.id),
      ctx.db.query.user.findFirst({ where: eq(user.id, ctx.session.user.id) }),
    ]);
    return {
      id: ctx.session.user.id,
      email: ctx.session.user.email,
      name: row?.name ?? "",
      phone: row?.phone ?? null,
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
