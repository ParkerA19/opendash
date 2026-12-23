import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import { Redirect } from "expo-router";
import { useQuery } from "@tanstack/react-query";

import { CourierApp } from "~/components/courier";
import { Body, Button, colors, Muted, Screen, Title } from "~/components/ui";
import { signOut, trpc } from "~/utils/api";
import { authClient } from "~/utils/auth";

export default function Index() {
  const session = authClient.useSession();
  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    enabled: !!session.data,
  });

  // The server answered but doesn't know this session any more (expired or
  // revoked): forget it so the app goes back to sign-in.
  const staleSession = !!session.data && me.isSuccess && !me.data;
  useEffect(() => {
    if (staleSession) signOut();
  }, [staleSession]);

  if (session.isPending || (session.data && me.isLoading) || staleSession) {
    return (
      <View className="bg-background flex-1 items-center justify-center">
        <ActivityIndicator color={colors.green} />
      </View>
    );
  }
  if (!session.data) return <Redirect href="/sign-in" />;

  if (me.error || !me.data) {
    return (
      <Screen style={{ justifyContent: "center", gap: 16, paddingHorizontal: 24 }}>
        <Title>We couldn’t reach the server</Title>
        <Muted className="text-base">
          Check your connection, then try again.
        </Muted>
        <Button label="Try again" onPress={() => void me.refetch()} />
        <Button label="Sign out" variant="quiet" onPress={signOut} />
      </Screen>
    );
  }

  if (!me.data.roles.courier) {
    return (
      <Screen style={{ justifyContent: "center", gap: 16, paddingHorizontal: 24 }}>
        <Title>This app is for couriers</Title>
        <Body>
          You are signed in as {me.data.email}, which isn’t a courier account
          yet. A co-op admin can invite this address from the Co-op page.
        </Body>
        <Muted className="text-base">
          To order food or run a restaurant, use the OpenDash website.
        </Muted>
        <Button
          label="Check again"
          variant="ghost"
          onPress={() => void me.refetch()}
        />
        <Button label="Sign out" variant="quiet" onPress={signOut} />
      </Screen>
    );
  }

  return <CourierApp name={me.data.name} />;
}
