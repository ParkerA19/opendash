import { useEffect, useState } from "react";
import {
  Alert,
  Linking,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  View,
} from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";

import { errorText, formatCents, VEHICLE_LABEL } from "@opendash/validators";

import type { RouterOutputs } from "~/utils/api";
import { queryClient, trpc } from "~/utils/api";
import { useDriverTracking, useMyPosition } from "~/utils/tracking";
import { AccountEnd, ProfileCard } from "./account";
import { ChatScreen } from "./chat";
import { Header, Tabs } from "./header";
import { place, routeSummary, TripMap, useRoute } from "./map";
import {
  Body,
  Button,
  Card,
  Chip,
  Choices,
  colors,
  dayOf,
  Field,
  Muted,
  Notice,
  Row,
  Screen,
  scrollContent,
  Sheet,
  Spinner,
  timeOf,
} from "./ui";

type Me = NonNullable<RouterOutputs["me"]["get"]>;
type Home = RouterOutputs["courier"]["home"];
type Job = Home["open"][number];
type Offer = NonNullable<Home["offer"]>;
type Active = NonNullable<RouterOutputs["courier"]["active"]>;
type Profile = RouterOutputs["courier"]["profile"];

function refreshCourier() {
  return queryClient.invalidateQueries({ queryKey: trpc.courier.pathKey() });
}

const mutationDefaults = {
  onSuccess: refreshCourier,
  onError: (e: unknown) => {
    Alert.alert("That didn’t work", errorText(e));
    void refreshCourier();
  },
};

function openMaps(address: string, app: "apple" | "google") {
  const to = encodeURIComponent(address);
  void Linking.openURL(
    app === "google"
      ? `https://www.google.com/maps/dir/?api=1&destination=${to}`
      : `http://maps.apple.com/?daddr=${to}`,
  );
}

// ------------------------------------------------------------ Deliveries

/**
 * Everything a driver needs to decide: pay, tip, both addresses, distance
 * and time. Shown on an offer and on each open delivery.
 */
function JobFacts({ job }: { job: Job }) {
  return (
    <View className="gap-3">
      <View className="flex-row items-end justify-between gap-3">
        <View>
          <Text className="text-foreground text-3xl font-bold">
            {formatCents(job.payCents)}
          </Text>
          <Muted>
            {formatCents(job.basePayCents)} pay + {formatCents(job.tipCents)}{" "}
            tip
          </Muted>
        </View>
        <View className="items-end">
          <Text className="text-foreground text-lg font-bold">
            {job.miles ?? "?"} mi
          </Text>
          <Muted>about {job.minutes ?? "?"} min trip</Muted>
        </View>
      </View>
      <View className="gap-0.5">
        <Muted className="font-semibold uppercase">Pick up</Muted>
        <Body className="font-semibold">{job.pickupName}</Body>
        <Body>
          {job.pickupLine1}, {job.pickupCity}
        </Body>
        <Muted>
          {job.orderStatus === "ready"
            ? "Ready now"
            : job.estimatedReadyAt
              ? `Ready around ${timeOf(job.estimatedReadyAt)}`
              : "Being prepared"}
        </Muted>
      </View>
      <View className="gap-0.5">
        <Muted className="font-semibold uppercase">Drop off</Muted>
        <Body>
          {[job.dropoffLine1, job.dropoffLine2, job.dropoffCity]
            .filter(Boolean)
            .join(", ")}
        </Body>
      </View>
    </View>
  );
}

/** One delivery offered to this driver alone, with a countdown. */
function OfferCard({ offer }: { offer: Offer }) {
  const respond = useMutation(
    trpc.courier.respondToOffer.mutationOptions(mutationDefaults),
  );
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const total = offer.expiresAt.getTime() - offer.offeredAt.getTime();
  const left = Math.max(0, offer.expiresAt.getTime() - now);
  const seconds = Math.ceil(left / 1000);
  useEffect(() => {
    if (left === 0) void refreshCourier();
  }, [left]);

  return (
    <View
      style={{
        borderWidth: 2,
        borderColor: colors.green,
        borderRadius: 20,
        padding: 16,
        gap: 14,
      }}
    >
      <View className="flex-row items-center justify-between">
        <Chip tone="green">Offered to you</Chip>
        <Text
          accessibilityLabel={`${seconds} seconds left`}
          className="text-foreground text-base font-bold"
        >
          {seconds}s
        </Text>
      </View>
      <View
        style={{
          height: 6,
          borderRadius: 3,
          backgroundColor: colors.line,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            height: 6,
            width: `${total > 0 ? (left / total) * 100 : 0}%`,
            backgroundColor: colors.green,
          }}
        />
      </View>
      <JobFacts job={offer} />
      <Button
        label="Accept"
        busy={respond.isPending && respond.variables.accept}
        disabled={respond.isPending || left === 0}
        onPress={() => respond.mutate({ offerId: offer.offerId, accept: true })}
      />
      <Button
        label="Decline"
        variant="ghost"
        disabled={respond.isPending}
        onPress={() =>
          respond.mutate({ offerId: offer.offerId, accept: false })
        }
      />
      <Muted className="text-center">Declining never counts against you.</Muted>
    </View>
  );
}

function OpenDelivery({ job }: { job: Job }) {
  const claim = useMutation(
    trpc.courier.claim.mutationOptions(mutationDefaults),
  );
  return (
    <Card className="gap-3">
      <JobFacts job={job} />
      <Button
        label="Take this delivery"
        busy={claim.isPending}
        onPress={() => claim.mutate({ deliveryId: job.id })}
      />
    </Card>
  );
}

function Deliveries({ home }: { home: Home }) {
  const setOnline = useMutation(
    trpc.courier.setOnline.mutationOptions(mutationDefaults),
  );
  const online = home.state !== "offline";

  return (
    <ScrollView
      contentContainerStyle={scrollContent}
      refreshControl={
        <RefreshControl
          refreshing={false}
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
              ? "Deliveries are offered to you one at a time."
              : "Go online to be offered deliveries."}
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

      {home.offer ? <OfferCard offer={home.offer} /> : null}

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

      {!online ? (
        <Card className="items-center border-dashed py-8">
          <Muted className="text-center text-base">
            You won’t be offered deliveries while you’re offline.
          </Muted>
        </Card>
      ) : home.open.length === 0 ? (
        home.offer ? null : (
          <Card className="items-center border-dashed py-8">
            <Body className="font-semibold">Waiting for an offer</Body>
            <Muted className="mt-1 text-center">
              The closest driver is asked first. An offer appears here with a
              timer when it is your turn.
            </Muted>
          </Card>
        )
      ) : (
        <>
          <View className="mt-2 gap-0.5">
            <Text className="text-foreground text-xl font-bold">
              Still needs a driver
            </Text>
            <Muted>
              Open to every driver nearby. First to take it gets it.
            </Muted>
          </View>
          {home.open.map((job) => (
            <OpenDelivery key={job.id} job={job} />
          ))}
        </>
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
  mapsApp,
  children,
}: {
  label: string;
  name: string;
  address: string;
  phone: string | null;
  note?: string | null;
  mapsApp: "apple" | "google";
  children?: React.ReactNode;
}) {
  return (
    <Card className="gap-3">
      <Muted className="font-semibold uppercase">{label}</Muted>
      <View className="gap-1">
        <Text className="text-foreground text-xl font-bold">{name}</Text>
        <Body>{address}</Body>
      </View>
      {note ? <Notice>{note}</Notice> : null}
      {children}
      <View className="flex-row gap-2">
        <Button
          label="Start navigation"
          variant="ghost"
          className="h-12 flex-1"
          onPress={() => openMaps(address, mapsApp)}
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

/** Confirms pickup by typing the order number printed on the bag. */
function PickupCheck({ job, onClose }: { job: Active; onClose: () => void }) {
  const [number, setNumber] = useState("");
  const pickedUp = useMutation(
    trpc.courier.markPickedUp.mutationOptions({
      onSuccess: () => {
        onClose();
        void refreshCourier();
      },
    }),
  );
  return (
    <Sheet onClose={onClose}>
      <View style={{ gap: 14, padding: 20 }}>
        <Text style={{ fontSize: 22, fontWeight: "700", color: colors.ink }}>
          Check the order number
        </Text>
        <Text style={{ fontSize: 16, color: colors.muted }}>
          Type the number on the bag or receipt, so you leave with the right
          order.
        </Text>
        <Field
          label="Order number"
          value={number}
          onChangeText={setNumber}
          keyboardType="number-pad"
          placeholder="1042"
          autoFocus
        />
        {pickedUp.error ? (
          <Text
            accessibilityRole="alert"
            style={{ color: "#B3261E", fontSize: 16 }}
          >
            {errorText(pickedUp.error)}
          </Text>
        ) : null}
        <Button
          label="Confirm pickup"
          busy={pickedUp.isPending}
          disabled={number.trim().length === 0}
          onPress={() =>
            pickedUp.mutate({
              deliveryId: job.id,
              orderNumber: Number(number.replace(/\D/g, "")),
            })
          }
        />
      </View>
    </Sheet>
  );
}

function ActiveDelivery({ job, onChat }: { job: Active; onChat: () => void }) {
  const arrived = useMutation(
    trpc.courier.markArrived.mutationOptions(mutationDefaults),
  );
  const delivered = useMutation(
    trpc.courier.markDelivered.mutationOptions(mutationDefaults),
  );
  const release = useMutation(
    trpc.courier.release.mutationOptions(mutationDefaults),
  );
  const [checking, setChecking] = useState(false);
  const atPickup = job.status === "claimed";
  const ready = job.orderStatus === "ready";
  const step = atPickup ? (job.arrivedAt ? 2 : 1) : 3;

  const me = useMyPosition();
  const pickup = place(job.pickup, job.pickup.name);
  const dropoff = place(job.dropoff, job.dropoff.name);
  const next = atPickup ? pickup : dropoff;
  const route = useRoute(
    me,
    next,
    job.vehicle === "foot" ? "walking" : "driving",
  );
  const map = next ? (
    <View className="gap-2">
      <TripMap
        stops={[{ ...next, letter: atPickup ? "R" : "C" }]}
        route={route}
        from={me}
        to={next}
        showsMe
      />
      <Muted>
        {route
          ? `About ${routeSummary(route)} from here.`
          : me
            ? "Finding the route."
            : "Turn on location to see your route here."}
      </Muted>
    </View>
  ) : null;

  return (
    <>
      <ScrollView contentContainerStyle={scrollContent}>
        <View className="flex-row items-center justify-between">
          <Chip tone="green">
            {`Step ${step} of 3 · ${step === 1 ? "Go to the restaurant" : step === 2 ? "Pick up" : "Drop off"}`}
          </Chip>
          <View className="items-end">
            <Text className="text-foreground text-lg font-bold">
              {formatCents(job.payCents)}
            </Text>
            <Muted>
              {formatCents(job.basePayCents)} + {formatCents(job.tipCents)} tip
            </Muted>
          </View>
        </View>

        {atPickup ? (
          <>
            <Stop
              label={`Pick up order #${job.orderNumber ?? ""}`}
              name={job.pickup.name}
              address={`${job.pickup.line1}, ${job.pickup.city}`}
              phone={job.pickup.phone}
              mapsApp={job.mapsApp}
            >
              {map}
            </Stop>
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
            mapsApp={job.mapsApp}
          >
            {map}
          </Stop>
        )}
        <Button
          label={
            job.unread > 0
              ? `Message ${job.dropoff.name.split(" ")[0]} · ${job.unread} new`
              : `Message ${job.dropoff.name.split(" ")[0]}`
          }
          variant={job.unread > 0 ? "primary" : "ghost"}
          onPress={onChat}
        />
      </ScrollView>

      <View className="border-border gap-2 border-t px-5 pt-4 pb-2">
        {atPickup ? (
          <>
            {job.arrivedAt ? (
              <Button
                label="I’ve picked it up"
                onPress={() => setChecking(true)}
              />
            ) : (
              <Button
                label="I’m at the restaurant"
                busy={arrived.isPending}
                onPress={() => arrived.mutate({ deliveryId: job.id })}
              />
            )}
            <Button
              label="I can’t do this delivery"
              variant="quiet"
              className="h-11"
              busy={release.isPending}
              onPress={() =>
                Alert.alert(
                  "Hand this delivery back?",
                  "It is offered to other drivers straight away.",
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
      {checking ? (
        <PickupCheck job={job} onClose={() => setChecking(false)} />
      ) : null}
    </>
  );
}

// -------------------------------------------------------------- Earnings

type Period = "today" | "week" | "month";
const PERIODS = [
  ["today", "Today"],
  ["week", "7 days"],
  ["month", "30 days"],
] as const;

function Earnings() {
  const q = useQuery(trpc.courier.earnings.queryOptions());
  const [period, setPeriod] = useState<Period>("week");
  if (q.isLoading) return <Spinner />;
  const e = q.data;
  if (!e) {
    return (
      <View className="flex-1 items-center justify-center gap-3 px-6">
        <Body className="text-center">We couldn’t load your earnings.</Body>
        <Button label="Try again" onPress={() => void q.refetch()} />
      </View>
    );
  }
  const t = e[period];
  return (
    <ScrollView contentContainerStyle={scrollContent}>
      <Choices options={PERIODS} value={period} onChange={setPeriod} />
      <View className="bg-accent gap-2 rounded-2xl p-4">
        <View>
          <Muted>Earned</Muted>
          <Text className="text-foreground text-3xl font-bold">
            {formatCents(t.payCents + t.tipCents)}
          </Text>
        </View>
        <Row label="Pay" value={formatCents(t.payCents)} />
        <Row label="Tips" value={formatCents(t.tipCents)} />
        <Row label="Deliveries" value={String(t.deliveries)} />
      </View>

      <Text className="text-foreground mt-2 text-xl font-bold">
        Pay statement
      </Text>
      {e.days.length === 0 ? (
        <Card className="items-center border-dashed py-8">
          <Muted className="text-center text-base">
            A line for each day you deliver appears here, with pay and tips
            shown separately.
          </Muted>
        </Card>
      ) : (
        <Card className="gap-0 py-1">
          {e.days.map((d, i) => (
            <View
              key={d.day.toISOString()}
              className={
                i > 0
                  ? "border-border flex-row items-center justify-between border-t py-3"
                  : "flex-row items-center justify-between py-3"
              }
            >
              <View>
                <Body className="font-semibold">{dayOf(d.day)}</Body>
                <Muted>
                  {d.deliveries}{" "}
                  {d.deliveries === 1 ? "delivery" : "deliveries"} ·{" "}
                  {formatCents(d.payCents)} pay · {formatCents(d.tipCents)} tips
                </Muted>
              </View>
              <Body className="font-semibold">
                {formatCents(d.payCents + d.tipCents)}
              </Body>
            </View>
          ))}
        </Card>
      )}

      <Text className="text-foreground mt-2 text-xl font-bold">Past trips</Text>
      {e.trips.length === 0 ? (
        <Card className="items-center border-dashed py-8">
          <Muted className="text-center text-base">
            Finished deliveries and what you earned for each appear here.
          </Muted>
        </Card>
      ) : (
        <Card className="gap-0 py-1">
          {e.trips.map((d, i) => (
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
                  {dayOf(d.deliveredAt)} · {timeOf(d.deliveredAt)}
                  {d.miles ? ` · ${d.miles} mi` : ""}
                </Muted>
              </View>
              <View className="items-end">
                <Body className="font-semibold">{formatCents(d.payCents)}</Body>
                <Muted>
                  {formatCents(d.basePayCents)} + {formatCents(d.tipCents)} tip
                </Muted>
              </View>
            </View>
          ))}
        </Card>
      )}
    </ScrollView>
  );
}

// --------------------------------------------------------------- Account

const DISTANCES = [
  [0, "Any"],
  [2, "2 mi"],
  [4, "4 mi"],
  [6, "6 mi"],
] as const;

function DrivingCard({ profile }: { profile: Profile }) {
  const save = useMutation(
    trpc.courier.updateProfile.mutationOptions(mutationDefaults),
  );
  const current = {
    vehicle: profile.vehicle,
    maxTripMiles: profile.maxTripMiles,
    avoidBridgesTunnels: profile.avoidBridgesTunnels,
    mapsApp: profile.mapsApp,
  };
  const change = (patch: Partial<typeof current>) =>
    save.mutate({ ...current, ...patch });
  return (
    <Card className="gap-4">
      <Text className="text-foreground text-lg font-bold">How you deliver</Text>
      <View className="gap-2">
        <Muted className="font-semibold">Vehicle</Muted>
        <Choices
          options={
            Object.entries(VEHICLE_LABEL) as [
              keyof typeof VEHICLE_LABEL,
              string,
            ][]
          }
          value={profile.vehicle}
          onChange={(vehicle) => change({ vehicle })}
        />
      </View>
      <View className="gap-2">
        <Muted className="font-semibold">Longest trip you’ll be offered</Muted>
        <Choices
          options={DISTANCES}
          value={
            DISTANCES.find(([d]) => d === (profile.maxTripMiles ?? 0))?.[0] ??
            null
          }
          onChange={(d) => change({ maxTripMiles: d === 0 ? null : d })}
        />
      </View>
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1">
          <Body className="font-semibold">Avoid bridges and tunnels</Body>
          <Muted>
            Saved now. Offers can only follow it once routes are mapped.
          </Muted>
        </View>
        <Switch
          accessibilityLabel="Avoid bridges and tunnels"
          value={profile.avoidBridgesTunnels}
          onValueChange={(v) => change({ avoidBridgesTunnels: v })}
          trackColor={{ true: colors.green, false: colors.line }}
        />
      </View>
      <View className="gap-2">
        <Muted className="font-semibold">Directions open in</Muted>
        <Choices
          options={[
            ["apple", "Apple Maps"],
            ["google", "Google Maps"],
          ]}
          value={profile.mapsApp}
          onChange={(mapsApp) => change({ mapsApp })}
        />
      </View>
    </Card>
  );
}

function Account({ me }: { me: Me }) {
  const profile = useQuery(trpc.courier.profile.queryOptions());
  const p = profile.data;
  return (
    <ScrollView
      contentContainerStyle={scrollContent}
      keyboardShouldPersistTaps="handled"
    >
      <ProfileCard me={me} />
      {p ? <DrivingCard profile={p} /> : null}
      {p ? (
        <Card className="gap-1.5">
          <Text className="text-foreground text-lg font-bold">
            How pay works
          </Text>
          <Muted className="text-base">
            Set by {p.operatorName}. Pay follows the trip from the restaurant to
            the customer, so every driver is offered the same amount.
          </Muted>
          <Row
            label="Per minute of the trip"
            value={formatCents(p.rates.payPerMinuteCents)}
          />
          <Row
            label="Minutes added for pickup and the door"
            value={String(p.rates.payHandlingMinutes)}
          />
          <Row label="Per mile" value={formatCents(p.rates.payPerMileCents)} />
          <Row
            label="Never less per hour, from accepting"
            value={formatCents(p.rates.minHourlyCents)}
          />
          <Muted>You keep the whole tip on top.</Muted>
        </Card>
      ) : null}
      <Card className="gap-2">
        <Text className="text-foreground text-lg font-bold">Payouts</Text>
        <Muted className="text-base">
          Test payments are on, so no money moves yet. Adding a bank account for
          weekly payouts arrives with real payments.
        </Muted>
      </Card>
      <Card className="gap-2">
        <Text className="text-foreground text-lg font-bold">Notifications</Text>
        <Muted className="text-base">
          Offers show while the app is open. Phone notifications are not
          switched on yet.
        </Muted>
      </Card>
      <AccountEnd />
    </ScrollView>
  );
}

// ------------------------------------------------------------------ Shell

const COURIER_TABS = [
  ["deliveries", "Deliveries"],
  ["earnings", "Earnings"],
  ["account", "Account"],
] as const;
type CourierTab = (typeof COURIER_TABS)[number][0];

export function CourierApp({ me }: { me: Me }) {
  const [tab, setTab] = useState<CourierTab>("deliveries");
  const [chatting, setChatting] = useState(false);
  const home = useQuery({
    ...trpc.courier.home.queryOptions(),
    refetchInterval: 3000,
  });
  const active = useQuery({
    ...trpc.courier.active.queryOptions(),
    refetchInterval: 4000,
  });
  const job = active.data;
  // On a delivery the position keeps flowing in the background, so the
  // customer can follow along. Otherwise it is only read while online and
  // the app is open, to offer the closest deliveries first.
  useDriverTracking(
    job
      ? "delivery"
      : home.data && home.data.state !== "offline"
        ? "online"
        : "off",
  );

  if (job?.orderId && chatting) {
    return (
      <ChatScreen
        orderId={job.orderId}
        backLabel="Delivery"
        onBack={() => {
          setChatting(false);
          void refreshCourier();
        }}
      />
    );
  }

  return (
    <Screen>
      <Header
        eyebrow={home.data?.coopName ?? " "}
        title={
          job
            ? job.status === "claimed"
              ? job.arrivedAt
                ? "Pick up the order"
                : "Head to the restaurant"
              : "Deliver the order"
            : tab === "earnings"
              ? "Earnings"
              : tab === "account"
                ? "Your account"
                : `Hi, ${me.name.split(" ")[0] ?? "there"}`
        }
      />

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
            <Spinner />
          )}
        </View>
      ) : job ? (
        <ActiveDelivery job={job} onChat={() => setChatting(true)} />
      ) : (
        <>
          <View className="flex-1">
            {tab === "deliveries" ? (
              <Deliveries home={home.data} />
            ) : tab === "earnings" ? (
              <Earnings />
            ) : (
              <Account me={me} />
            )}
          </View>
          <Tabs tabs={COURIER_TABS} value={tab} onChange={setTab} />
        </>
      )}
    </Screen>
  );
}
