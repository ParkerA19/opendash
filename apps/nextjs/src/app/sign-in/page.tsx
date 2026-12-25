"use client";

import { Suspense, useEffect, useState } from "react";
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
  admin: "OpenDash team sign-in",
};

const isUnder = (path: string, home: string) =>
  path === home || path.startsWith(`${home}/`);

/** How long to wait before another code can be sent. */
const COOLDOWN_SECONDS = 30;
const OFFLINE =
  "We couldn’t reach OpenDash. Check your connection and try again.";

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
      : // Sent here from a page: carry on with the sign-in that opens it.
        !nextParam
        ? null
        : isUnder(next, "/kitchen")
          ? "restaurant"
          : isUnder(next, "/admin")
            ? "admin"
            : "customer",
  );
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentAgain, setSentAgain] = useState(false);
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function sendCode(again = false) {
    setBusy(true);
    setError(null);
    setSentAgain(false);
    const res = await authClient.emailOtp
      .sendVerificationOtp({ email: email.trim(), type: "sign-in" })
      .catch(() => null);
    setBusy(false);
    if (!res) {
      setError(OFFLINE);
      return;
    }
    if (res.error) {
      setError(
        res.error.status === 429
          ? "That was too many tries. Wait a minute, then try again."
          : "We couldn’t send a code. Check the email address and try again.",
      );
      return;
    }
    setWait(COOLDOWN_SECONDS);
    setSentAgain(again);
    if (again) setCode("");
    setStep("code");
  }

  async function verify() {
    setBusy(true);
    setError(null);
    const res = await authClient.signIn
      .emailOtp({ email: email.trim(), otp: code.trim() })
      .catch(() => null);
    if (!res || res.error) {
      setBusy(false);
      setError(
        !res
          ? OFFLINE
          : res.error.status === 429
            ? "That was too many tries. Wait a minute, then try again."
            : "That code didn’t work. Check it, or send a new one.",
      );
      return;
    }
    const experience = as ?? "customer";
    setExperience(experience);
    await queryClient.invalidateQueries();
    const { home } = EXPERIENCES[experience];
    router.replace(
      experience === "customer" || isUnder(next, home) ? next : home,
    );
  }

  if (!as) {
    return (
      <main
        id="main"
        className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6 py-12"
      >
        <Logo />
        <h1 className="mt-8 text-3xl font-bold">
          {params.get("switch") ? "Switch account" : "Sign in"}
        </h1>
        <p className="text-muted-foreground mt-2 text-sm">
          What would you like to do?
        </p>
        <div className="mt-6 flex flex-col gap-3">
          {CHOICES.map((c) => (
            <button
              key={c.as}
              type="button"
              onClick={() => setAs(c.as)}
              className="border-input-border hover:border-primary flex items-center gap-3 rounded-xl border p-4 text-left"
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
              Drivers use the OpenDash app on their phone.
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setAs("admin")}
          className="text-muted-foreground hover:text-foreground mt-6 min-h-11 self-start text-sm underline"
        >
          OpenDash team sign-in
        </button>
      </main>
    );
  }

  return (
    <main
      id="main"
      className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6 py-12"
    >
      <Logo />
      <h1 className="mt-8 text-3xl font-bold">
        {step === "email" ? TITLES[as] : "Enter your code"}
      </h1>
      <p className="text-muted-foreground mt-2 text-sm">
        {step === "email"
          ? "We email you a one-time code. There is no password to remember."
          : `We sent a 6-digit code to ${email.trim()}. If it isn’t there in a minute, look in your spam folder.`}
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
          <>
            <Button
              variant="ghost"
              disabled={busy || wait > 0}
              onClick={() => void sendCode(true)}
            >
              {wait > 0 ? `Send a new code in ${wait} s` : "Send a new code"}
            </Button>
            <p role="status" className="text-center text-sm empty:hidden">
              {sentAgain ? "A new code is on its way. Use the latest one." : ""}
            </p>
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
          </>
        ) : null}
      </form>
      {step === "email" ? (
        <Button
          variant="quiet"
          className="mt-3"
          onClick={() => {
            setAs(null);
            setError(null);
          }}
        >
          Sign in to something else
        </Button>
      ) : null}
      {as !== "customer" ? (
        <p className="text-muted-foreground mt-8 text-sm">
          Use the email address that was invited to OpenDash. If yours hasn’t
          been invited yet, we’ll tell you after you sign in.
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
