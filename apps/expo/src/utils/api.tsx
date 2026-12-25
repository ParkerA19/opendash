import { QueryCache, QueryClient } from "@tanstack/react-query";
import {
  createTRPCClient,
  httpBatchLink,
  loggerLink,
  TRPCClientError,
} from "@trpc/client";
import { createTRPCOptionsProxy } from "@trpc/tanstack-react-query";
import superjson from "superjson";

import type { AppRouter } from "@opendash/api";

import { accounts } from "./accounts";
import { authClient } from "./auth";
import { getBaseUrl } from "./base-url";

function isSignedOutError(error: unknown) {
  return (
    error instanceof TRPCClientError &&
    (error.data as { code?: string } | undefined)?.code === "UNAUTHORIZED"
  );
}

export const queryClient = new QueryClient({
  // The phone can hold a session the server no longer accepts (expired, or
  // revoked). When the server says so, drop it so the app returns to sign-in
  // instead of polling with a dead session.
  queryCache: new QueryCache({
    onError(error) {
      if (isSignedOutError(error)) signOut();
    },
  }),
  defaultOptions: {
    queries: {
      retry: (count, error) => !isSignedOutError(error) && count < 2,
    },
  },
});

/**
 * A set of typesafe hooks for consuming your API.
 */
export const trpc = createTRPCOptionsProxy<AppRouter>({
  client: createTRPCClient({
    links: [
      loggerLink({
        enabled: (opts) =>
          process.env.NODE_ENV === "development" ||
          (opts.direction === "down" && opts.result instanceof Error),
        colorMode: "none",
        // Failed requests are shown in the screens themselves, so keep them
        // out of the red error overlay.
        console: { log: console.log, error: console.log },
      }),
      httpBatchLink({
        transformer: superjson,
        url: `${getBaseUrl()}/api/trpc`,
        headers() {
          const headers = new Map<string, string>();
          headers.set("x-trpc-source", "expo-react");

          const cookies = authClient.getCookie();
          if (cookies) {
            headers.set("Cookie", cookies);
          }
          return headers;
        },
      }),
    ],
  }),
  queryClient,
});

/**
 * Work that has to reach the server as the current account, such as an order
 * marked ready that is still in its few seconds of undo.
 */
export const beforeLeaving = new Set<() => Promise<unknown>>();

async function finishWork() {
  if (beforeLeaving.size === 0) return;
  await Promise.race([
    Promise.allSettled([...beforeLeaving].map((finish) => finish())),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
}

/**
 * Signs the active account out and takes it off this phone. The app then
 * shows the next account, or the welcome screen when none is left.
 */
let signingOut = false;
export function signOut() {
  const account = accounts.active;
  if (signingOut || !account) return;
  signingOut = true;
  void finishWork()
    .then(() => authClient.signOut())
    .catch(() => undefined)
    .then(() => {
      accounts.remove(account.slot);
      queryClient.clear();
      signingOut = false;
    });
}

/** Swaps the whole app over to another account already on this phone. */
export async function switchAccount(slot: string) {
  await finishWork();
  accounts.switchTo(slot);
  queryClient.clear();
}

export type { RouterInputs, RouterOutputs } from "@opendash/api";
