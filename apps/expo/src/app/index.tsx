import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { useQuery } from "@tanstack/react-query";

import type { Account } from "~/utils/accounts";
import type { RouterOutputs } from "~/utils/api";
import { SIGN_OUT_TEXT } from "~/components/account";
import { CourierApp } from "~/components/courier";
import { CustomerApp } from "~/components/customer";
import { Header } from "~/components/header";
import { KitchenApp } from "~/components/kitchen";
import { ChooseExperience, SignIn } from "~/components/sign-in";
import {
  Body,
  Button,
  colors,
  ConfirmSheet,
  LoadState,
  Muted,
  Screen,
  scrollContent,
} from "~/components/ui";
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
  const [asking, setAsking] = useState(false);
  const [leaving, setLeaving] = useState(false);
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
      <ScrollView contentContainerStyle={scrollContent}>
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
          busy={check.isFetching}
          onPress={() => void check.refetch()}
        />
        <Button
          label="Sign out"
          variant="quiet"
          onPress={() => setAsking(true)}
        />
      </ScrollView>
      {asking ? (
        <ConfirmSheet
          title="Sign out of this account?"
          confirm="Sign out"
          cancel="Stay signed in"
          busy={leaving}
          onConfirm={() => {
            setLeaving(true);
            signOut();
          }}
          onClose={() => setAsking(false)}
        >
          {SIGN_OUT_TEXT}
        </ConfirmSheet>
      ) : null}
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

  if ((me.isLoading && me.errorUpdateCount === 0) || stale) return <Loading />;
  if (!data) {
    return (
      <Screen>
        <LoadState query={me} what="your account" />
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
