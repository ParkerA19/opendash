import type { TextInput } from "react-native";
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { useMutation } from "@tanstack/react-query";

import type { RouterOutputs } from "~/utils/api";
import { useAccounts } from "~/utils/accounts";
import { queryClient, signOut, trpc } from "~/utils/api";
import {
  Button,
  Card,
  CardTitle,
  ConfirmSheet,
  ErrorLine,
  Field,
  Muted,
  phoneProblem,
} from "./ui";

type Me = NonNullable<RouterOutputs["me"]["get"]>;

/** Name and phone, the same for every kind of account. */
export function ProfileCard({ me }: { me: Me }) {
  const [name, setName] = useState(me.name);
  const [phone, setPhone] = useState(me.phone ?? "");
  const phoneField = useRef<TextInput>(null);
  const save = useMutation(
    trpc.me.updateProfile.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: trpc.me.pathKey() }),
    }),
  );
  const changed = name.trim() !== me.name || phone.trim() !== (me.phone ?? "");
  // A number already on file can be changed but not emptied.
  const badPhone =
    phoneProblem(phone) ??
    (me.phone && !phone.trim() ? "Enter a full phone number" : null);
  return (
    <Card className="gap-3">
      <CardTitle>Your details</CardTitle>
      <Field
        label="Name"
        value={name}
        onChangeText={setName}
        autoComplete="name"
        textContentType="name"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => phoneField.current?.focus()}
      />
      <Field
        ref={phoneField}
        label="Phone"
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        error={changed ? badPhone : null}
      />
      <View className="gap-0.5">
        <Muted className="font-semibold">Sign-in email</Muted>
        <Text className="text-foreground text-base">{me.email}</Text>
        <Muted>
          You sign in with a code sent to this email. There is no password.
        </Muted>
      </View>
      <ErrorLine error={save.error} />
      {changed ? (
        <Button
          label={badPhone ?? "Save details"}
          busy={save.isPending}
          disabled={name.trim().length < 1 || !!badPhone}
          onPress={() =>
            save.mutate({
              name: name.trim(),
              phone: phone.trim() || undefined,
            })
          }
        />
      ) : save.isSuccess ? (
        <Muted accessibilityLiveRegion="polite" className="text-base">
          ✓ Saved
        </Muted>
      ) : null}
    </Card>
  );
}

/** What signing out means, said the same way in both places that offer it. */
export const SIGN_OUT_TEXT =
  "It is taken off this phone. To come back, sign in again with a code sent to your email.";

/** Sign out, and delete the account for good. Every account page ends with this. */
export function AccountEnd() {
  const { active } = useAccounts();
  const [asking, setAsking] = useState<"signOut" | "delete" | null>(null);
  const [leaving, setLeaving] = useState(false);
  const remove = useMutation(
    trpc.me.deleteAccount.mutationOptions({ onSuccess: () => signOut() }),
  );
  return (
    <View className="gap-3">
      <Button
        label="Sign out"
        variant="ghost"
        onPress={() => setAsking("signOut")}
      />
      <Button
        label="Delete my account"
        variant="quiet"
        onPress={() => {
          remove.reset();
          setAsking("delete");
        }}
      />
      {asking === "signOut" ? (
        <ConfirmSheet
          title={`Sign out of ${active?.title ?? "this account"}?`}
          confirm="Sign out"
          cancel="Stay signed in"
          busy={leaving}
          onConfirm={() => {
            setLeaving(true);
            signOut();
          }}
          onClose={() => setAsking(null)}
        >
          {SIGN_OUT_TEXT}
        </ConfirmSheet>
      ) : null}
      {asking === "delete" ? (
        <ConfirmSheet
          title="Delete your account?"
          confirm="Delete my account"
          cancel="Keep my account"
          busy={remove.isPending || remove.isSuccess}
          error={remove.error}
          onConfirm={() => remove.mutate()}
          onClose={() => setAsking(null)}
        >
          Your name, email, phone and saved addresses are removed for good, and
          you lose access. Past orders stay in the restaurant’s and driver’s
          records without your details.
        </ConfirmSheet>
      ) : null}
    </View>
  );
}
