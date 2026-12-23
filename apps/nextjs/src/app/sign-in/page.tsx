"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";

import { authClient } from "~/auth/client";
import { Logo } from "~/components/header";
import { Button, Field, Input, Notice } from "~/components/ui";

function SignIn() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const nextParam = params.get("next");
  // Only ever return to a path on this site.
  const next =
    nextParam?.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/";

  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendCode() {
    setBusy(true);
    setError(null);
    const res = await authClient.emailOtp.sendVerificationOtp({
      email: email.trim(),
      type: "sign-in",
    });
    setBusy(false);
    if (res.error) {
      setError(res.error.message ?? "We couldn’t send a code. Try again.");
      return;
    }
    setStep("code");
  }

  async function verify() {
    setBusy(true);
    setError(null);
    const res = await authClient.signIn.emailOtp({
      email: email.trim(),
      otp: code.trim(),
    });
    setBusy(false);
    if (res.error) {
      setError("That code didn’t work. Check it, or send a new one.");
      return;
    }
    await queryClient.invalidateQueries();
    router.replace(next);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6 py-12">
      <Logo />
      <h1 className="mt-8 text-3xl font-bold">
        {step === "email" ? "Sign in" : "Enter your code"}
      </h1>
      <p className="text-muted-foreground mt-2 text-sm">
        {step === "email"
          ? "We email you a one-time code. There is no password to remember."
          : `We sent a 6-digit code to ${email.trim()}.`}
      </p>

      <form
        className="mt-6 flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void (step === "email" ? sendCode() : verify());
        }}
      >
        {step === "email" ? (
          <Field label="Email">
            <Input
              type="email"
              name="email"
              autoComplete="email"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </Field>
        ) : (
          <Field label="6-digit code">
            <Input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              className="text-lg tracking-[0.3em]"
            />
          </Field>
        )}
        {error ? <Notice tone="red">{error}</Notice> : null}
        <Button type="submit" size="lg" disabled={busy}>
          {busy
            ? "One moment…"
            : step === "email"
              ? "Email me a code"
              : "Sign in"}
        </Button>
        {step === "code" ? (
          <Button
            variant="quiet"
            onClick={() => {
              setStep("email");
              setCode("");
              setError(null);
            }}
          >
            Use a different email
          </Button>
        ) : null}
      </form>
      <p className="text-muted-foreground mt-8 text-xs">
        Couriers and restaurant staff sign in the same way, with the email
        address the co-op invited.
      </p>
    </main>
  );
}

export default function SignInPage() {
  return (
    <Suspense>
      <SignIn />
    </Suspense>
  );
}
