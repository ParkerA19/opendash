import type { TextInput } from "react-native";
import { useEffect, useRef, useState } from "react";
import {
  AppState,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";

import type { KitchenCancelReason } from "@opendash/validators";
import {
  contactText,
  formatCents,
  KITCHEN_CANCEL_REASONS,
  MORE_MINUTES,
  ORDER_STATUS_LABEL,
  PROBLEM_KIND_LABEL,
  ratingText,
  THUMB_LABEL,
} from "@opendash/validators";

import type { Spot, TypedAddress } from "~/utils/address";
import type { RouterOutputs } from "~/utils/api";
import {
  announce,
  buzz,
  playSound,
  stopSound,
  useNewIds,
  useRepeat,
} from "~/utils/alerts";
import { beforeLeaving, trpc } from "~/utils/api";
import { readTime, sayTime } from "~/utils/hours";
import { AccountEnd, ProfileCard } from "./account";
import { AddressQuestion, useAddressCheck } from "./address-check";
import { Header, Tabs } from "./header";
import { Menu, refreshKitchen } from "./kitchen-menu";
import { ProblemChip, problemItems } from "./report-problem";
import { SoundCard } from "./sound-card";
import {
  AddressFields,
  Body,
  Button,
  Card,
  CardTitle,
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
  phoneProblem,
  Refresh,
  refusal,
  Row,
  Screen,
  scrollContent,
  Sheet,
  SheetText,
  SheetTitle,
  timeOf,
  Toggle,
  TopNotice,
  useBack,
  useNow,
} from "./ui";

type Me = NonNullable<RouterOutputs["me"]["get"]>;
type Board = RouterOutputs["kitchen"]["board"];
type BoardOrder = Board["orders"][number];
type Profile = RouterOutputs["kitchen"]["profile"];

const READY_IN = [
  [10, "10 min"],
  [20, "20 min"],
  [30, "30 min"],
  [45, "45 min"],
] as const;
const REJECT_REASONS = ["Too busy right now", "Out of an item", "Closing soon"];

/** How long "Mark ready" can be taken back before anybody is told. */
const UNDO_MS = 5000;

function minutesSince(date: Date | null, now: number) {
  if (!date) return "";
  const m = Math.max(0, Math.round((now - date.getTime()) / 60000));
  return m < 1 ? "just now" : `${m} min ago`;
}

/**
 * Marks orders ready a few seconds late, so a slip of the thumb can be taken
 * back before the driver and customer hear about it. Leaving the app or the
 * account sends what is waiting straight away.
 */
function useMarkReady(onRefused: (why: string) => void) {
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [waiting, setWaiting] = useState<string[]>([]);
  /** Past the point of taking it back. */
  const [sent, setSent] = useState<string[]>([]);
  const [failed, setFailed] = useState<{ id: string; error: unknown } | null>(
    null,
  );
  const mark = useMutation(
    trpc.kitchen.markReady.mutationOptions({
      onSuccess: refreshKitchen,
      onError: (error, { orderId }) => {
        const why = refusal(error);
        if (why) onRefused(why);
        else setFailed({ id: orderId, error });
        void refreshKitchen();
      },
      onSettled: (_data, _error, { orderId }) => {
        setWaiting((ids) => ids.filter((id) => id !== orderId));
        setSent((ids) => ids.filter((id) => id !== orderId));
      },
    }),
  );
  const send = (orderId: string) => {
    clearTimeout(timers.current.get(orderId));
    timers.current.delete(orderId);
    setSent((ids) => [...ids, orderId]);
    return mark.mutateAsync({ orderId }).catch(() => undefined);
  };
  const flush = useRef(() => Promise.resolve([] as unknown[]));
  useEffect(() => {
    flush.current = () => Promise.all([...timers.current.keys()].map(send));
  });
  useEffect(() => {
    const finish = () => flush.current();
    beforeLeaving.add(finish);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") void finish();
    });
    return () => {
      beforeLeaving.delete(finish);
      sub.remove();
      void finish();
    };
  }, []);
  return {
    isWaiting: (id: string) => waiting.includes(id),
    isSent: (id: string) => sent.includes(id),
    errorFor: (id: string) => (failed?.id === id ? failed.error : null),
    start: (id: string) => {
      setFailed(null);
      setWaiting((ids) => [...ids, id]);
      timers.current.set(
        id,
        setTimeout(() => void send(id), UNDO_MS),
      );
    },
    undo: (id: string) => {
      // Too late once it has been sent.
      if (!timers.current.has(id)) return;
      clearTimeout(timers.current.get(id));
      timers.current.delete(id);
      setWaiting((ids) => ids.filter((x) => x !== id));
    },
  };
}

/** Turns a new order down, with a reason the customer reads. */
function RejectSheet({
  order,
  onClose,
  onRefused,
}: {
  order: BoardOrder;
  onClose: () => void;
  onRefused: (why: string) => void;
}) {
  const [reason, setReason] = useState<string | null>(null);
  const reject = useMutation(
    trpc.kitchen.reject.mutationOptions({
      onSuccess: onClose,
      onError: (e) => {
        const why = refusal(e);
        if (why) onRefused(why);
      },
      onSettled: refreshKitchen,
    }),
  );
  return (
    <Sheet
      onClose={onClose}
      footer={
        <>
          <ErrorLine error={reject.error} />
          <Button
            label={reason ? "Turn down and refund" : "Choose a reason"}
            busy={reject.isPending}
            disabled={!reason}
            onPress={() => {
              if (reason) reject.mutate({ orderId: order.id, reason });
            }}
          />
          <Button
            label="Keep the order"
            variant="ghost"
            disabled={reject.isPending}
            onPress={onClose}
          />
        </>
      }
    >
      <SheetTitle>{`Turn down order #${order.number}?`}</SheetTitle>
      <SheetText>
        {`${order.customerFirstName} is refunded in full and sees your reason.`}
      </SheetText>
      {REJECT_REASONS.map((r) => (
        <OptionRow
          key={r}
          label={r}
          selected={reason === r}
          onPress={() => setReason(r)}
        />
      ))}
    </Sheet>
  );
}

/** Asks for more minutes on an order that is running late. */
function MoreTimeSheet({
  order,
  onClose,
}: {
  order: BoardOrder;
  onClose: () => void;
}) {
  const more = useMutation(
    trpc.kitchen.needMoreTime.mutationOptions({
      onSuccess: onClose,
      onSettled: refreshKitchen,
    }),
  );
  const driver = order.delivery?.courierFirstName;
  return (
    <Sheet onClose={onClose}>
      <SheetTitle>How much longer?</SheetTitle>
      <SheetText>
        {`Order #${order.number} is due ${timeOf(order.estimatedReadyAt)}. ${order.customerFirstName}${driver ? ` and ${driver} are` : " is"} told the new time right away.`}
      </SheetText>
      {MORE_MINUTES.map((minutes) => (
        <Button
          key={minutes}
          label={`${minutes} more minutes`}
          variant="ghost"
          busy={more.isPending && more.variables.minutes === minutes}
          disabled={more.isPending}
          onPress={() => more.mutate({ orderId: order.id, minutes })}
        />
      ))}
      <ErrorLine error={more.error} />
    </Sheet>
  );
}

/** Cancels an accepted order, after saying what that costs and why. */
function CantMakeSheet({
  order,
  cancellationPayCents,
  onClose,
}: {
  order: BoardOrder;
  cancellationPayCents: number;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<KitchenCancelReason | null>(null);
  const cancel = useMutation(
    trpc.kitchen.cancelAccepted.mutationOptions({
      onSuccess: onClose,
      onSettled: refreshKitchen,
    }),
  );
  const driver = order.delivery?.courierFirstName;
  return (
    <Sheet
      onClose={onClose}
      footer={
        <>
          <ErrorLine error={cancel.error} />
          <Button
            label={reason ? "Cancel and refund" : "Choose a reason"}
            busy={cancel.isPending}
            disabled={!reason}
            onPress={() => {
              if (reason) cancel.mutate({ orderId: order.id, reason });
            }}
          />
          <Button
            label="Keep the order"
            variant="ghost"
            disabled={cancel.isPending}
            onPress={onClose}
          />
        </>
      }
    >
      <SheetTitle>{`Can’t make order #${order.number}?`}</SheetTitle>
      <SheetText>
        {`The order is cancelled. ${order.customerFirstName} is refunded in full and told why.${
          driver && cancellationPayCents > 0
            ? ` ${driver} already accepted the delivery, so they are paid ${formatCents(cancellationPayCents)}, which comes off your next payout.`
            : ""
        }`}
      </SheetText>
      {(
        Object.entries(KITCHEN_CANCEL_REASONS) as [
          KitchenCancelReason,
          { label: string },
        ][]
      ).map(([key, { label }]) => (
        <OptionRow
          key={key}
          label={label}
          selected={reason === key}
          onPress={() => setReason(key)}
        />
      ))}
    </Sheet>
  );
}

/** Wide enough to show new, preparing and ready orders side by side. */
const WIDE = 760;

type MarkReady = ReturnType<typeof useMarkReady>;

/**
 * One order, to be read from a step away with wet hands: the number, then the
 * dishes, large, with every choice on its own line.
 */
function Ticket({
  order,
  cookAfterMatch,
  cancellationPayCents,
  markReady,
  onRefused,
}: {
  order: BoardOrder;
  cookAfterMatch: boolean;
  cancellationPayCents: number;
  markReady: MarkReady;
  onRefused: (why: string) => void;
}) {
  const [sheet, setSheet] = useState<"time" | "cancel" | "reject" | null>(null);
  const close = () => setSheet(null);
  const accept = useMutation(
    trpc.kitchen.accept.mutationOptions({
      onSuccess: refreshKitchen,
      onError: (e) => {
        const why = refusal(e);
        if (why) onRefused(why);
        void refreshKitchen();
      },
    }),
  );
  const [minutes, setMinutes] = useState<(typeof READY_IN)[number][0]>(20);
  const now = useNow(15_000);
  const { width } = useWindowDimensions();
  const courier = order.delivery?.courierFirstName;
  const arrived = !!order.delivery?.arrivedAt;
  const cooking = order.status === "accepted";
  // The kitchen waits, so nothing on the ticket may say otherwise.
  const holdOff = cooking && cookAfterMatch && !courier;
  const late =
    !!order.estimatedReadyAt && now > order.estimatedReadyAt.getTime();
  const marking = markReady.isWaiting(order.id);

  return (
    <Card className="gap-4">
      <View className="flex-row flex-wrap items-start justify-between gap-2">
        <View>
          <Text
            accessibilityRole="header"
            className="text-foreground text-2xl font-bold"
          >
            #{order.number} · {order.customerFirstName}
          </Text>
          <Muted className="text-base">
            Placed {minutesSince(order.placedAt, now)}
          </Muted>
        </View>
        {cooking && !holdOff && order.estimatedReadyAt ? (
          <View
            style={{
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 6,
              backgroundColor: late ? colors.danger : colors.warn,
            }}
          >
            <Text
              style={{
                fontSize: 17,
                fontWeight: "700",
                color: late ? "#FFFFFF" : colors.warnInk,
              }}
            >
              {`${late ? "Late, due" : "Due"} ${timeOf(order.estimatedReadyAt)}`}
            </Text>
          </View>
        ) : null}
      </View>

      {order.note ? (
        <View accessible className="bg-warn gap-0.5 rounded-xl p-3">
          <Text className="text-warn-foreground text-sm font-bold">
            Customer note
          </Text>
          <Text className="text-warn-foreground text-lg font-semibold">
            {order.note}
          </Text>
        </View>
      ) : null}

      <View className="gap-3">
        {order.items.map((i) => (
          <View key={i.id} accessible className="gap-0.5">
            <Text
              style={{ fontSize: 20, fontWeight: "700", color: colors.ink }}
            >
              {`${i.quantity} × ${i.name}`}
            </Text>
            {i.options.map((o, n) => (
              <Text
                key={n}
                style={{ fontSize: 18, paddingLeft: 12, color: colors.ink }}
              >
                {`• ${o}`}
              </Text>
            ))}
            {i.note ? (
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: "600",
                  paddingLeft: 12,
                  color: colors.warnInk,
                }}
              >
                {`Note: ${i.note}`}
              </Text>
            ) : null}
          </View>
        ))}
      </View>

      {order.status === "placed" ? (
        <>
          <View className="gap-2">
            <Muted className="text-base font-semibold">Ready in</Muted>
            <Choices
              label="Ready in"
              // Three columns leave too little room for one line.
              wrap={width >= WIDE}
              options={READY_IN}
              value={minutes}
              onChange={setMinutes}
            />
          </View>
          <ErrorLine error={accept.error} />
          <Button
            label={`Accept · ready in ${minutes} min`}
            size="large"
            busy={accept.isPending}
            onPress={() =>
              accept.mutate({ orderId: order.id, readyInMinutes: minutes })
            }
          />
          <Button
            label="Can’t take this order"
            variant="quiet"
            size="small"
            disabled={accept.isPending}
            onPress={() => setSheet("reject")}
          />
        </>
      ) : cooking ? (
        marking ? (
          <View className="bg-accent gap-3 rounded-xl p-3">
            <Text
              accessibilityRole="alert"
              className="text-accent-foreground text-lg font-bold"
            >
              ✓ Marked ready
            </Text>
            {markReady.isSent(order.id) ? null : (
              <Button
                label="Undo"
                accessibilityLabel={`Undo, order ${order.number} is not ready yet`}
                variant="ghost"
                onPress={() => markReady.undo(order.id)}
              />
            )}
          </View>
        ) : (
          <>
            {holdOff ? (
              <Notice>
                Hold off cooking. We tell you here as soon as a driver accepts.
              </Notice>
            ) : (
              <Text className="text-foreground text-lg font-semibold">
                {arrived
                  ? `${courier ?? "The driver"} is here`
                  : cookAfterMatch
                    ? `Start cooking now. ${courier} is coming to collect it.`
                    : courier
                      ? `${courier} is on the way to collect it.`
                      : "Start cooking. A driver comes when it’s nearly ready."}
              </Text>
            )}
            <ErrorLine error={markReady.errorFor(order.id)} />
            {holdOff ? (
              <Button label="Waiting for a driver" size="large" disabled />
            ) : (
              <>
                <Button
                  label="Mark ready"
                  accessibilityLabel={`Mark order ${order.number} ready`}
                  size="large"
                  onPress={() => markReady.start(order.id)}
                />
                <Button
                  label="Need more time"
                  variant="ghost"
                  onPress={() => setSheet("time")}
                />
              </>
            )}
          </>
        )
      ) : (
        <Text className="text-foreground text-lg font-semibold">
          {order.status === "picked_up"
            ? `✓ Collected by ${courier ?? "the driver"}`
            : arrived
              ? `${courier ?? "The driver"} is here. Hand over order #${order.number}.`
              : courier
                ? `Ready. ${courier} is on the way.`
                : "Ready. We’re finding a driver."}
        </Text>
      )}
      {(cooking && !marking) || order.status === "ready" ? (
        <Button
          label="Can’t make this order"
          variant="quiet"
          size="small"
          onPress={() => setSheet("cancel")}
        />
      ) : null}
      {sheet === "time" ? (
        <MoreTimeSheet order={order} onClose={close} />
      ) : null}
      {sheet === "reject" ? (
        <RejectSheet order={order} onClose={close} onRefused={onRefused} />
      ) : null}
      {sheet === "cancel" ? (
        <CantMakeSheet
          order={order}
          cancellationPayCents={cancellationPayCents}
          onClose={close}
        />
      ) : null}
    </Card>
  );
}

function Orders({
  board,
  ringing,
  markReady,
  onSeen,
  onRefused,
}: {
  board: Board;
  ringing: boolean;
  markReady: MarkReady;
  onSeen: () => void;
  onRefused: (why: string) => void;
}) {
  const [pausing, setPausing] = useState(false);
  const setOpen = useMutation(
    trpc.kitchen.setOpen.mutationOptions({
      onSuccess: async () => {
        await refreshKitchen();
        setPausing(false);
      },
      onError: () => void refreshKitchen(),
    }),
  );
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const { restaurant, orders } = board;
  const groups = [
    ["New", "Nothing new", orders.filter((o) => o.status === "placed")],
    [
      "Preparing",
      "Nothing to cook",
      orders.filter((o) => o.status === "accepted"),
    ],
    [
      "Ready",
      "Nothing waiting",
      orders.filter((o) => o.status === "ready" || o.status === "picked_up"),
    ],
  ] as const;

  return (
    // Touching the orders at all means someone is there and has seen them.
    <ScrollView
      contentContainerStyle={scrollContent}
      onTouchStart={onSeen}
      refreshControl={<Refresh onRefresh={refreshKitchen} />}
    >
      {ringing ? (
        <Button
          label="I’ve seen it, stop ringing"
          variant="ghost"
          onPress={onSeen}
        />
      ) : null}
      {restaurant.paused ? null : (
        <Card className="gap-2">
          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-1 gap-0.5">
              <CardTitle>
                {!restaurant.isOpen
                  ? "Paused"
                  : restaurant.outsideHours
                    ? "Closed for now"
                    : "Taking orders"}
              </CardTitle>
              <Muted className="text-base">
                {!restaurant.isOpen
                  ? "Customers see you as closed. Switch on to take orders."
                  : restaurant.outsideHours
                    ? `You are outside your opening hours.${restaurant.opensNext ? ` You start taking orders again ${restaurant.opensNext}.` : ""} Change your hours under More.`
                    : "Customers can order from you now."}
              </Muted>
            </View>
            <Toggle
              label="Taking orders"
              value={restaurant.isOpen}
              disabled={setOpen.isPending}
              onChange={(isOpen) => {
                setOpen.reset();
                // Stopping turns customers away, so it asks. Starting doesn't.
                if (isOpen)
                  setOpen.mutate({ restaurantId: restaurant.id, isOpen });
                else setPausing(true);
              }}
            />
          </View>
          {pausing ? null : <ErrorLine error={setOpen.error} />}
        </Card>
      )}
      {pausing ? (
        <ConfirmSheet
          title="Stop taking orders?"
          confirm="Stop taking orders"
          cancel="Keep taking orders"
          busy={setOpen.isPending}
          error={setOpen.error}
          onConfirm={() =>
            setOpen.mutate({ restaurantId: restaurant.id, isOpen: false })
          }
          onClose={() => setPausing(false)}
        >
          Customers see you as closed until you switch it back on. Please finish
          the orders you already have.
        </ConfirmSheet>
      ) : null}

      {orders.length === 0 ? (
        <Card className="items-center border-dashed py-8">
          <Body className="font-semibold">No orders right now</Body>
          <Muted className="mt-1 text-center text-base">
            Keep the app open. New orders appear here on their own.
          </Muted>
        </Card>
      ) : (
        <View
          style={{
            flexDirection: wide ? "row" : "column",
            alignItems: wide ? "flex-start" : "stretch",
            gap: 16,
          }}
        >
          {groups.map(([label, none, list]) =>
            wide || list.length > 0 ? (
              <View key={label} style={{ flex: wide ? 1 : undefined, gap: 12 }}>
                <Heading>{`${label} (${list.length})`}</Heading>
                {list.length === 0 ? (
                  <Muted className="text-base">{none}</Muted>
                ) : null}
                {list.map((o) => (
                  <Ticket
                    key={o.id}
                    order={o}
                    cookAfterMatch={restaurant.cookAfterMatch}
                    cancellationPayCents={restaurant.cancellationPayCents}
                    markReady={markReady}
                    onRefused={onRefused}
                  />
                ))}
              </View>
            ) : null,
          )}
        </View>
      )}
    </ScrollView>
  );
}

// ------------------------------------------------------------------ Sales

type Period = "today" | "week" | "month";
const PERIODS = [
  ["today", "Today"],
  ["week", "7 days"],
  ["month", "30 days"],
] as const;

function Sales({ restaurantId }: { restaurantId: string }) {
  const q = useQuery(trpc.kitchen.sales.queryOptions({ restaurantId }));
  const [period, setPeriod] = useState<Period>("week");
  const s = q.data;
  if (!s) return <LoadState query={q} what="your sales" />;
  const t = s[period];
  const peak = Math.max(1, ...s.days.map((d) => d.cents));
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
      <View className="bg-accent rounded-2xl p-4">
        <Muted>Food sales</Muted>
        <Text className="text-foreground text-3xl font-bold">
          {formatCents(t.cents)}
        </Text>
        <Muted>
          {t.orders} {t.orders === 1 ? "order" : "orders"} · You keep the full
          menu price. OpenDash takes no share.
        </Muted>
      </View>

      {t.refundCents > 0 || t.cancelledCents > 0 ? (
        <Card className="gap-1.5">
          <CardTitle>What you keep</CardTitle>
          <Row label="Food sales" value={formatCents(t.cents)} />
          {t.refundCents > 0 ? (
            <Row
              label="Refunds for missing or wrong food"
              value={formatCents(-t.refundCents)}
            />
          ) : null}
          {t.cancelledCents > 0 ? (
            <Row
              label="Paid to drivers for orders you cancelled"
              value={formatCents(-t.cancelledCents)}
            />
          ) : null}
          <Row label="Yours" value={formatCents(t.keptCents)} strong />
        </Card>
      ) : null}

      <Card className="gap-3">
        <CardTitle>Last 14 days</CardTitle>
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={`Sales for each of the last 14 days. ${s.days
            .filter((d) => d.cents > 0)
            .map((d) => `${dayOf(d.day)}, ${formatCents(d.cents)}`)
            .join(". ")}`}
          style={{
            flexDirection: "row",
            alignItems: "flex-end",
            gap: 4,
            height: 96,
          }}
        >
          {s.days.map((d) => (
            <View
              key={d.day.toISOString()}
              style={{
                flex: 1,
                height: Math.max(3, (d.cents / peak) * 96),
                borderRadius: 4,
                backgroundColor: d.cents > 0 ? colors.green : colors.line,
              }}
            />
          ))}
        </View>
        <View className="flex-row justify-between">
          <Muted>{dayOf(s.days[0]?.day)}</Muted>
          <Muted>Today</Muted>
        </View>
      </Card>

      <Card className="gap-2">
        <CardTitle>What customers think of the food</CardTitle>
        <Body className="font-semibold">{ratingText(s.rating)}</Body>
        <Muted>From your last 100 delivered orders.</Muted>
        {s.ratingNotes.map((n) => (
          <View key={n.id} className="border-border gap-0.5 border-t pt-2">
            <Body>“{n.note}”</Body>
            <Muted>
              {n.thumb ? `${THUMB_LABEL[n.thumb]} · ` : ""}Order #
              {n.orderNumber} · {dayOf(n.at)}
            </Muted>
          </View>
        ))}
      </Card>

      <Heading>Top dishes</Heading>
      {s.topDishes.length === 0 ? (
        <Card className="items-center border-dashed py-8">
          <Muted className="text-center text-base">
            Your best sellers over the last 30 days appear here.
          </Muted>
        </Card>
      ) : (
        <Card className="gap-1.5">
          {s.topDishes.map((d) => (
            <Row
              key={d.name}
              label={`${d.quantity} × ${d.name}`}
              value={formatCents(d.cents)}
            />
          ))}
        </Card>
      )}

      <Heading>Past orders</Heading>
      {s.orders.length === 0 ? (
        <Card className="items-center border-dashed py-8">
          <Muted className="text-center text-base">
            Orders you accept appear here.
          </Muted>
        </Card>
      ) : (
        <Card className="gap-0 py-1">
          {s.orders.map((o, i) => (
            <View
              key={o.id}
              className={
                i > 0 ? "border-border gap-2 border-t py-3" : "gap-2 py-3"
              }
            >
              <View className="flex-row items-center justify-between gap-3">
                <View className="flex-1">
                  <Body className="font-semibold">#{o.number}</Body>
                  <Muted>
                    {dayOf(o.placedAt)} · {timeOf(o.placedAt)} · {o.items}{" "}
                    {o.items === 1 ? "item" : "items"}
                    {o.status === "delivered"
                      ? ""
                      : ` · ${ORDER_STATUS_LABEL[o.status]}`}
                  </Muted>
                </View>
                <Body className="font-semibold">
                  {formatCents(
                    (o.status === "cancelled" ? 0 : o.subtotalCents) -
                      o.refundCents -
                      o.cancelledCents,
                  )}
                </Body>
              </View>
              {o.cancelledCents > 0 ? (
                <Muted>
                  You cancelled after a driver accepted, so they were paid{" "}
                  {formatCents(o.cancelledCents)}.
                </Muted>
              ) : null}
              {o.status === "failed" ? (
                <Muted>
                  It was picked up but never arrived. You are still paid for the
                  food.
                </Muted>
              ) : null}
              {o.problems.map((p) => (
                <View key={p.id} className="bg-muted gap-1 rounded-xl p-3">
                  <ProblemChip problem={p} />
                  <Body>
                    {`Customer reported: ${PROBLEM_KIND_LABEL[p.kind].toLowerCase()}${p.items.length > 0 ? `, ${problemItems(p)}` : ""}`}
                  </Body>
                  {p.note ? <Muted>“{p.note}”</Muted> : null}
                  <Muted>
                    {p.status === "open"
                      ? "OpenDash is looking at it. You don’t need to do anything."
                      : o.refundCents > 0
                        ? `${formatCents(o.refundCents)} of refunds on this order came off your sales.`
                        : "This cost you nothing."}
                  </Muted>
                </View>
              ))}
            </View>
          ))}
        </Card>
      )}
    </ScrollView>
  );
}

// ------------------------------------------------- Restaurant page, account

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
function RestaurantPage({ profile }: { profile: Profile }) {
  const [form, setForm] = useState({
    name: profile.name,
    cuisine: profile.cuisine ?? "",
    description: profile.description ?? "",
    phone: profile.phone ?? "",
    prepMinutes: String(profile.prepMinutes),
    line1: profile.address.line1,
    line2: profile.address.line2 ?? "",
    city: profile.address.city,
    state: profile.address.state,
    postalCode: profile.address.postalCode,
  });
  const save = useMutation(
    trpc.kitchen.updateProfile.mutationOptions({ onSuccess: refreshKitchen }),
  );
  const find = useAddressCheck();
  const set = (key: keyof typeof form) => (text: string) => {
    find.clear();
    save.reset();
    setForm((f) => ({ ...f, [key]: text }));
  };
  const [hours, setHours] = useState<([string, string] | null)[]>(
    // Kept as typed, and turned into times only to check and save them.
    (profile.hours ?? WEEKDAYS.map(() => ["11:00", "21:00"] as const)).map(
      (h) => (h ? [sayTime(h[0]), sayTime(h[1])] : null),
    ),
  );
  const cuisine = useRef<TextInput>(null);
  const times = hours.map((h) => h && [readTime(h[0]), readTime(h[1])]);
  const badHours = times.some((h) => h && (!h[0] || !h[1]));
  const prep = Number(form.prepMinutes);
  const ok =
    form.name.trim().length >= 2 &&
    form.line1.trim().length >= 3 &&
    form.city.trim().length >= 2 &&
    form.state.trim().length >= 2 &&
    form.postalCode.trim().length >= 5 &&
    prep >= 5 &&
    prep <= 120 &&
    !phoneProblem(form.phone) &&
    !badHours;
  const missing = badHours
    ? "Fix the opening times"
    : phoneProblem(form.phone)
      ? "Enter a full phone number"
      : prep >= 5 && prep <= 120
        ? "Fill in the name and address"
        : "Set 5 to 120 minutes to prepare";
  const send = (to: TypedAddress, spot?: Spot) =>
    save.mutate({
      restaurantId: profile.id,
      name: form.name.trim(),
      cuisine: form.cuisine.trim() || undefined,
      description: form.description.trim() || undefined,
      phone: form.phone.trim() || undefined,
      prepMinutes: prep,
      address: {
        line1: to.line1,
        line2: form.line2.trim() || undefined,
        city: to.city,
        state: to.state,
        postalCode: to.postalCode,
        ...spot,
      },
      hours: times.map((h) => (h?.[0] && h[1] ? [h[0], h[1]] : null)),
    });
  // Only a changed address, or one never placed exactly, is looked up.
  const placed =
    profile.address.line1 === form.line1 &&
    profile.address.postalCode === form.postalCode &&
    !profile.address.approximate;

  return (
    <>
      <Card className="gap-3">
        <CardTitle>Your restaurant page</CardTitle>
        <Field
          label="Name"
          value={form.name}
          onChangeText={set("name")}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => cuisine.current?.focus()}
        />
        <Field
          ref={cuisine}
          label="Kind of food"
          value={form.cuisine}
          onChangeText={set("cuisine")}
        />
        <Field
          label="Short description"
          value={form.description}
          onChangeText={set("description")}
          maxLength={280}
          multiline
        />
        <Field
          label="Phone"
          value={form.phone}
          onChangeText={set("phone")}
          keyboardType="phone-pad"
          error={phoneProblem(form.phone)}
        />
        <Field
          label="Usual minutes to prepare an order"
          value={form.prepMinutes}
          onChangeText={set("prepMinutes")}
          keyboardType="number-pad"
          error={
            prep >= 5 && prep <= 120 ? null : "Enter a number from 5 to 120"
          }
        />
      </Card>
      <Card className="gap-3">
        <CardTitle>Address</CardTitle>
        {profile.address.approximate ? (
          <Muted>
            Approximate location: we only know your ZIP code area on the map.
            Save this page to find the exact spot.
          </Muted>
        ) : null}
        <AddressFields
          value={form}
          onChange={(key) => set(key)}
          unitLabel="Suite or floor"
          autofill={false}
        />
      </Card>
      <Card className="gap-3">
        <View className="gap-0.5">
          <CardTitle>Opening hours</CardTitle>
          <Muted className="text-base">
            Type times such as 11am or 9:30 pm. Outside these hours customers
            see you as closed.
          </Muted>
        </View>
        {WEEKDAYS.map((day, i) => {
          const h = hours[i] ?? null;
          const setDay = (next: [string, string] | null) => {
            save.reset();
            setHours((all) => all.map((x, j) => (j === i ? next : x)));
          };
          return (
            <View key={day} className="gap-2">
              <View className="flex-row items-center justify-between">
                <Body className="font-semibold">{day}</Body>
                <Toggle
                  label={`Open on ${day}`}
                  value={!!h}
                  onChange={(on) => setDay(on ? ["11 am", "9 pm"] : null)}
                />
              </View>
              {h ? (
                <View className="flex-row gap-2">
                  <Field
                    label="Opens"
                    accessibilityHint={day}
                    flex={1}
                    value={h[0]}
                    onChangeText={(t) => setDay([t, h[1]])}
                    onEndEditing={() => {
                      const time = readTime(h[0]);
                      const t = time ? sayTime(time) : h[0];
                      setDay([t, h[1]]);
                    }}
                    keyboardType="numbers-and-punctuation"
                    autoCapitalize="none"
                    error={
                      readTime(h[0]) ? null : "Type a time, such as 5:30 pm"
                    }
                  />
                  <Field
                    label="Closes"
                    accessibilityHint={day}
                    flex={1}
                    value={h[1]}
                    onChangeText={(t) => setDay([h[0], t])}
                    onEndEditing={() => {
                      const time = readTime(h[1]);
                      const t = time ? sayTime(time) : h[1];
                      setDay([h[0], t]);
                    }}
                    keyboardType="numbers-and-punctuation"
                    autoCapitalize="none"
                    error={
                      readTime(h[1]) ? null : "Type a time, such as 5:30 pm"
                    }
                  />
                </View>
              ) : (
                <Muted>Closed</Muted>
              )}
            </View>
          );
        })}
      </Card>
      {find.question ? (
        <AddressQuestion
          question={find.question}
          onUse={(found, spot) => {
            find.clear();
            setForm((f) => ({ ...f, ...found }));
            send(found, spot);
          }}
          onKeep={() => {
            find.clear();
            send(form);
          }}
        />
      ) : (
        <>
          <ErrorLine error={save.error} />
          {save.isSuccess ? (
            <Muted accessibilityLiveRegion="polite" className="text-base">
              ✓ Saved. Customers see the changes straight away.
            </Muted>
          ) : null}
          <Button
            label={ok ? "Save restaurant page" : missing}
            busy={find.busy || save.isPending}
            disabled={!ok}
            onPress={() => {
              if (placed) send(form);
              else void find.check(form, (spot) => send(form, spot));
            }}
          />
        </>
      )}
    </>
  );
}

function StaffCard({ profile }: { profile: Profile }) {
  const [email, setEmail] = useState("");
  const invite = useMutation(
    trpc.kitchen.inviteStaff.mutationOptions({
      onSuccess: () => {
        setEmail("");
        void refreshKitchen();
      },
    }),
  );
  const [removing, setRemoving] = useState<Profile["staff"][number] | null>(
    null,
  );
  const remove = useMutation(
    trpc.kitchen.removeStaff.mutationOptions({
      onSuccess: async () => {
        await refreshKitchen();
        setRemoving(null);
      },
    }),
  );
  return (
    <Card className="gap-3">
      <View className="gap-0.5">
        <CardTitle>Who can sign in</CardTitle>
        <Muted>
          Everyone here can take orders and change the menu. Only an owner can
          remove people.
        </Muted>
      </View>
      {profile.staff.map((s) => (
        <View key={s.userId} className="flex-row items-center gap-3">
          <View className="flex-1">
            <Body className="font-semibold">
              {s.name || s.email}
              {s.isMe ? " (you)" : ""}
            </Body>
            <Muted>
              {s.email}
              {s.role === "owner" ? " · Owner" : ""}
            </Muted>
          </View>
          {!s.canRemove ? null : (
            <Button
              label="Remove"
              accessibilityLabel={`Remove ${s.name || s.email}`}
              variant="quiet"
              size="small"
              onPress={() => {
                remove.reset();
                setRemoving(s);
              }}
            />
          )}
        </View>
      ))}
      {profile.pendingInvites.map((i) => (
        <View key={i.id}>
          <Body>{i.email}</Body>
          <Muted>Invited. They get access the first time they sign in.</Muted>
        </View>
      ))}
      <Field
        label="Invite someone by email"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
      />
      <ErrorLine error={invite.error} />
      {invite.isSuccess && !email ? (
        <Muted accessibilityLiveRegion="polite" className="text-base">
          ✓ Added. Tell them to sign in with that email address.
        </Muted>
      ) : null}
      {removing ? (
        <ConfirmSheet
          title={`Remove ${removing.name || removing.email}?`}
          confirm="Remove"
          cancel="Keep"
          busy={remove.isPending}
          error={remove.error}
          onConfirm={() =>
            remove.mutate({
              restaurantId: profile.id,
              userId: removing.userId,
            })
          }
          onClose={() => setRemoving(null)}
        >
          They can no longer see orders or change the menu here.
        </ConfirmSheet>
      ) : null}
      <Button
        label="Send invite"
        variant="ghost"
        busy={invite.isPending}
        disabled={!/^\S+@\S+\.\S+$/.test(email.trim())}
        onPress={() =>
          invite.mutate({ restaurantId: profile.id, email: email.trim() })
        }
      />
    </Card>
  );
}

type MoreSection = "page" | "account";

function More({ restaurantId, me }: { restaurantId: string; me: Me }) {
  const profile = useQuery(trpc.kitchen.profile.queryOptions({ restaurantId }));
  const [section, setSection] = useState<MoreSection>("page");
  const p = profile.data;
  if (!p) return <LoadState query={profile} what="your restaurant" />;
  return (
    <FormScroll>
      <SoundCard owner="kitchen" />
      <Choices<MoreSection>
        label="Show"
        options={[
          ["page", "Restaurant page"],
          ["account", "Account"],
        ]}
        value={section}
        onChange={setSection}
      />
      {section === "page" ? (
        <RestaurantPage profile={p} />
      ) : (
        <>
          <ProfileCard me={me} />
          <StaffCard profile={p} />
          <Card className="gap-2">
            <CardTitle>Payouts</CardTitle>
            <Muted className="text-base">
              Test payments are on, so no money moves yet. Adding a bank account
              for payouts arrives with real payments.
            </Muted>
          </Card>
          <AccountEnd />
        </>
      )}
    </FormScroll>
  );
}

const KITCHEN_TABS = [
  ["orders", "Orders"],
  ["menu", "Menu"],
  ["sales", "Sales"],
  ["more", "More"],
] as const;
type KitchenTab = (typeof KITCHEN_TABS)[number][0];

export function KitchenApp({
  restaurantId,
  me,
}: {
  restaurantId: string;
  me: Me;
}) {
  const [tab, setTab] = useState<KitchenTab>("orders");
  const board = useQuery({
    ...trpc.kitchen.board.queryOptions({ restaurantId }),
    refetchInterval: 4000,
  });
  const placed = board.data?.orders.filter((o) => o.status === "placed");
  const waiting = placed?.length ?? 0;
  const newOrders = `${waiting} new ${waiting === 1 ? "order" : "orders"}`;

  // A new order rings until someone answers it or shows they have seen it.
  const [unseen, setUnseen] = useState<string[]>([]);
  useNewIds(
    placed?.map((o) => o.id),
    (fresh) => {
      setUnseen((ids) => [...ids, ...fresh]);
      const numbers = placed
        ?.filter((o) => fresh.includes(o.id))
        .map((o) => o.number);
      announce(
        `New order. Number ${numbers?.join(" and ")}. ${newOrders} waiting for your answer.`,
      );
    },
  );
  const ringing = placed?.some((o) => unseen.includes(o.id)) ?? false;
  useRepeat(ringing, 4000, () => {
    buzz("strong");
    void playSound("order", "kitchen");
  });
  const seen = () => {
    if (!ringing) return;
    setUnseen([]);
    stopSound("order");
  };
  /** Why something they pressed could not be done, when its order is gone. */
  const [notice, setNotice] = useState<string | null>(null);
  const markReady = useMarkReady(setNotice);
  useBack(tab === "orders" ? null : () => setTab("orders"));
  const openTab = (next: KitchenTab) => {
    if (next === "orders") seen();
    setTab(next);
  };

  return (
    <Screen>
      <Header
        eyebrow={board.data?.restaurant.name ?? " "}
        title={
          tab === "menu"
            ? "Menu"
            : tab === "sales"
              ? "Sales"
              : tab === "more"
                ? "Your restaurant"
                : waiting > 0
                  ? newOrders
                  : "Orders"
        }
      />
      <ConnectionBanner query={board} />
      {notice ? (
        <TopNotice onClose={() => setNotice(null)}>{notice}</TopNotice>
      ) : null}
      {tab !== "orders" && waiting > 0 ? (
        <View className="px-5 pb-4">
          <Button
            label={`${newOrders} · See ${waiting === 1 ? "it" : "them"}`}
            onPress={() => openTab("orders")}
          />
        </View>
      ) : null}
      {board.data?.restaurant.paused ? (
        <View className="px-5 pb-4">
          <Notice>
            {`OpenDash has paused your restaurant. ${contactText(board.data.restaurant.paused)} Customers can’t place new orders. Please finish the ones you already have.`}
          </Notice>
        </View>
      ) : null}
      <View className="flex-1">
        {tab === "menu" ? (
          <Menu restaurantId={restaurantId} />
        ) : tab === "sales" ? (
          <Sales restaurantId={restaurantId} />
        ) : tab === "more" ? (
          <More restaurantId={restaurantId} me={me} />
        ) : board.data ? (
          <Orders
            board={board.data}
            ringing={ringing}
            markReady={markReady}
            onSeen={seen}
            onRefused={setNotice}
          />
        ) : (
          <LoadState query={board} what="your orders" />
        )}
      </View>
      <Tabs
        tabs={KITCHEN_TABS}
        value={tab}
        badge={{ tab: "orders", count: waiting, says: newOrders }}
        onChange={openTab}
      />
    </Screen>
  );
}
