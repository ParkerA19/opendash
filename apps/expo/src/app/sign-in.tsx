import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";

import { Button, colors, Muted, Title } from "~/components/ui";
import { queryClient } from "~/utils/api";
import { authClient } from "~/utils/auth";

export default function SignIn() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      const res = await authClient.emailOtp.sendVerificationOtp({
        email: email.trim(),
        type: "sign-in",
      });
      if (res.error) {
        setError(res.error.message ?? "We couldn’t send a code. Try again.");
        return;
      }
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
      await queryClient.invalidateQueries();
      router.replace("/");
    } catch {
      setError("We couldn’t reach the server. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  const inputClass =
    "border-border text-foreground h-14 rounded-xl border px-4 text-lg";

  return (
    <SafeAreaView className="bg-background flex-1">
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1 justify-center gap-6 px-6"
      >
        <Text className="text-foreground text-2xl font-bold">
          Open<Text className="text-primary">Dash</Text>
        </Text>
        <View className="gap-2">
          <Title>{step === "email" ? "Sign in" : "Enter your code"}</Title>
          <Muted className="text-base">
            {step === "email"
              ? "Use the email address your co-op invited. We send you a one-time code."
              : `We sent a 6-digit code to ${email.trim()}.`}
          </Muted>
        </View>

        {step === "email" ? (
          <TextInput
            accessibilityLabel="Email"
            className={inputClass}
            placeholder="you@example.com"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
            returnKeyType="go"
            value={email}
            onChangeText={setEmail}
            onSubmitEditing={() => void sendCode()}
          />
        ) : (
          <TextInput
            accessibilityLabel="6-digit code"
            className={inputClass}
            placeholder="000000"
            placeholderTextColor={colors.line}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={6}
            autoFocus
            value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, ""))}
          />
        )}

        {error ? (
          <Text
            accessibilityRole="alert"
            className="text-destructive text-base"
          >
            {error}
          </Text>
        ) : null}

        {step === "email" ? (
          <Button
            label="Email me a code"
            busy={busy}
            disabled={!email.includes("@")}
            onPress={() => void sendCode()}
          />
        ) : (
          <View className="gap-2">
            <Button
              label="Sign in"
              busy={busy}
              disabled={code.length !== 6}
              onPress={() => void verify()}
            />
            <Button
              label="Use a different email"
              variant="quiet"
              onPress={() => {
                setStep("email");
                setCode("");
                setError(null);
              }}
            />
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
