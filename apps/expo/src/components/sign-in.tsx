import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

import type { AccountKind } from "~/utils/accounts";
import { accounts, useAccounts } from "~/utils/accounts";
import { queryClient } from "~/utils/api";
import { authClient } from "~/utils/auth";
import {
  Button,
  colors,
  ErrorLine,
  Muted,
  Screen,
  Tile,
  Title,
  useBack,
} from "./ui";

const CHOICES: { kind: AccountKind; title: string; body: string }[] = [
  {
    kind: "customer",
    title: "Order food",
    body: "Get meals from local restaurants delivered.",
  },
  {
    kind: "courier",
    title: "Deliver",
    body: "Get offered deliveries near you.",
  },
  {
    kind: "restaurant",
    title: "Run a restaurant",
    body: "Take orders and manage your menu.",
  },
];

function Wordmark() {
  return (
    <Text className="text-foreground text-2xl font-bold">
      Open<Text className="text-primary">Dash</Text>
    </Text>
  );
}

/** In the middle of the screen, and scrolling when large text needs it. */
const centered = {
  flexGrow: 1,
  justifyContent: "center",
  gap: 24,
  paddingHorizontal: 24,
  paddingVertical: 24,
} as const;

/** The first screen, and the "add account" screen: pick an experience. */
export function ChooseExperience() {
  const { accounts: list } = useAccounts();
  const adding = list.length > 0;
  useBack(adding ? () => accounts.cancel() : null);
  return (
    <Screen>
      <ScrollView contentContainerStyle={centered}>
        <Wordmark />
        <View className="gap-2">
          <Title>{adding ? "Add an account" : "Welcome"}</Title>
          <Muted className="text-base">
            What would you like to sign in as? Each account does one thing, and
            you can add more later.
          </Muted>
        </View>
        <View className="gap-3">
          {CHOICES.map((c) => (
            <Pressable
              key={c.kind}
              accessibilityRole="button"
              accessibilityLabel={`${c.title}. ${c.body}`}
              onPress={() => accounts.choose(c.kind)}
              className="flex-row items-center gap-3 rounded-2xl border border-[#7F8C84] p-4 active:opacity-70"
            >
              <Tile name={c.title} kind={c.kind} side={52} />
              <View className="flex-1 gap-0.5">
                <Text className="text-foreground text-lg font-bold">
                  {c.title}
                </Text>
                <Muted className="text-base">{c.body}</Muted>
              </View>
              <Text className="text-muted-foreground text-2xl">›</Text>
            </Pressable>
          ))}
        </View>
        {adding ? (
          <Button
            label="Cancel"
            variant="quiet"
            onPress={() => accounts.cancel()}
          />
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const SIGN_IN_COPY: Record<AccountKind, { title: string; hint: string }> = {
  customer: {
    title: "Sign in to order",
    hint: "Enter your email and we’ll send you a one-time code. New here? This creates your account.",
  },
  courier: {
    title: "Sign in to deliver",
    hint: "Use the email address OpenDash invited. We’ll send you a one-time code.",
  },
  restaurant: {
    title: "Sign in to your restaurant",
    hint: "Use the email address OpenDash has on file for the restaurant. We’ll send you a one-time code.",
  },
};

export function SignIn({ kind }: { kind: AccountKind }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  async function sendCode(typed = email) {
    const address = typed.trim();
    setEmail(address);
    setBusy(true);
    setError(null);
    try {
      const res = await authClient.emailOtp.sendVerificationOtp({
        email: address,
        type: "sign-in",
      });
      if (res.error) {
        setError(res.error.message ?? "We couldn’t send a code. Try again.");
        return;
      }
      setResent(step === "code");
      setStep("code");
    } catch {
      setError("We couldn’t reach the server. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setError(null);
    try {
      const res = await authClient.signIn.emailOtp({
        email: email.trim(),
        otp: code.trim(),
      });
      if (res.error) {
        setError("That code didn’t work. Check it, or send a new one.");
        return;
      }
      queryClient.clear();
      accounts.finishSignIn(email.trim());
    } catch {
      setError("We couldn’t reach the server. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  const back = () => {
    if (step === "email") return accounts.backToChoices();
    setStep("email");
    setCode("");
    setError(null);
    setResent(false);
  };
  useBack(back);

  const input = {
    minHeight: 56,
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 18,
    color: colors.ink,
  };

  return (
    <Screen>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={centered}
          keyboardShouldPersistTaps="handled"
        >
          <Wordmark />
          <View className="gap-2">
            <Title>
              {step === "email" ? SIGN_IN_COPY[kind].title : "Enter your code"}
            </Title>
            <Muted className="text-base">
              {step === "email"
                ? SIGN_IN_COPY[kind].hint
                : `We sent a 6-digit code to ${email.trim()}.`}
            </Muted>
          </View>

          {step === "email" ? (
            <TextInput
              accessibilityLabel="Email"
              style={input}
              placeholder="you@example.com"
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              keyboardType="email-address"
              returnKeyType="go"
              value={email}
              onChangeText={setEmail}
              onSubmitEditing={(e) => void sendCode(e.nativeEvent.text)}
            />
          ) : (
            <TextInput
              accessibilityLabel="6-digit code"
              style={input}
              placeholder="000000"
              placeholderTextColor={colors.muted}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              maxLength={6}
              autoFocus
              value={code}
              onChangeText={(t) => setCode(t.replace(/\D/g, ""))}
            />
          )}

          <ErrorLine error={error} />
          {resent && !error ? (
            <Muted accessibilityLiveRegion="polite" className="text-base">
              ✓ We sent a new code. Use the newest one.
            </Muted>
          ) : null}

          {step === "email" ? (
            <View className="gap-2">
              <Button
                label="Email me a code"
                busy={busy}
                disabled={!email.includes("@")}
                onPress={() => void sendCode()}
              />
              <Button label="Back" variant="quiet" onPress={back} />
            </View>
          ) : (
            <View className="gap-2">
              <Button
                label="Sign in"
                busy={busy}
                disabled={code.length !== 6}
                onPress={() => void verify()}
              />
              <Button
                label="Send a new code"
                variant="ghost"
                disabled={busy}
                onPress={() => {
                  setCode("");
                  void sendCode();
                }}
              />
              <Button
                label="Use a different email"
                variant="quiet"
                onPress={back}
              />
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}
