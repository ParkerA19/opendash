import { expoClient } from "@better-auth/expo/client";
import { emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { slotStorage } from "./accounts";
import { getBaseUrl } from "./base-url";

/**
 * Sessions are kept per account (see accounts.ts), so this client always
 * talks as whichever account is active. Don't use `useSession` from it: ask
 * the server with `me.get` instead, which follows account switches.
 */
export const authClient = createAuthClient({
  baseURL: getBaseUrl(),
  plugins: [
    emailOTPClient(),
    expoClient({
      scheme: "opendash",
      storagePrefix: "opendash",
      storage: slotStorage,
    }),
  ],
});
