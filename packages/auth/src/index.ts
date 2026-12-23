import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { expo } from "@better-auth/expo";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { emailOTP } from "better-auth/plugins";

import { db } from "@opendash/db/client";

export function initAuth<
  TExtraPlugins extends BetterAuthPlugin[] = [],
>(options: {
  baseUrl: string;
  secret: string | undefined;
  /**
   * Development only: a fixed sign-in code, so the app can be tried without
   * an email service. Ignored when NODE_ENV is "production".
   */
  devOtp?: string;
  /** Delivers the sign-in code. Defaults to printing it in the server log. */
  sendOtp?: (input: { email: string; otp: string }) => Promise<void>;
  extraPlugins?: TExtraPlugins;
}) {
  // eslint-disable-next-line no-restricted-properties
  const isProduction = process.env.NODE_ENV === "production";
  const devOtp = isProduction ? undefined : options.devOtp;

  const config = {
    database: drizzleAdapter(db, {
      provider: "pg",
    }),
    baseURL: options.baseUrl,
    secret: options.secret,
    user: {
      additionalFields: {
        phone: { type: "string", required: false },
      },
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 10 * 60,
        ...(devOtp ? { generateOTP: () => devOtp } : {}),
        async sendVerificationOTP({ email, otp }) {
          if (options.sendOtp) {
            await options.sendOtp({ email, otp });
            return;
          }
          if (isProduction) {
            throw new Error(
              "No email service is configured to send sign-in codes.",
            );
          }
          console.log(`[auth] Sign-in code for ${email}: ${otp}`);
        },
      }),
      expo(),
      ...(options.extraPlugins ?? []),
    ],
    trustedOrigins: ["opendash://", "exp://"],
    onAPIError: {
      onError(error, ctx) {
        console.error("BETTER AUTH API ERROR", error, ctx);
      },
    },
  } satisfies BetterAuthOptions;

  return betterAuth(config);
}

export type Auth = ReturnType<typeof initAuth>;
export type Session = Auth["$Infer"]["Session"];
