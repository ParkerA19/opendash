import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useMutation } from "@tanstack/react-query";

import { errorText } from "@opendash/validators";

import type { RouterOutputs } from "~/utils/api";
import { useAccounts } from "~/utils/accounts";
import { queryClient, signOut, trpc } from "~/utils/api";
import { Button, Card, Field, Muted } from "./ui";

type Me = NonNullable<RouterOutputs["me"]["get"]>;

/** Name and phone, the same for every kind of account. */
export function ProfileCard({ me }: { me: Me }) {
  const [name, setName] = useState(me.name);
  const [phone, setPhone] = useState(me.phone ?? "");
  const save = useMutation(
    trpc.me.updateProfile.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: trpc.me.pathKey() }),
    }),
  );
  const changed = name.trim() !== me.name || phone.trim() !== (me.phone ?? "");
  return (
    <Card className="gap-3">
      <Text className="text-foreground text-lg font-bold">Your details</Text>
      <Field label="Name" value={name} onChangeText={setName} />
      <Field
        label="Phone"
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
      />
      <View className="gap-0.5">
        <Muted className="font-semibold">Sign-in email</Muted>
        <Text className="text-foreground text-base">{me.email}</Text>
        <Muted>
          You sign in with a code sent to this email. There is no password.
        </Muted>
      </View>
      {save.error ? (
        <Text accessibilityRole="alert" className="text-destructive text-base">
          {errorText(save.error)}
        </Text>
      ) : null}
      {changed || save.isSuccess ? (
        <Button
          label={changed ? "Save details" : "Saved"}
          variant={changed ? "primary" : "ghost"}
          busy={save.isPending}
          disabled={!changed || name.trim().length < 1}
          onPress={() =>
            save.mutate({
              name: name.trim(),
              phone: phone.trim().length >= 7 ? phone.trim() : undefined,
            })
          }
        />
      ) : null}
    </Card>
  );
}

/** Sign out, and delete the account for good. Every account page ends with this. */
export function AccountEnd() {
  const { active } = useAccounts();
  const remove = useMutation(
    trpc.me.deleteAccount.mutationOptions({
      onSuccess: () => signOut(),
      onError: (e) => Alert.alert("Couldn’t delete your account", errorText(e)),
    }),
  );
  return (
    <View className="gap-3">
      <Button
        label={`Sign out${active ? ` of ${active.title}` : ""}`}
        variant="ghost"
        onPress={() => signOut()}
      />
      <Button
        label="Delete my account"
        variant="quiet"
        busy={remove.isPending}
        onPress={() =>
          Alert.alert(
            "Delete your account?",
            "Your name, email, phone and saved addresses are removed for good, and you lose access. Past orders stay in the restaurant’s and driver’s records without your details.",
            [
              { text: "Keep my account", style: "cancel" },
              {
                text: "Delete",
                style: "destructive",
                onPress: () => remove.mutate(),
              },
            ],
          )
        }
      />
    </View>
  );
}
