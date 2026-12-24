import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Keyboard,
  Linking,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  View,
} from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";

import {
  contactText,
  countdown,
  DOOR_WAIT_MINUTES,
  errorText,
  formatCents,
  ratingText,
  VEHICLE_LABEL,
} from "@opendash/validators";

import type { RouterOutputs } from "~/utils/api";
import {
  announce,
  buzz,
  playSound,
  stopSound,
  useNewIds,
  useRepeat,
} from "~/utils/alerts";
import { queryClient, trpc } from "~/utils/api";
import { useDriverTracking, useMyPosition } from "~/utils/tracking";
import { AccountEnd, ProfileCard } from "./account";
import { ChatScreen } from "./chat";
import { Header, Tabs } from "./header";
import { place, routeSummary, TripMap, useRoute } from "./map";
import { SoundCard } from "./sound-card";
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
  OptionRow,
  Row,
  Screen,
  scrollContent,
  Sheet,
  SheetError,
  SheetText,
  SheetTitle,
  Spinner,
  timeOf,
  Title,
  useNow,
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

/** An amount as it is said out loud: "$4", not "$4.00". */
function spoken(cents: number) {
  return formatCents(cents).replace(/\.00$/, "");
}

/**
 * One delivery offered to this driver alone, with a countdown. It takes over
 * the whole screen from any tab, with the buttons always in reach, so it can
 * be read and answered at a glance.
 */
function OfferScreen({
  offer,
  loud,
  onExpired,
}: {
  offer: Offer;
  /** False when the offer was already there when the app opened. */
  loud: boolean;
  onExpired: () => void;
}) {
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
  const answering = respond.isPending || respond.isSuccess;

  useRepeat(loud && left > 0 && !answering, 3000, () => {
    buzz("strong");
    void playSound("offer", "driver");
  });
  // Said twice on the way down, not on every tick.
  const warning = seconds > 10 ? null : seconds > 5 ? 10 : seconds > 0 ? 5 : 0;
  useEffect(() => {
    if (warning && !answering) announce(`${warning} seconds left.`);
  }, [warning, answering]);

  const over = left === 0 && !answering;
  const expired = useRef(onExpired);
  useEffect(() => {
    expired.current = onExpired;
  });
  useEffect(() => {
    if (over) expired.current();
  }, [over]);

  const answer = (accept: boolean) => {
    stopSound("offer");
    respond.mutate({ offerId: offer.offerId, accept });
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={{ gap: 20, padding: 20, paddingTop: 16 }}
      >
        <View className="flex-row items-end justify-between gap-3">
          <Title>New offer</Title>
          <Text
            accessibilityLabel={`${seconds} seconds left to answer`}
            className="text-foreground text-3xl font-bold"
          >
            {seconds}s
          </Text>
        </View>
        <View
          style={{
            height: 10,
            borderRadius: 5,
            backgroundColor: colors.line,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              height: 10,
              width: `${total > 0 ? Math.min(100, (left / total) * 100) : 0}%`,
              backgroundColor: colors.green,
            }}
          />
        </View>
        <JobFacts job={offer} />
      </ScrollView>
      <View className="border-border gap-3 border-t px-5 pt-4 pb-2">
        <Button
          label="Accept"
          className="h-16"
          busy={respond.isPending && respond.variables.accept}
          disabled={answering || left === 0}
          onPress={() => answer(true)}
        />
        <Button
          label="Decline"
          variant="ghost"
          disabled={answering}
          onPress={() => answer(false)}
        />
        <Muted className="text-center">
          Declining never counts against you.
        </Muted>
      </View>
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

/** Says what became of a delivery that ended before they delivered it. */
function EndedCard({
  ended: e,
  onClose,
}: {
  ended: NonNullable<Home["ended"]>;
  onClose: () => void;
}) {
  const why = e.reason?.replace(/[.!?]+$/, "");
  const paid = formatCents(e.payCents);
  return (
    <Card className="gap-3">
      <Text className="text-foreground text-lg font-bold">
        {e.outcome === "delivered"
          ? `Order #${e.orderNumber} is done`
          : e.outcome === "cancelled"
            ? `Order #${e.orderNumber} was cancelled`
            : `Order #${e.orderNumber} was not delivered`}
      </Text>
      <Body>
        {e.outcome === "delivered"
          ? `OpenDash marked it delivered for you. You earned ${paid}.`
          : e.outcome === "cancelled"
            ? `${why ? `${why}. ` : ""}You don’t need to go there. ${
                e.payCents > 0
                  ? `You are paid ${paid} because you had already accepted.`
                  : ""
              }`
            : `${why ? `OpenDash ended it: ${why}. ` : ""}The customer has been told and refunded. You are still paid ${paid} for the trip. OpenDash may call you about the food.`}
      </Body>
      <Button label="OK" variant="ghost" className="h-12" onPress={onClose} />
    </Card>
  );
}

function Deliveries({ home }: { home: Home }) {
  const [closed, setClosed] = useState<string | null>(null);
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
      {home.ended && home.ended.id !== closed ? (
        <EndedCard
          ended={home.ended}
          onClose={() => setClosed(home.ended?.id ?? null)}
        />
      ) : null}

      {home.paused ? (
        <Card className="gap-1">
          <Text
            accessibilityRole="header"
            className="text-foreground text-lg font-bold"
          >
            Your account is paused
          </Text>
          <Body>{contactText(home.paused)}</Body>
          <Muted className="text-base">
            You won’t be offered deliveries for now. What you earned is still
            under Earnings.
          </Muted>
        </Card>
      ) : (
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
      )}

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

      {home.paused ? null : !online ? (
        <Card className="items-center border-dashed py-8">
          <Muted className="text-center text-base">
            You won’t be offered deliveries while you’re offline.
          </Muted>
        </Card>
      ) : home.open.length === 0 ? (
        <Card className="items-center border-dashed py-8">
          <Body className="font-semibold">Waiting for an offer</Body>
          <Muted className="mt-1 text-center">
            The closest driver is asked first. When it is your turn, the offer
            fills the screen with a timer.
          </Muted>
        </Card>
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

/** The wait at the door: how long is left and what the driver may do then. */
function DoorWaitCard({
  job,
  wait,
  onChat,
}: {
  job: Active;
  wait: NonNullable<Active["doorWait"]>;
  onChat: () => void;
}) {
  const leave = useMutation(
    trpc.courier.leaveAtDoor.mutationOptions(mutationDefaults),
  );
  const now = useNow();
  const over = now >= wait.until.getTime();
  const customer = job.dropoff.name.split(" ")[0] ?? "the customer";
  const phone = job.dropoff.phone;
  return (
    <Card className="gap-3">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="text-foreground flex-1 text-lg font-bold">
          {wait.answered
            ? `${customer} wrote back`
            : over
              ? "You can leave it now"
              : `Waiting for ${customer}`}
        </Text>
        {over ? null : (
          <Text
            accessibilityLabel={`${countdown(wait.until, now)} left`}
            className="text-foreground text-2xl font-bold"
          >
            {countdown(wait.until, now)}
          </Text>
        )}
      </View>
      <Body>
        {wait.answered
          ? `Read the message, then hand over the food and mark it delivered.${over ? " If nobody comes, you can leave it at the door." : ""}`
          : over
            ? `${customer} didn’t answer. Put the food by the door, out of the way. It counts as delivered and you are paid in full.`
            : `We told ${customer} you are at the door. Try calling too. When the time is up you can leave the food at the door.`}
      </Body>
      <View className="flex-row gap-2">
        <Button
          label={job.unread > 0 ? `Message · ${job.unread} new` : "Message"}
          variant={wait.answered && job.unread > 0 ? "primary" : "ghost"}
          className="h-12 flex-1"
          onPress={onChat}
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
      {over ? (
        <Button
          label="Leave it at the door"
          variant={wait.answered ? "ghost" : "primary"}
          busy={leave.isPending}
          onPress={() => leave.mutate({ deliveryId: job.id })}
        />
      ) : null}
    </Card>
  );
}

const CANT_DELIVER = {
  driver_issue: {
    label: "I can’t finish this delivery",
    hint: "Your bike broke, or there was an accident",
    next: "If anyone is hurt, call 911 first. You go offline so you aren’t sent another delivery. Go online again when you’re ready.",
  },
  food_issue: {
    label: "Something happened to the food",
    hint: "It spilled, got damaged or went missing",
    next: "You stay online for the next delivery.",
  },
} as const;

/** What to do when the food can't be handed over. */
function CantDeliver({
  job,
  onChat,
  onClose,
}: {
  job: Active;
  onChat: () => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState<
    "choose" | "no_answer" | keyof typeof CANT_DELIVER
  >("choose");
  const options = {
    onSuccess: () => {
      onClose();
      void refreshCourier();
    },
    onError: () => void refreshCourier(),
  };
  const wait = useMutation(trpc.courier.startDoorWait.mutationOptions(options));
  const fail = useMutation(trpc.courier.cantDeliver.mutationOptions(options));
  const customer = job.dropoff.name.split(" ")[0] ?? "the customer";
  const phone = job.dropoff.phone;
  const error = wait.error ?? fail.error;

  return (
    <Sheet onClose={onClose}>
      <ScrollView contentContainerStyle={{ gap: 14, padding: 20 }}>
        {step === "choose" ? (
          <>
            <SheetTitle>What’s wrong?</SheetTitle>
            {job.doorWait ? null : (
              <OptionRow
                label="Customer isn’t answering"
                hint="You’re at the door and nobody comes"
                onPress={() => setStep("no_answer")}
              />
            )}
            {(["driver_issue", "food_issue"] as const).map((key) => (
              <OptionRow
                key={key}
                label={CANT_DELIVER[key].label}
                hint={CANT_DELIVER[key].hint}
                onPress={() => setStep(key)}
              />
            ))}
          </>
        ) : step === "no_answer" ? (
          <>
            <SheetTitle>{`Try to reach ${customer} first`}</SheetTitle>
            <SheetText>
              Send a message or call. People often just miss the bell.
            </SheetText>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button
                label="Message"
                variant="ghost"
                className="h-12 flex-1"
                onPress={() => {
                  onClose();
                  onChat();
                }}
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
            <SheetText>
              {`Still no answer? Start a ${DOOR_WAIT_MINUTES}-minute wait at the door. We tell ${customer} you’re there. When the time is up you can leave the food, and it counts as delivered.`}
            </SheetText>
            {error ? <SheetError>{errorText(error)}</SheetError> : null}
            <Button
              label={`Start the ${DOOR_WAIT_MINUTES}-minute wait`}
              busy={wait.isPending}
              onPress={() => wait.mutate({ deliveryId: job.id })}
            />
          </>
        ) : (
          <>
            <SheetTitle>{CANT_DELIVER[step].label}</SheetTitle>
            <SheetText>
              {`This ends the delivery and can’t be undone. ${customer} is told and refunded in full, and OpenDash is alerted.`}
            </SheetText>
            <SheetText>
              {`You are still paid ${formatCents(job.basePayCents)} or more for the trip.${job.tipCents > 0 ? ` The ${formatCents(job.tipCents)} tip goes back to ${customer}.` : ""}`}
            </SheetText>
            <SheetText>{CANT_DELIVER[step].next}</SheetText>
            {error ? <SheetError>{errorText(error)}</SheetError> : null}
            <Button
              label="End this delivery"
              busy={fail.isPending}
              onPress={() => fail.mutate({ deliveryId: job.id, reason: step })}
            />
            <Button
              label="Go back"
              variant="quiet"
              className="h-11"
              disabled={fail.isPending}
              onPress={() => setStep("choose")}
            />
          </>
        )}
      </ScrollView>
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
  const [stuck, setStuck] = useState(false);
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
      {(atPickup ? job.pickup : job.dropoff).approximate ? (
        <Notice>
          Approximate location. The pin shows the middle of the ZIP code, so go
          by the written address.
        </Notice>
      ) : null}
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

        {job.doorWait ? (
          <DoorWaitCard job={job} wait={job.doorWait} onChat={onChat} />
        ) : null}
        {atPickup && job.delayMinutes ? (
          <Notice>
            {`${job.pickup.name} needs about ${job.delayMinutes} more minutes. The order should be ready around ${timeOf(job.estimatedReadyAt)}, so there’s no rush.`}
          </Notice>
        ) : null}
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
        {job.doorWait ? null : (
          <Button
            label={
              job.unread > 0
                ? `Message ${job.dropoff.name.split(" ")[0]} · ${job.unread} new`
                : `Message ${job.dropoff.name.split(" ")[0]}`
            }
            variant={job.unread > 0 ? "primary" : "ghost"}
            onPress={onChat}
          />
        )}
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
          <>
            <Button
              label="Mark delivered"
              busy={delivered.isPending}
              onPress={() => delivered.mutate({ deliveryId: job.id })}
            />
            <Button
              label="Can’t deliver?"
              variant="quiet"
              className="h-11"
              onPress={() => setStuck(true)}
            />
          </>
        )}
      </View>
      {checking ? (
        <PickupCheck job={job} onClose={() => setChecking(false)} />
      ) : null}
      {stuck ? (
        <CantDeliver
          job={job}
          onChat={onChat}
          onClose={() => setStuck(false)}
        />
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
      <Card className="gap-0.5">
        <Text className="text-foreground text-lg font-bold">
          What customers think
        </Text>
        <Body className="font-semibold">{ratingText(e.rating)}</Body>
        <Muted>From your last 100 deliveries. It never affects your pay.</Muted>
      </Card>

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
                  {dayOf(d.endedAt)} · {timeOf(d.endedAt)}
                  {d.outcome === "cancelled"
                    ? " · Cancelled"
                    : d.outcome === "failed"
                      ? " · Not delivered"
                      : d.miles
                        ? ` · ${d.miles} mi`
                        : ""}
                </Muted>
              </View>
              <View className="items-end">
                <Body className="font-semibold">{formatCents(d.payCents)}</Body>
                <Muted>
                  {d.outcome === "delivered"
                    ? `${formatCents(d.basePayCents)} + ${formatCents(d.tipCents)} tip`
                    : d.outcome === "cancelled"
                      ? "Cancellation pay"
                      : "Trip pay"}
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
      <SoundCard owner="driver" />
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

  // An offer covers whatever tab the driver is on until it is answered or
  // its time is up.
  const [loudOffer, setLoudOffer] = useState<string | null>(null);
  const [expiredOffer, setExpiredOffer] = useState<string | null>(null);
  const [missed, setMissed] = useState(false);
  const pending = home.data?.offer ?? null;
  const offer =
    !job && pending && pending.offerId !== expiredOffer ? pending : null;
  useNewIds(home.data ? (offer ? [offer.offerId] : []) : undefined, () => {
    if (!offer) return;
    setLoudOffer(offer.offerId);
    setMissed(false);
    Keyboard.dismiss();
    announce(
      `New offer. ${spoken(offer.payCents)} including ${offer.tipCents > 0 ? `${spoken(offer.tipCents)} tip` : "no tip"}.${offer.miles ? ` ${offer.miles} miles.` : ""}`,
    );
  });

  useNewIds(
    job ? job.unreadIds : active.isSuccess ? [] : undefined,
    () => {
      // They are already reading it.
      if (!job || chatting) return;
      buzz("light");
      void playSound("update", "driver");
      announce(`New message from ${job.dropoff.name.split(" ")[0]}.`);
    },
    job?.id,
  );
  // Scoped to the delivery, so taking food that is already waiting is quiet.
  useNewIds(
    active.isSuccess
      ? job?.status === "claimed" && job.orderStatus === "ready"
        ? ["ready"]
        : []
      : undefined,
    () => {
      if (!job) return;
      buzz("light");
      void playSound("update", "driver");
      announce(
        `Order ${job.orderNumber ?? ""} is ready for pickup at ${job.pickup.name}.`,
      );
    },
    job?.id,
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
      {/* The rest stays loaded underneath, so nothing half typed is lost. The
          header goes, which also closes the account list if it was open. */}
      {offer ? (
        <OfferScreen
          key={offer.offerId}
          offer={offer}
          loud={loudOffer === offer.offerId}
          onExpired={() => {
            setExpiredOffer(offer.offerId);
            setMissed(true);
            stopSound("offer");
            announce("Time is up. The offer went to another driver.");
            void refreshCourier();
          }}
        />
      ) : (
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
      )}

      <View style={{ flex: 1, display: offer ? "none" : "flex" }}>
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
          <>
            {home.data.paused ? (
              <View className="px-5 pb-4">
                <Notice>
                  {`Your account is paused. Please finish this delivery as usual. You won’t get new ones after it. ${contactText(home.data.paused)}`}
                </Notice>
              </View>
            ) : null}
            <ActiveDelivery job={job} onChat={() => setChatting(true)} />
          </>
        ) : (
          <>
            {missed ? (
              <View className="gap-2 px-5 pb-4">
                <Notice>
                  You missed an offer. The time ran out, so it went to another
                  driver. It doesn’t count against you.
                </Notice>
                <Button
                  label="OK"
                  variant="ghost"
                  className="h-12"
                  onPress={() => setMissed(false)}
                />
              </View>
            ) : null}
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
      </View>
    </Screen>
  );
}
