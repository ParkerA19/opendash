import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";
import { useQuery } from "@tanstack/react-query";

import type { Account } from "~/utils/accounts";
import type { RouterOutputs } from "~/utils/api";
import { CourierApp } from "~/components/courier";
import { CustomerApp } from "~/components/customer";
import { Header } from "~/components/header";
import { KitchenApp } from "~/components/kitchen";
import { ChooseExperience, SignIn } from "~/components/sign-in";
import { Body, Button, colors, Muted, Screen, Title } from "~/components/ui";
import { accounts, useAccounts } from "~/utils/accounts";
import { signOut, trpc } from "~/utils/api";

type Me = NonNullable<RouterOutputs["me"]["get"]>;

function Loading() {
  return (
    <View className="bg-background flex-1 items-center justify-center">
      <ActivityIndicator color={colors.green} />
    </View>
  );
}

/** Shown when an account's email isn't allowed into the experience it chose. */
function NotInvited({ account, me }: { account: Account; me: Me }) {
  const check = useQuery(trpc.me.get.queryOptions());
  return (
    <Screen>
      <Header
        eyebrow={me.email}
        title={
          account.kind === "courier"
            ? "You’re not a driver yet"
            : "No restaurant on this email yet"
        }
      />
      <View className="flex-1 gap-4 px-5">
        <Body>
          {account.kind === "courier"
            ? "Drivers are invited by whoever runs OpenDash in your city. Ask them to invite this email address, then check again."
            : "Restaurants are added by whoever runs OpenDash in your city. Ask them to add this email address to your restaurant, then check again."}
        </Body>
        <Muted className="text-base">
          Want to order food instead? Tap the circle at the top and add a
          customer account.
        </Muted>
        <Button
          label="Check again"
          variant="ghost"
          busy={check.isFetching}
          onPress={() => void check.refetch()}
        />
        <Button label="Remove this account" variant="quiet" onPress={signOut} />
      </View>
    </Screen>
  );
}

/** One signed-in account, showing only the experience it was added for. */
function Experience({ account }: { account: Account }) {
  const me = useQuery(trpc.me.get.queryOptions());

  // The server answered but doesn't know this session any more (expired or
  // revoked): take the account off the phone so the person can sign in again.
  const stale = me.isSuccess && !me.data;
  useEffect(() => {
    if (stale) signOut();
  }, [stale]);

  const data = me.data;
  const restaurant = data?.roles.restaurants[0];
  const title = !data
    ? null
    : account.kind === "restaurant" && restaurant
      ? restaurant.name
      : data.name || data.email;
  useEffect(() => {
    if (title) accounts.setTitle(account.slot, title);
  }, [account.slot, title]);

  if (me.isLoading || stale) return <Loading />;
  if (!data) {
    return (
      <Screen
        style={{ justifyContent: "center", gap: 16, paddingHorizontal: 24 }}
      >
        <Title>We couldn’t reach the server</Title>
        <Muted className="text-base">
          Check your connection, then try again.
        </Muted>
        <Button label="Try again" onPress={() => void me.refetch()} />
      </Screen>
    );
  }

  if (account.kind === "customer") {
    return <CustomerApp me={data} cartOwner={account.slot} />;
  }
  if (account.kind === "courier") {
    return data.roles.courier ? (
      <CourierApp me={data} />
    ) : (
      <NotInvited account={account} me={data} />
    );
  }
  return restaurant ? (
    <KitchenApp restaurantId={restaurant.id} me={data} />
  ) : (
    <NotInvited account={account} me={data} />
  );
}

export default function Index() {
  const { active, flow } = useAccounts();
  if (flow?.step === "sign-in") return <SignIn kind={flow.kind} />;
  if (flow?.step === "choose" || !active) return <ChooseExperience />;
  // The key gives each account a completely fresh set of screens.
  return <Experience key={active.slot} account={active} />;
}
