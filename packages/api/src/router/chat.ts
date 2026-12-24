import type { TRPCRouterRecord } from "@trpc/server";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { and, asc, eq, gte, isNull } from "@opendash/db";
import { message, order } from "@opendash/db/schema";

import type { Db } from "../lib/db";
import { protectedProcedure } from "../trpc";

/**
 * Plain text between a customer and the driver bringing their order. It
 * opens when a driver accepts and closes when the delivery ends.
 */
async function load(db: Db, orderId: string, me: string) {
  const o = await db.query.order.findFirst({
    where: eq(order.id, orderId),
    with: { delivery: { with: { courier: true } } },
  });
  if (!o) throw new TRPCError({ code: "NOT_FOUND" });
  const role =
    o.customerId === me
      ? ("customer" as const)
      : o.delivery?.courierId === me
        ? ("courier" as const)
        : null;
  if (!role) throw new TRPCError({ code: "NOT_FOUND" });
  const open =
    o.delivery?.status === "claimed" || o.delivery?.status === "picked_up";
  // A driver only sees what was said since they took the delivery, never the
  // chat a driver before them had.
  const visible = and(
    eq(message.orderId, o.id),
    role === "courier" && o.delivery?.claimedAt
      ? gte(message.createdAt, o.delivery.claimedAt)
      : undefined,
  );
  return { o, role, open, visible };
}

export const chatRouter = {
  thread: protectedProcedure
    .input(z.object({ orderId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      const { o, role, open, visible } = await load(ctx.db, input.orderId, me);
      const other = role === "customer" ? "courier" : "customer";
      // Opening the thread marks the other person's messages as read.
      await ctx.db
        .update(message)
        .set({ readAt: new Date() })
        .where(
          and(visible, eq(message.senderRole, other), isNull(message.readAt)),
        );
      const rows = await ctx.db.query.message.findMany({
        where: visible,
        orderBy: asc(message.createdAt),
      });
      return {
        open,
        role,
        orderNumber: o.number,
        otherName:
          role === "customer"
            ? (o.delivery?.courier?.name.split(" ")[0] ?? "Your driver")
            : (o.customerName.split(" ")[0] ?? "Customer"),
        messages: rows.map((m) => ({
          id: m.id,
          body: m.body,
          mine: m.senderRole === role,
          createdAt: m.createdAt,
        })),
      };
    }),

  send: protectedProcedure
    .input(
      z.object({
        orderId: z.uuid(),
        body: z.string().trim().min(1).max(500),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      const { o, role, open } = await load(ctx.db, input.orderId, me);
      if (!open) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "This chat is closed.",
        });
      }
      await ctx.db.insert(message).values({
        orderId: o.id,
        senderId: me,
        senderRole: role,
        body: input.body,
      });
      return { ok: true };
    }),
} satisfies TRPCRouterRecord;
