import { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  Linking,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";

import {
  contactText,
  countdown,
  DOOR_WAIT_MINUTES,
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
import {
  useDriverTracking,
  useLocationOff,
  useMyPosition,
} from "~/utils/tracking";
import { AccountEnd, ProfileCard } from "./account";
import { ChatScreen } from "./chat";
import { Header, Tabs } from "./header";
import { metersBetween, place, routeSummary, TripMap, useRoute } from "./map";
import { SoundCard } from "./sound-card";
import {
  Body,
  Button,
  Card,
  CardTitle,
  Chip,
  Choices,
  colors,
  ConfirmSheet,
  ConnectionBanner,
  dayOf,
  ErrorLine,
  Field,
  FormScroll,
  Heading,
  LoadState,
  Muted,
  Notice,
  OptionRow,
  Refresh,
  refusal,
  Row,
  Screen,
  scrollContent,
  Sheet,
  SheetsCovered,
  SheetText,
  SheetTitle,
  Spinner,
  timeOf,
  Title,
  Toggle,
  TopNotice,
  useBack,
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

/** Whatever happens, the screen catches up. Failures show by the button. */
const mutationDefaults = {
  onSuccess: refreshCourier,
  onError: () => void refreshCourier(),
};

function openMaps(address: string, app: "apple" | "google") {
  const to = encodeURIComponent(address);
  void Linking.openURL(
    app === "google"
      ? `https://www.google.com/maps/dir/?api=1&destination=${to}`
      : `http://maps.apple.com/?daddr=${to}`,
  );
}

/** What to say, and offer, when the phone won't tell us where it is. */
function LocationOff({ children }: { children: string }) {
  if (!useLocationOff()) return null;
  return (
    <View className="bg-warn gap-3 rounded-2xl p-4">
      <Text
        accessibilityRole="alert"
        className="text-warn-foreground text-base font-semibold"
      >
        {children}
      </Text>
      <Button
        label="Open Settings"
        size="small"
        onPress={() => void Linking.openSettings()}
      />
    </View>
  );
}

// ------------------------------------------------------------ Deliveries

/** "0.6 mi to the restaurant, then 2.1 mi to the customer" */
function distanceText(job: Job, toPickup: number | null) {
  if (job.miles == null) return "Distance not known yet";
  return toPickup == null
    ? `${job.miles} mi from the restaurant to the customer`
    : `${toPickup} mi to the restaurant, then ${job.miles} mi to the customer`;
}

/**
 * How far this driver is from the restaurant. The server goes by the last
 * position it was sent, so it only counts while the phone is sending one.
 */
function usePickupMiles(job: Job) {
  return useMyPosition() ? job.pickupMiles : null;
}

/** Everything a driver needs to decide: pay first, then how far, then where. */
function JobFacts({ job, big = false }: { job: Job; big?: boolean }) {
  const toPickup = usePickupMiles(job);
  const { height, fontScale } = useWindowDimensions();
  const pickup = place(job.pickupPoint, job.pickupName);
  const dropoff = place(job.dropoffPoint, "Customer");
  // What is left over once the words and buttons have their room.
  const room = Math.min(260, height - 640);
  return (
    <View className="gap-4">
      <View>
        <Text
          accessibilityLabel={`${formatCents(job.payCents)} in total`}
          style={{
            fontSize: big ? 60 : 34,
            lineHeight: big ? 66 : 40,
            fontWeight: "800",
            color: colors.ink,
          }}
          adjustsFontSizeToFit
          numberOfLines={1}
        >
          {formatCents(job.payCents)}
        </Text>
        <Text style={{ fontSize: big ? 18 : 16, color: colors.muted }}>
          {job.tipCents > 0
            ? `${formatCents(job.basePayCents)} pay + ${formatCents(job.tipCents)} tip`
            : `${formatCents(job.basePayCents)} pay, no tip`}
        </Text>
      </View>
      <View className="gap-0.5">
        <Text
          style={{
            fontSize: big ? 20 : 17,
            fontWeight: "700",
            color: colors.ink,
          }}
        >
          {distanceText(job, toPickup)}
        </Text>
        {job.minutes == null ? null : (
          <Text style={{ fontSize: big ? 18 : 16, color: colors.muted }}>
            {`About ${job.minutes} min from restaurant to customer`}
          </Text>
        )}
      </View>
      {big && pickup && dropoff && room >= 120 && fontScale <= 1.3 ? (
        <TripMap
          still
          stops={[
            { ...pickup, letter: "R" },
            { ...dropoff, letter: "C" },
          ]}
          route={null}
          from={pickup}
          to={dropoff}
          height={room}
        />
      ) : null}
      <Place
        letter="R"
        label="Pick up"
        name={job.pickupName}
        address={`${job.pickupLine1}, ${job.pickupCity}`}
        note={
          job.orderStatus === "ready"
            ? "Ready now"
            : job.estimatedReadyAt
              ? `Ready around ${timeOf(job.estimatedReadyAt)}`
              : "Being prepared"
        }
      />
      <Place
        letter="C"
        label="Drop off"
        address={[job.dropoffLine1, job.dropoffLine2, job.dropoffCity]
          .filter(Boolean)
          .join(", ")}
      />
    </View>
  );
}

/** One end of a trip, with the same letter as its pin on the map. */
function Place({
  letter,
  label,
  name,
  address,
  note,
}: {
  letter: string;
  label: string;
  name?: string;
  address: string;
  note?: string;
}) {
  return (
    <View
      accessible
      accessibilityLabel={[label, name, address, note]
        .filter(Boolean)
        .join(". ")}
      className="flex-row gap-3"
    >
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 16,
          borderWidth: 2,
          borderColor: colors.green,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text
          allowFontScaling={false}
          style={{ fontSize: 14, fontWeight: "700", color: colors.green }}
        >
          {letter}
        </Text>
      </View>
      <View className="flex-1">
        <Muted>{label}</Muted>
        {name ? <CardTitle>{name}</CardTitle> : null}
        <Body>{address}</Body>
        {note ? <Muted className="text-base">{note}</Muted> : null}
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
  sentAt,
  loud,
  onExpired,
  onRefused,
}: {
  offer: Offer;
  /** When the server's count of seconds arrived on this phone. */
  sentAt: number;
  /** False when the offer was already there when the app opened. */
  loud: boolean;
  onExpired: () => void;
  onRefused: (why: string) => void;
}) {
  const respond = useMutation(
    trpc.courier.respondToOffer.mutationOptions({
      onSuccess: refreshCourier,
      onError: (e) => {
        const why = refusal(e);
        if (why) onRefused(why);
        void refreshCourier();
      },
    }),
  );
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  // Counted down from the seconds the server sent, because the phone's clock
  // may be set wrong. Fixed at the start, so a later poll can't make it jump.
  const [deadline] = useState(() => sentAt + offer.secondsLeft * 1000);
  const total = offer.expiresAt.getTime() - offer.offeredAt.getTime();
  const left = Math.max(0, deadline - now);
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
        <Title>New offer</Title>
        <View
          accessible
          accessibilityRole="timer"
          accessibilityLabel={`${seconds} seconds left to answer`}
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
        <JobFacts job={offer} big />
      </ScrollView>
      <View className="border-border gap-3 border-t px-5 pt-4 pb-2">
        <ErrorLine error={respond.error} />
        <Button
          label={answering ? "Accept" : `Accept · ${seconds}s`}
          accessibilityLabel="Accept this delivery"
          size="large"
          busy={respond.isPending && respond.variables.accept}
          disabled={answering || left === 0}
          onPress={() => answer(true)}
        />
        <Button
          label="Decline"
          accessibilityLabel="Decline this delivery"
          variant="ghost"
          disabled={answering}
          onPress={() => answer(false)}
        />
        <Muted className="text-center text-base">
          Declining never counts against you.
        </Muted>
      </View>
    </View>
  );
}

function OpenDelivery({
  job,
  onRefused,
}: {
  job: Job;
  onRefused: (why: string) => void;
}) {
  const claim = useMutation(
    trpc.courier.claim.mutationOptions({
      onSuccess: refreshCourier,
      onError: (e) => {
        const why = refusal(e);
        if (why) onRefused(why);
        void refreshCourier();
      },
    }),
  );
  const failed = claim.error && !refusal(claim.error) ? claim.error : null;
  return (
    <Card className="gap-3">
      <JobFacts job={job} />
      <ErrorLine error={failed} />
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
      <CardTitle>
        {e.outcome === "delivered"
          ? `Order #${e.orderNumber} is done`
          : e.outcome === "cancelled"
            ? `Order #${e.orderNumber} was cancelled`
            : `Order #${e.orderNumber} was not delivered`}
      </CardTitle>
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
      <Button label="OK" variant="ghost" size="small" onPress={onClose} />
    </Card>
  );
}

function Deliveries({
  home,
  onRefused,
}: {
  home: Home;
  onRefused: (why: string) => void;
}) {
  const [closed, setClosed] = useState<string | null>(null);
  const setOnline = useMutation(
    trpc.courier.setOnline.mutationOptions(mutationDefaults),
  );
  const online = home.state !== "offline";

  return (
    <ScrollView
      contentContainerStyle={scrollContent}
      refreshControl={<Refresh onRefresh={refreshCourier} />}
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
        <Card className="gap-2">
          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-1 gap-0.5">
              <CardTitle>
                {online ? "You’re online" : "You’re offline"}
              </CardTitle>
              <Muted className="text-base">
                {online
                  ? "Deliveries are offered to you one at a time."
                  : "Go online to be offered deliveries."}
              </Muted>
            </View>
            <Toggle
              label="Online"
              value={setOnline.isPending ? setOnline.variables.online : online}
              disabled={setOnline.isPending}
              onChange={(next) => setOnline.mutate({ online: next })}
            />
          </View>
          <ErrorLine error={setOnline.error} />
        </Card>
      )}

      {online && !home.paused ? (
        <LocationOff>
          Location is off, so closer drivers are asked first.
        </LocationOff>
      ) : null}

      <View className="bg-accent flex-row flex-wrap gap-3 rounded-2xl p-4">
        <View accessible className="flex-1">
          <Muted>Earned today</Muted>
          <Text className="text-foreground text-2xl font-bold">
            {formatCents(home.today.earnedCents)}
          </Text>
        </View>
        <View accessible className="flex-1">
          <Muted>Deliveries today</Muted>
          <Text className="text-foreground text-2xl font-bold">
            {home.today.deliveries}
          </Text>
        </View>
      </View>

      {home.paused ? null : !online ? (
        <Card className="items-center border-dashed py-8">
          <Body className="text-center font-semibold">Ready to deliver?</Body>
          <Muted className="mt-1 text-center text-base">
            Switch on Online above. Offers come to you, and you see the pay
            before you say yes.
          </Muted>
        </Card>
      ) : home.open.length === 0 ? (
        <Card className="items-center border-dashed py-8">
          <Body className="font-semibold">Waiting for an offer</Body>
          <Muted className="mt-1 text-center text-base">
            Keep the app open. The closest driver is asked first. When it is
            your turn, the offer fills the screen with a timer.
          </Muted>
        </Card>
      ) : (
        <>
          <View className="mt-2 gap-0.5">
            <Heading>Still needs a driver</Heading>
            <Muted className="text-base">
              Open to every driver nearby. First to take it gets it.
            </Muted>
          </View>
          {home.open.map((job) => (
            <OpenDelivery key={job.id} job={job} onRefused={onRefused} />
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
  note,
  mapsApp,
  travelling,
  contact,
  children,
}: {
  label: string;
  name: string;
  address: string;
  note?: string | null;
  mapsApp: "apple" | "google";
  /** Still on the way there, so getting directions is the main thing to do. */
  travelling: boolean;
  /** Ways to reach someone, under the address. */
  contact: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <Card className="gap-3">
      <View className="gap-1">
        <Muted className="text-base font-semibold">{label}</Muted>
        <Text
          accessibilityRole="header"
          className="text-foreground text-2xl font-bold"
        >
          {name}
        </Text>
        <Text className="text-foreground text-lg">{address}</Text>
      </View>
      <Button
        label="Start navigation"
        accessibilityHint={`Opens ${mapsApp === "google" ? "Google" : "Apple"} Maps`}
        variant={travelling ? "primary" : "ghost"}
        onPress={() => openMaps(address, mapsApp)}
      />
      {note ? <Notice>{`Customer note: ${note}`}</Notice> : null}
      <View className="flex-row flex-wrap gap-2">{contact}</View>
      {children}
    </Card>
  );
}

function CallButton({ who, phone }: { who: string; phone: string | null }) {
  if (!phone) return null;
  return (
    <Button
      label={`Call ${who}`}
      variant="ghost"
      size="small"
      flex={1}
      onPress={() => void Linking.openURL(`tel:${phone}`)}
    />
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
    <Sheet
      onClose={onClose}
      footer={
        <>
          <ErrorLine error={pickedUp.error} />
          <Button
            label={
              number.trim() ? "Confirm pickup" : "Type the order number first"
            }
            busy={pickedUp.isPending}
            disabled={number.trim().length === 0}
            onPress={() =>
              pickedUp.mutate({
                deliveryId: job.id,
                orderNumber: Number(number.replace(/\D/g, "")),
              })
            }
          />
        </>
      }
    >
      <SheetTitle>Check the order number</SheetTitle>
      <SheetText>
        Type the number on the bag or receipt, so you leave with the right
        order.
      </SheetText>
      <Field
        label="Order number"
        value={number}
        onChangeText={setNumber}
        keyboardType="number-pad"
        autoFocus
      />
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
          label="Message"
          badge={job.unread}
          variant={wait.answered && job.unread > 0 ? "primary" : "ghost"}
          size="small"
          flex={1}
          onPress={onChat}
        />
        <CallButton who={customer} phone={phone} />
      </View>
      <ErrorLine error={leave.error} />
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
              badge={job.unread}
              variant="ghost"
              size="small"
              flex={1}
              onPress={() => {
                onClose();
                onChat();
              }}
            />
            <CallButton who={customer} phone={phone} />
          </View>
          <SheetText>
            {`Still no answer? Start a ${DOOR_WAIT_MINUTES}-minute wait at the door. We tell ${customer} you’re there. When the time is up you can leave the food, and it counts as delivered.`}
          </SheetText>
          <ErrorLine error={error} />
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
          <ErrorLine error={error} />
          <Button
            label="End this delivery"
            busy={fail.isPending}
            onPress={() => fail.mutate({ deliveryId: job.id, reason: step })}
          />
          <Button
            label="Go back"
            variant="ghost"
            disabled={fail.isPending}
            onPress={() => setStep("choose")}
          />
        </>
      )}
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
  const [asking, setAsking] = useState<
    "number" | "delivered" | "release" | "stuck" | null
  >(null);
  const close = () => setAsking(null);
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
  // Until they are there, the way there comes first.
  const near = !!me && !!next && metersBetween(me, next) < 150;
  const travelling = !near && !job.doorWait && !(atPickup && job.arrivedAt);
  const customer = job.dropoff.name.split(" ")[0] ?? "the customer";
  const dropoffLine = [job.dropoff.line1, job.dropoff.line2]
    .filter(Boolean)
    .join(", ");
  const message = (
    <Button
      label={`Message ${customer}`}
      variant="ghost"
      size="small"
      flex={1}
      badge={job.unread}
      onPress={onChat}
    />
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
      <Muted className="text-base">
        {route
          ? `About ${routeSummary(route)} from here.`
          : me
            ? "Finding the route…"
            : "Your route shows here when location is on."}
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
      <ScrollView
        contentContainerStyle={scrollContent}
        refreshControl={<Refresh onRefresh={refreshCourier} />}
      >
        <View className="flex-row items-center justify-between gap-3">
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

        <LocationOff>
          {`Location is off, so ${customer} can’t see you coming.`}
        </LocationOff>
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
            <Chip tone={ready ? "green" : "amber"}>
              {ready
                ? "The order is ready"
                : job.estimatedReadyAt
                  ? `Ready around ${timeOf(job.estimatedReadyAt)}`
                  : "Being prepared"}
            </Chip>
            <Stop
              label={`Pick up order #${job.orderNumber ?? ""}`}
              name={job.pickup.name}
              address={`${job.pickup.line1}, ${job.pickup.city}`}
              mapsApp={job.mapsApp}
              travelling={travelling}
              contact={
                <>
                  <CallButton who="restaurant" phone={job.pickup.phone} />
                  {message}
                </>
              }
            >
              {map}
            </Stop>
            <Card className="gap-2">
              <CardTitle>Check the bag</CardTitle>
              {job.items.map((i) => (
                <View key={i.id}>
                  <Body>
                    <Text className="font-bold">{i.quantity} × </Text>
                    {i.name}
                  </Body>
                  {i.options.length > 0 ? (
                    <Muted className="text-base">{i.options.join(", ")}</Muted>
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
            note={job.dropoff.notes}
            mapsApp={job.mapsApp}
            travelling={travelling}
            contact={
              job.doorWait ? null : (
                <>
                  {message}
                  <CallButton who={customer} phone={job.dropoff.phone} />
                </>
              )
            }
          >
            {map}
          </Stop>
        )}
      </ScrollView>

      <View className="border-border gap-2 border-t px-5 pt-4 pb-2">
        {atPickup ? (
          <>
            <ErrorLine error={arrived.error} />
            {job.arrivedAt ? (
              <Button
                label="I’ve picked it up"
                size="large"
                onPress={() => setAsking("number")}
              />
            ) : (
              <Button
                label="I’m at the restaurant"
                size="large"
                variant={travelling ? "ghost" : "primary"}
                busy={arrived.isPending}
                onPress={() => arrived.mutate({ deliveryId: job.id })}
              />
            )}
            <Button
              label="I can’t do this delivery"
              variant="quiet"
              size="small"
              onPress={() => {
                release.reset();
                setAsking("release");
              }}
            />
          </>
        ) : (
          <>
            <Button
              label="Mark delivered"
              size="large"
              variant={travelling ? "ghost" : "primary"}
              onPress={() => {
                delivered.reset();
                setAsking("delivered");
              }}
            />
            <Button
              label="Can’t deliver?"
              variant="quiet"
              size="small"
              onPress={() => setAsking("stuck")}
            />
          </>
        )}
      </View>
      {asking === "number" && atPickup ? (
        <PickupCheck job={job} onClose={close} />
      ) : null}
      {asking === "delivered" ? (
        <ConfirmSheet
          title={`Delivered to ${dropoffLine}?`}
          confirm="Yes, it’s delivered"
          cancel="Not yet"
          busy={delivered.isPending}
          error={delivered.error}
          onConfirm={() => delivered.mutate({ deliveryId: job.id })}
          onClose={close}
        >
          {`This ends the delivery and tells ${customer} the food is there.`}
        </ConfirmSheet>
      ) : null}
      {asking === "release" ? (
        <ConfirmSheet
          title="Hand this delivery back?"
          confirm="Hand it back"
          cancel="Keep it"
          busy={release.isPending}
          error={release.error}
          onConfirm={() => release.mutate({ deliveryId: job.id })}
          onClose={close}
        >
          It is offered to other drivers straight away, and you are not paid for
          it.
        </ConfirmSheet>
      ) : null}
      {asking === "stuck" ? (
        <CantDeliver job={job} onChat={onChat} onClose={close} />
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
  const e = q.data;
  if (!e) return <LoadState query={q} what="your earnings" />;
  const t = e[period];
  return (
    <ScrollView
      contentContainerStyle={scrollContent}
      refreshControl={<Refresh onRefresh={() => q.refetch()} />}
    >
      <Choices
        label="Show"
        options={PERIODS}
        value={period}
        onChange={setPeriod}
      />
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
        <CardTitle>What customers think</CardTitle>
        <Body className="font-semibold">{ratingText(e.rating)}</Body>
        <Muted>From your last 100 deliveries. It never affects your pay.</Muted>
      </Card>

      <Heading>Pay statement</Heading>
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
              accessible
              key={d.day.toISOString()}
              className={
                i > 0
                  ? "border-border flex-row items-center justify-between border-t py-3"
                  : "flex-row items-center justify-between py-3"
              }
            >
              <View className="flex-1 pr-3">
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

      <Heading>Past trips</Heading>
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
              accessible
              key={d.id}
              className={
                i > 0
                  ? "border-border flex-row items-center justify-between border-t py-3"
                  : "flex-row items-center justify-between py-3"
              }
            >
              <View className="flex-1 pr-3">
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
  // What was just picked shows at once, before the server answers.
  const shown = save.isPending ? save.variables : current;
  const change = (patch: Partial<typeof current>) =>
    save.mutate({ ...shown, ...patch });
  return (
    <Card className="gap-4">
      <CardTitle>How you deliver</CardTitle>
      <View className="gap-2">
        <Muted className="font-semibold">Vehicle</Muted>
        <Choices
          options={
            Object.entries(VEHICLE_LABEL) as [
              keyof typeof VEHICLE_LABEL,
              string,
            ][]
          }
          label="Vehicle"
          value={shown.vehicle}
          onChange={(vehicle) => change({ vehicle })}
        />
      </View>
      <View className="gap-2">
        <Muted className="font-semibold">Longest trip you’ll be offered</Muted>
        <Choices
          label="Longest trip"
          options={DISTANCES}
          value={
            DISTANCES.find(([d]) => d === (shown.maxTripMiles ?? 0))?.[0] ??
            null
          }
          onChange={(d) => change({ maxTripMiles: d === 0 ? null : d })}
        />
      </View>
      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1">
          <Body className="font-semibold">Avoid bridges and tunnels</Body>
          <Muted className="text-base">Not used for offers yet.</Muted>
        </View>
        <Toggle
          label="Avoid bridges and tunnels"
          value={shown.avoidBridgesTunnels}
          onChange={(v) => change({ avoidBridgesTunnels: v })}
        />
      </View>
      <View className="gap-2">
        <Muted className="font-semibold">Directions open in</Muted>
        <Choices
          options={[
            ["apple", "Apple Maps"],
            ["google", "Google Maps"],
          ]}
          label="Directions open in"
          value={shown.mapsApp}
          onChange={(mapsApp) => change({ mapsApp })}
        />
      </View>
      <ErrorLine error={save.error} />
    </Card>
  );
}

function Account({ me }: { me: Me }) {
  const profile = useQuery(trpc.courier.profile.queryOptions());
  const p = profile.data;
  return (
    <FormScroll>
      <ProfileCard me={me} />
      <SoundCard owner="driver" />
      {p ? (
        <DrivingCard profile={p} />
      ) : (
        <Card>
          <LoadState query={profile} what="your driving settings" />
        </Card>
      )}
      {p ? (
        <Card className="gap-1.5">
          <CardTitle>How pay works</CardTitle>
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
            label="Minimum hourly pay, counted from when you accept"
            value={formatCents(p.rates.minHourlyCents)}
          />
          <Body>You keep the whole tip on top.</Body>
        </Card>
      ) : null}
      <Card className="gap-2">
        <CardTitle>Payouts</CardTitle>
        <Muted className="text-base">
          Test payments are on, so no money moves yet. Adding a bank account for
          weekly payouts arrives with real payments.
        </Muted>
      </Card>
      <AccountEnd />
    </FormScroll>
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
  /** Something they have to know about a delivery that is gone now. */
  const [notice, setNotice] = useState<string | null>(null);
  const pending = home.data?.offer ?? null;
  const offer =
    !job && pending && pending.offerId !== expiredOffer ? pending : null;
  useNewIds(home.data ? (offer ? [offer.offerId] : []) : undefined, () => {
    if (!offer) return;
    setLoudOffer(offer.offerId);
    setNotice(null);
    Keyboard.dismiss();
    announce(
      `New offer. ${spoken(offer.payCents)} including ${offer.tipCents > 0 ? `${spoken(offer.tipCents)} tip` : "no tip"}.${offer.miles ? ` ${offer.miles} mile trip to ${offer.dropoffLine1}.` : ""}`,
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

  // The chat has its own back button. An offer is answered, not left.
  useBack(
    offer
      ? () => undefined
      : !job && tab !== "deliveries"
        ? () => setTab("deliveries")
        : null,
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
          sentAt={home.dataUpdatedAt}
          loud={loudOffer === offer.offerId}
          onRefused={setNotice}
          onExpired={() => {
            setExpiredOffer(offer.offerId);
            setNotice(
              "You missed an offer. The time ran out, so it went to another driver. It doesn’t count against you.",
            );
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

      <SheetsCovered.Provider value={!!offer}>
        <View style={{ flex: 1, display: offer ? "none" : "flex" }}>
          <ConnectionBanner query={home.isError ? home : active} />
          {!home.data ? (
            <LoadState query={home} what="your deliveries" />
          ) : active.data === undefined ? (
            <LoadState query={active} what="your delivery" />
          ) : home.data.activeDeliveryId && !job && !home.isError ? (
            <Spinner />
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
              {notice ? (
                <TopNotice onClose={() => setNotice(null)}>{notice}</TopNotice>
              ) : null}
              <View className="flex-1">
                {tab === "deliveries" ? (
                  <Deliveries home={home.data} onRefused={setNotice} />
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
      </SheetsCovered.Provider>
    </Screen>
  );
}
