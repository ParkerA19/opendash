"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";

import type { Experience } from "~/components/experience";
import { authClient } from "~/auth/client";
import { EXPERIENCES, setExperience } from "~/components/experience";
import { Logo } from "~/components/header";
import { Button, Field, Input, Notice } from "~/components/ui";

const CHOICES: { as: Experience; title: string; body: string }[] = [
  {
    as: "customer",
    title: "Order food",
    body: "Get meals from local restaurants delivered.",
  },
  {
    as: "restaurant",
    title: "Run a restaurant",
    body: "Take orders and manage your menu.",
  },
];

const TITLES: Record<Experience, string> = {
  customer: "Sign in to order",
  restaurant: "Sign in to your restaurant",
  admin: "Sign in to your co-op",
};

function SignIn() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const nextParam = params.get("next");
  // Only ever return to a path on this site.
  const next =
    nextParam?.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/";

  const asParam = params.get("as");
  const [as, setAs] = useState<Experience | null>(
    asParam === "customer" || asParam === "restaurant" || asParam === "admin"
      ? asParam
      : // Sent here from a page: carry on as a customer without asking.
        nextParam
        ? "customer"
        : null,
  );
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
    const experience = as ?? "customer";
    setExperience(experience);
    await queryClient.invalidateQueries();
    router.replace(
      experience === "customer" ? next : EXPERIENCES[experience].home,
    );
  }

  if (!as) {
    return (
      <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6 py-12">
        <Logo />
        <h1 className="mt-8 text-3xl font-bold">
          {params.get("switch") ? "Switch account" : "Sign in"}
        </h1>
        <p className="text-muted-foreground mt-2 text-sm">
          What would you like to sign in as? Each sign-in does one thing.
        </p>
        <div className="mt-6 flex flex-col gap-3">
          {CHOICES.map((c) => (
            <button
              key={c.as}
              type="button"
              onClick={() => setAs(c.as)}
              className="hover:border-primary flex items-center gap-3 rounded-xl border p-4 text-left"
            >
              <span className="flex-1">
                <span className="block text-lg font-bold">{c.title}</span>
                <span className="text-muted-foreground block text-sm">
                  {c.body}
                </span>
              </span>
              <span aria-hidden className="text-muted-foreground text-xl">
                ›
              </span>
            </button>
          ))}
          <div className="bg-muted rounded-xl p-4">
            <span className="block text-lg font-bold">Deliver</span>
            <span className="text-muted-foreground block text-sm">
              Couriers use the OpenDash app on their phone.
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setAs("admin")}
          className="text-muted-foreground hover:text-foreground mt-8 self-start text-xs underline"
        >
          Sign in as a co-op admin
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6 py-12">
      <Logo />
      <h1 className="mt-8 text-3xl font-bold">
        {step === "email" ? TITLES[as] : "Enter your code"}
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
      {step === "email" ? (
        <Button
          variant="quiet"
          className="mt-2"
          onClick={() => {
            setAs(null);
            setError(null);
          }}
        >
          Sign in as something else
        </Button>
      ) : null}
      {as !== "customer" ? (
        <p className="text-muted-foreground mt-8 text-xs">
          Use the email address your co-op has on file. If it hasn’t been
          invited yet, you’ll be told after signing in.
        </p>
      ) : null}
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
