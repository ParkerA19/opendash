import { ActivityIndicator, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Redirect } from "expo-router";
import { useQuery } from "@tanstack/react-query";

import { CourierApp } from "~/components/courier";
import { Body, Button, colors, Muted, Title } from "~/components/ui";
import { signOut, trpc } from "~/utils/api";
import { authClient } from "~/utils/auth";

export default function Index() {
  const session = authClient.useSession();
  const me = useQuery({
    ...trpc.me.get.queryOptions(),
    enabled: !!session.data,
  });

  if (session.isPending || (session.data && me.isLoading)) {
    return (
      <View className="bg-background flex-1 items-center justify-center">
        <ActivityIndicator color={colors.green} />
      </View>
    );
  }
  if (!session.data) return <Redirect href="/sign-in" />;

  if (me.error || !me.data) {
    return (
      <SafeAreaView className="bg-background flex-1 justify-center gap-4 px-6">
        <Title>We couldn’t reach the server</Title>
        <Muted className="text-base">
          Check your connection, then try again.
        </Muted>
        <Button label="Try again" onPress={() => void me.refetch()} />
        <Button label="Sign out" variant="quiet" onPress={signOut} />
      </SafeAreaView>
    );
  }

  if (!me.data.roles.courier) {
    return (
      <SafeAreaView className="bg-background flex-1 justify-center gap-4 px-6">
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
      </SafeAreaView>
    );
  }

  return <CourierApp name={me.data.name} />;
}
