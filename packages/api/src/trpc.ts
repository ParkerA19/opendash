import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { z, ZodError } from "zod/v4";

import type { Auth } from "@opendash/auth";
import { db } from "@opendash/db/client";

import { applyInvites, getRoles } from "./lib/access";
import { PriceChangedError } from "./lib/errors";

/**
 * The context every request gets: the database and, when the person is signed
 * in, their session.
 */
export const createTRPCContext = async (opts: {
  headers: Headers;
  auth: Auth;
}) => {
  const session = await opts.auth.api.getSession({
    headers: opts.headers,
  });
  return {
    session,
    db,
  };
};

type Context = Awaited<ReturnType<typeof createTRPCContext>>;

const t = initTRPC.context<Context>().create({
  transformer: superjson,
  errorFormatter: ({ shape, error }) => ({
    ...shape,
    data: {
      ...shape.data,
      zodError:
        error.cause instanceof ZodError
          ? z.flattenError(error.cause as ZodError<Record<string, unknown>>)
          : null,
      /** Set when an order was refused because it now costs more. */
      priceChanged: error.cause instanceof PriceChangedError,
    },
  }),
});

export const createTRPCRouter = t.router;
export const createCallerFactory = t.createCallerFactory;

/** Open to everyone, signed in or not. */
export const publicProcedure = t.procedure;

/** Signed-in people only. Guarantees `ctx.session.user`. */
export const protectedProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.session?.user) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Sign in to continue.",
    });
  }
  return next({
    ctx: {
      session: { ...ctx.session, user: ctx.session.user },
    },
  });
});

/**
 * Signed-in people, with their roles loaded: which co-op they administer,
 * whether they are a courier, and which restaurants they manage.
 */
export const roleProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  await applyInvites(ctx.db, ctx.session.user);
  const roles = await getRoles(ctx.db, ctx.session.user.id);
  return next({ ctx: { roles } });
});
