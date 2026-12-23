import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  View,
} from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";

import { formatCents } from "@opendash/validators";

import type { RouterOutputs } from "~/utils/api";
import { queryClient, signOut, trpc } from "~/utils/api";
import {
  Body,
  Button,
  Card,
  Chip,
  colors,
  Muted,
  Screen,
  timeOf,
  Title,
} from "./ui";

type Home = RouterOutputs["courier"]["home"];
type Active = NonNullable<RouterOutputs["courier"]["active"]>;

const scrollContent = { gap: 16, paddingHorizontal: 20, paddingBottom: 32 };

function refreshCourier() {
  return queryClient.invalidateQueries({ queryKey: trpc.courier.pathKey() });
}

const mutationDefaults = {
  onSuccess: refreshCourier,
  onError: (e: { message: string }) => {
    Alert.alert("That didn’t work", e.message);
    void refreshCourier();
  },
};

function openMaps(address: string) {
  void Linking.openURL(
    `http://maps.apple.com/?daddr=${encodeURIComponent(address)}`,
  );
}

// ------------------------------------------------------------ Deliveries

function OpenDelivery({
  job,
  canClaim,
}: {
  job: Home["open"][number];
  canClaim: boolean;
}) {
  const claim = useMutation(
    trpc.courier.claim.mutationOptions(mutationDefaults),
  );
  return (
    <Card className="gap-3">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1 gap-1">
          <Text className="text-foreground text-lg font-bold">
            {job.pickupName}
          </Text>
          <Muted>
            To {job.dropoffStreet}
            {job.miles != null ? ` · ${job.miles} mi` : ""}
          </Muted>
        </View>
        <View className="items-end">
          <Text className="text-foreground text-2xl font-bold">
            {formatCents(job.payCents)}
          </Text>
          <Muted className="text-xs">
            {formatCents(job.feeCents)} fee
            {job.tipCents > 0 ? ` + ${formatCents(job.tipCents)} tip` : ""}
          </Muted>
        </View>
      </View>
      <Chip tone={job.orderStatus === "ready" ? "green" : "amber"}>
        {job.orderStatus === "ready"
          ? "Ready for pickup now"
          : job.estimatedReadyAt
            ? `Ready around ${timeOf(job.estimatedReadyAt)}`
            : "Being prepared"}
      </Chip>
      <Button
        label="Claim delivery"
        busy={claim.isPending}
        disabled={!canClaim}
        onPress={() => claim.mutate({ deliveryId: job.id })}
      />
    </Card>
  );
}

function Deliveries({ home, refetching }: { home: Home; refetching: boolean }) {
  const setOnline = useMutation(
    trpc.courier.setOnline.mutationOptions(mutationDefaults),
  );
  const online = home.state !== "offline";

  return (
    <ScrollView
      contentContainerStyle={scrollContent}
      refreshControl={
        <RefreshControl
          refreshing={refetching}
          onRefresh={() => void refreshCourier()}
          tintColor={colors.green}
        />
      }
    >
      <Card className="flex-row items-center justify-between">
        <View className="flex-1 gap-0.5">
          <Text className="text-foreground text-lg font-bold">
            {online ? "You’re online" : "You’re offline"}
          </Text>
          <Muted>
            {online
              ? "New deliveries show up below."
              : "Go online to see and claim deliveries."}
          </Muted>
        </View>
        <Switch
          accessibilityLabel="Online"
          value={online}
          disabled={setOnline.isPending}
          onValueChange={(next) => setOnline.mutate({ online: next })}
          trackColor={{ true: colors.green, false: colors.line }}
        />
      </Card>

      <View className="bg-accent flex-row rounded-2xl p-4">
        <View className="flex-1">
          <Muted>Earned today</Muted>
          <Text className="text-foreground text-2xl font-bold">
            {formatCents(home.today.earnedCents)}
          </Text>
        </View>
        <View className="flex-1">
          <Muted>Deliveries today</Muted>
          <Text className="text-foreground text-2xl font-bold">
            {home.today.deliveries}
          </Text>
        </View>
      </View>

      <Text className="text-foreground mt-2 text-xl font-bold">
        Open deliveries
      </Text>
      {!online ? (
        <Card className="items-center border-dashed py-8">
          <Muted className="text-center text-base">
            You won’t be offered deliveries while you’re offline.
          </Muted>
        </Card>
      ) : home.open.length === 0 ? (
        <Card className="items-center border-dashed py-8">
          <Body className="font-semibold">Nothing to deliver right now</Body>
          <Muted className="mt-1 text-center">
            This list updates on its own when a restaurant accepts an order.
          </Muted>
        </Card>
      ) : (
        home.open.map((job) => <OpenDelivery key={job.id} job={job} canClaim />)
      )}
    </ScrollView>
  );
}

// ------------------------------------------------------ Active delivery

function Stop({
  label,
  name,
  address,
  phone,
  note,
}: {
  label: string;
  name: string;
  address: string;
  phone: string | null;
  note?: string | null;
}) {
  return (
    <Card className="gap-3">
      <Muted className="font-semibold uppercase">{label}</Muted>
      <View className="gap-1">
        <Text className="text-foreground text-xl font-bold">{name}</Text>
        <Body>{address}</Body>
      </View>
      {note ? (
        <View className="bg-warn rounded-xl p-3">
          <Text className="text-warn-foreground text-base">{note}</Text>
        </View>
      ) : null}
      <View className="flex-row gap-2">
        <Button
          label="Directions"
          variant="ghost"
          className="h-12 flex-1"
          onPress={() => openMaps(address)}
        />
        {phone ? (
          <Button
            label="Call"
            variant="ghost"
            className="h-12 flex-1"
            onPress={() => void Linking.openURL(`tel:${phone}`)}
          />
        ) : null}
      </View>
    </Card>
  );
}

function ActiveDelivery({ job }: { job: Active }) {
  const pickedUp = useMutation(
    trpc.courier.markPickedUp.mutationOptions(mutationDefaults),
  );
  const delivered = useMutation(
    trpc.courier.markDelivered.mutationOptions(mutationDefaults),
  );
  const release = useMutation(
    trpc.courier.release.mutationOptions(mutationDefaults),
  );
  const atPickup = job.status === "claimed";
  const ready = job.orderStatus === "ready";

  return (
    <>
      <ScrollView contentContainerStyle={scrollContent}>
        <View className="flex-row items-center justify-between">
          <Chip tone="green">
            {atPickup ? "Step 1 of 2 · Pick up" : "Step 2 of 2 · Drop off"}
          </Chip>
          <Text className="text-foreground text-lg font-bold">
            {formatCents(job.payCents)}
          </Text>
        </View>

        {atPickup ? (
          <>
            <Stop
              label={`Pick up order #${job.orderNumber ?? ""}`}
              name={job.pickup.name}
              address={`${job.pickup.line1}, ${job.pickup.city}`}
              phone={job.pickup.phone}
            />
            <Chip tone={ready ? "green" : "amber"}>
              {ready
                ? "The order is ready"
                : job.estimatedReadyAt
                  ? `Ready around ${timeOf(job.estimatedReadyAt)}`
                  : "Being prepared"}
            </Chip>
            <Card className="gap-2">
              <Muted className="font-semibold uppercase">Check the bag</Muted>
              {job.items.map((i) => (
                <View key={i.id}>
                  <Body>
                    <Text className="font-bold">{i.quantity} × </Text>
                    {i.name}
                  </Body>
                  {i.options.length > 0 ? (
                    <Muted>{i.options.join(", ")}</Muted>
                  ) : null}
                </View>
              ))}
            </Card>
          </>
        ) : (
          <Stop
            label={`Drop off order #${job.orderNumber ?? ""}`}
            name={job.dropoff.name}
            address={[job.dropoff.line1, job.dropoff.line2, job.dropoff.city]
              .filter(Boolean)
              .join(", ")}
            phone={job.dropoff.phone}
            note={job.dropoff.notes}
          />
        )}
      </ScrollView>

      <View
        className="border-border gap-2 border-t pt-4 pb-2"
        style={{ paddingHorizontal: 20 }}
      >
        {atPickup ? (
          <>
            <Button
              label="I’ve picked it up"
              busy={pickedUp.isPending}
              onPress={() => pickedUp.mutate({ deliveryId: job.id })}
            />
            <Button
              label="I can’t do this delivery"
              variant="quiet"
              className="h-11"
              busy={release.isPending}
              onPress={() =>
                Alert.alert(
                  "Hand this delivery back?",
                  "It goes back to the open list for another courier.",
                  [
                    { text: "Keep it", style: "cancel" },
                    {
                      text: "Hand it back",
                      style: "destructive",
                      onPress: () => release.mutate({ deliveryId: job.id }),
                    },
                  ],
                )
              }
            />
          </>
        ) : (
          <Button
            label="Mark delivered"
            busy={delivered.isPending}
            onPress={() => delivered.mutate({ deliveryId: job.id })}
          />
        )}
      </View>
    </>
  );
}

// -------------------------------------------------------------- Earnings

function Earnings({ home }: { home: Home }) {
  const history = useQuery(trpc.courier.history.queryOptions());
  return (
    <ScrollView contentContainerStyle={scrollContent}>
      <View className="bg-accent rounded-2xl p-4">
        <Muted>Earned today</Muted>
        <Text className="text-foreground text-3xl font-bold">
          {formatCents(home.today.earnedCents)}
        </Text>
        <Muted>
          {home.today.deliveries}{" "}
          {home.today.deliveries === 1 ? "delivery" : "deliveries"} · You keep
          the whole delivery fee and tip.
        </Muted>
      </View>
      <Text className="text-foreground mt-2 text-xl font-bold">
        Past deliveries
      </Text>
      {history.isLoading ? (
        <ActivityIndicator color={colors.green} />
      ) : history.data?.length ? (
        <Card className="gap-0 py-1">
          {history.data.map((d, i) => (
            <View
              key={d.id}
              className={
                i > 0
                  ? "border-border flex-row items-center justify-between border-t py-3"
                  : "flex-row items-center justify-between py-3"
              }
            >
              <View>
                <Body className="font-semibold">{d.pickupName}</Body>
                <Muted>
                  {d.deliveredAt?.toLocaleDateString([], {
                    month: "short",
                    day: "numeric",
                  })}{" "}
                  · {timeOf(d.deliveredAt)}
                </Muted>
              </View>
              <Body className="font-semibold">{formatCents(d.payCents)}</Body>
            </View>
          ))}
        </Card>
      ) : (
        <Card className="items-center border-dashed py-8">
          <Muted className="text-center text-base">
            Finished deliveries and what you earned for each appear here.
          </Muted>
        </Card>
      )}
      <Button
        label="Sign out"
        variant="ghost"
        className="mt-4"
        onPress={signOut}
      />
    </ScrollView>
  );
}

// ------------------------------------------------------------------ Shell

export function CourierApp({ name }: { name: string }) {
  const [tab, setTab] = useState<"deliveries" | "earnings">("deliveries");
  const home = useQuery({
    ...trpc.courier.home.queryOptions(),
    refetchInterval: 4000,
  });
  const active = useQuery({
    ...trpc.courier.active.queryOptions(),
    refetchInterval: 4000,
  });
  const job = active.data;

  return (
    <Screen>
      <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 }}>
        <Muted>{home.data?.coopName ?? " "}</Muted>
        <Title>
          {job
            ? job.status === "claimed"
              ? "Head to the restaurant"
              : "Deliver the order"
            : tab === "earnings"
              ? "Earnings"
              : `Hi, ${name.split(" ")[0] ?? "there"}`}
        </Title>
      </View>

      {!home.data ? (
        <View className="flex-1 items-center justify-center gap-3 px-6">
          {home.error ? (
            <>
              <Body className="text-center">
                We couldn’t load your deliveries. Check your connection.
              </Body>
              <Button label="Try again" onPress={() => void home.refetch()} />
            </>
          ) : (
            <ActivityIndicator color={colors.green} />
          )}
        </View>
      ) : job ? (
        <ActiveDelivery job={job} />
      ) : (
        <>
          <View className="flex-1">
            {tab === "deliveries" ? (
              <Deliveries home={home.data} refetching={false} />
            ) : (
              <Earnings home={home.data} />
            )}
          </View>
          <View
            accessibilityRole="tablist"
            className="border-border flex-row border-t px-5 pt-2"
          >
            {(
              [
                ["deliveries", "Deliveries"],
                ["earnings", "Earnings"],
              ] as const
            ).map(([key, label]) => (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === key }}
                onPress={() => setTab(key)}
                className="h-12 flex-1 items-center justify-center"
              >
                <Text
                  className={
                    tab === key
                      ? "text-primary text-base font-bold"
                      : "text-muted-foreground text-base font-medium"
                  }
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
    </Screen>
  );
}
