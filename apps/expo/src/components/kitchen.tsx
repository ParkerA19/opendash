import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
} from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";

import type { KitchenCancelReason } from "@opendash/validators";
import {
  errorText,
  formatCents,
  KITCHEN_CANCEL_REASONS,
  MORE_MINUTES,
  ORDER_STATUS_LABEL,
  PROBLEM_KIND_LABEL,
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
import { queryClient, trpc } from "~/utils/api";
import { AccountEnd, ProfileCard } from "./account";
import { AddressQuestion, useAddressCheck } from "./address-check";
import { Header, Tabs } from "./header";
import { ProblemChip, problemItems } from "./report-problem";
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
} from "./ui";

type Me = NonNullable<RouterOutputs["me"]["get"]>;
type Board = RouterOutputs["kitchen"]["board"];
type BoardOrder = Board["orders"][number];
type MenuData = RouterOutputs["kitchen"]["menu"];
type MenuRow = MenuData[number]["items"][number];
type Profile = RouterOutputs["kitchen"]["profile"];

const READY_IN = [10, 20, 30, 45];
const REJECT_REASONS = ["Too busy right now", "Out of an item", "Closing soon"];

function refreshKitchen() {
  return queryClient.invalidateQueries({ queryKey: trpc.kitchen.pathKey() });
}

const mutationDefaults = {
  onSuccess: refreshKitchen,
  onError: (e: unknown) => {
    Alert.alert("That didn’t work", errorText(e));
    void refreshKitchen();
  },
};

function minutesSince(date: Date | null) {
  if (!date) return "";
  const m = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
  return m < 1 ? "just now" : `${m} min ago`;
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
      <View style={{ gap: 14, padding: 20 }}>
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
        {more.error ? <SheetError>{errorText(more.error)}</SheetError> : null}
      </View>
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
    <Sheet onClose={onClose}>
      <ScrollView contentContainerStyle={{ gap: 14, padding: 20 }}>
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
        {cancel.error ? (
          <SheetError>{errorText(cancel.error)}</SheetError>
        ) : null}
        <Button
          label="Cancel and refund"
          busy={cancel.isPending}
          disabled={!reason}
          onPress={() => {
            if (reason) cancel.mutate({ orderId: order.id, reason });
          }}
        />
        <Button
          label="Keep the order"
          variant="quiet"
          className="h-11"
          disabled={cancel.isPending}
          onPress={onClose}
        />
      </ScrollView>
    </Sheet>
  );
}

function Ticket({
  order,
  cookAfterMatch,
  cancellationPayCents,
}: {
  order: BoardOrder;
  cookAfterMatch: boolean;
  cancellationPayCents: number;
}) {
  const [sheet, setSheet] = useState<"time" | "cancel" | null>(null);
  const accept = useMutation(
    trpc.kitchen.accept.mutationOptions(mutationDefaults),
  );
  const reject = useMutation(
    trpc.kitchen.reject.mutationOptions(mutationDefaults),
  );
  const ready = useMutation(
    trpc.kitchen.markReady.mutationOptions(mutationDefaults),
  );
  const [minutes, setMinutes] = useState(20);
  const courier = order.delivery?.courierFirstName;
  const arrived = !!order.delivery?.arrivedAt;

  return (
    <Card className="gap-3">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text className="text-foreground text-xl font-bold">
            #{order.number} · {order.customerFirstName}
          </Text>
          <Muted>
            Placed {minutesSince(order.placedAt)} ·{" "}
            {formatCents(order.subtotalCents)}
          </Muted>
        </View>
        {order.status === "accepted" && order.estimatedReadyAt ? (
          <Chip tone="amber">{`Due ${timeOf(order.estimatedReadyAt)}`}</Chip>
        ) : null}
      </View>

      <View className="gap-1.5">
        {order.items.map((i) => (
          <View key={i.id}>
            <Body>
              <Text className="font-bold">{i.quantity} × </Text>
              {i.name}
            </Body>
            {i.options.length > 0 ? (
              <Muted>{i.options.join(", ")}</Muted>
            ) : null}
            {i.note ? <Muted>Note: {i.note}</Muted> : null}
          </View>
        ))}
      </View>
      {order.note ? (
        <View className="bg-warn rounded-xl p-3">
          <Text className="text-warn-foreground text-base">{order.note}</Text>
        </View>
      ) : null}

      {order.status === "placed" ? (
        <>
          <View className="gap-1.5">
            <Muted className="font-semibold">Ready in</Muted>
            <View className="flex-row gap-2">
              {READY_IN.map((m) => (
                <Pressable
                  key={m}
                  accessibilityRole="button"
                  accessibilityLabel={`Ready in ${m} minutes`}
                  accessibilityState={{ selected: minutes === m }}
                  onPress={() => setMinutes(m)}
                  className={
                    minutes === m
                      ? "border-primary bg-accent h-11 flex-1 items-center justify-center rounded-xl border"
                      : "border-border h-11 flex-1 items-center justify-center rounded-xl border"
                  }
                >
                  <Text className="text-foreground text-sm font-semibold">
                    {m} min
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
          <Button
            label="Accept order"
            busy={accept.isPending}
            onPress={() =>
              accept.mutate({ orderId: order.id, readyInMinutes: minutes })
            }
          />
          <Button
            label="Can’t take this order"
            variant="quiet"
            className="h-11"
            busy={reject.isPending}
            onPress={() =>
              Alert.alert(
                "Turn this order down?",
                "The customer is refunded in full and sees your reason.",
                [
                  ...REJECT_REASONS.map((reason) => ({
                    text: reason,
                    onPress: () => reject.mutate({ orderId: order.id, reason }),
                  })),
                  { text: "Keep the order", style: "cancel" as const },
                ],
              )
            }
          />
        </>
      ) : order.status === "accepted" ? (
        <>
          {arrived ? (
            <Chip tone="green">{`${courier ?? "The driver"} is here`}</Chip>
          ) : cookAfterMatch && !courier ? (
            <Notice>
              Hold off cooking. We’ll tell you here as soon as a driver accepts.
            </Notice>
          ) : (
            <Muted>
              {courier
                ? `${courier} is on the way to collect it.`
                : "Start cooking. A driver is sent to arrive as it’s ready."}
            </Muted>
          )}
          <Button
            label="Mark ready for pickup"
            busy={ready.isPending}
            onPress={() => ready.mutate({ orderId: order.id })}
          />
          <Button
            label="Need more time"
            variant="ghost"
            className="h-12"
            onPress={() => setSheet("time")}
          />
        </>
      ) : (
        <Chip tone={order.status === "picked_up" ? "gray" : "green"}>
          {order.status === "picked_up"
            ? `Collected by ${courier ?? "the driver"}`
            : arrived
              ? `${courier ?? "The driver"} is here`
              : courier
                ? `${courier} is on the way`
                : "Finding a driver"}
        </Chip>
      )}
      {order.status === "accepted" || order.status === "ready" ? (
        <Button
          label="Can’t make this order"
          variant="quiet"
          className="h-11"
          onPress={() => setSheet("cancel")}
        />
      ) : null}
      {sheet === "time" ? (
        <MoreTimeSheet order={order} onClose={() => setSheet(null)} />
      ) : null}
      {sheet === "cancel" ? (
        <CantMakeSheet
          order={order}
          cancellationPayCents={cancellationPayCents}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </Card>
  );
}

function Orders({
  board,
  ringing,
  onSeen,
}: {
  board: Board;
  ringing: boolean;
  onSeen: () => void;
}) {
  const setOpen = useMutation(
    trpc.kitchen.setOpen.mutationOptions(mutationDefaults),
  );
  const { restaurant, orders } = board;
  const groups = [
    ["New", orders.filter((o) => o.status === "placed")],
    ["Preparing", orders.filter((o) => o.status === "accepted")],
    [
      "Ready or collected",
      orders.filter((o) => o.status === "ready" || o.status === "picked_up"),
    ],
  ] as const;

  return (
    // Touching the orders at all means someone is there and has seen them.
    <ScrollView contentContainerStyle={scrollContent} onTouchStart={onSeen}>
      {ringing ? (
        <Button
          label="I’ve seen it, stop ringing"
          variant="ghost"
          onPress={onSeen}
        />
      ) : null}
      <Card className="flex-row items-center justify-between">
        <View className="flex-1 gap-0.5">
          <Text className="text-foreground text-lg font-bold">
            {!restaurant.isOpen
              ? "Paused"
              : restaurant.outsideHours
                ? "Closed for now"
                : "Taking orders"}
          </Text>
          <Muted>
            {!restaurant.isOpen
              ? "Customers see you as closed."
              : restaurant.outsideHours
                ? `You are outside your opening hours, so customers see you as closed.${restaurant.opensNext ? ` You start taking orders again ${restaurant.opensNext}.` : ""} Change your hours under More.`
                : "Customers can order from you now."}
          </Muted>
        </View>
        <Switch
          accessibilityLabel="Taking orders"
          value={restaurant.isOpen}
          disabled={setOpen.isPending}
          onValueChange={(isOpen) =>
            setOpen.mutate({ restaurantId: restaurant.id, isOpen })
          }
          trackColor={{ true: colors.green, false: colors.line }}
        />
      </Card>

      {orders.length === 0 ? (
        <Card className="items-center border-dashed py-8">
          <Body className="font-semibold">No orders right now</Body>
          <Muted className="mt-1 text-center">
            New orders appear here on their own.
          </Muted>
        </Card>
      ) : (
        groups.map(([label, list]) =>
          list.length > 0 ? (
            <View key={label} className="gap-3">
              <Text className="text-foreground text-xl font-bold">
                {label} ({list.length})
              </Text>
              {list.map((o) => (
                <Ticket
                  key={o.id}
                  order={o}
                  cookAfterMatch={restaurant.cookAfterMatch}
                  cancellationPayCents={restaurant.cancellationPayCents}
                />
              ))}
            </View>
          ) : null,
        )
      )}
    </ScrollView>
  );
}

/** Changes a dish's name, price and description, or adds a new dish. */
function ItemSheet({
  restaurantId,
  categoryId,
  item,
  onClose,
}: {
  restaurantId: string;
  categoryId: string;
  item: MenuRow | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [price, setPrice] = useState(
    item ? (item.priceCents / 100).toFixed(2) : "",
  );
  const save = useMutation(
    trpc.kitchen.saveItem.mutationOptions({
      onSuccess: () => {
        void refreshKitchen();
        onClose();
      },
    }),
  );
  const priceCents = Math.round(Number(price) * 100);
  const ok = name.trim().length > 0 && price !== "" && priceCents >= 0;
  return (
    <Sheet onClose={onClose}>
      <View style={{ gap: 12, padding: 20 }}>
        <Text style={{ fontSize: 22, fontWeight: "700", color: colors.ink }}>
          {item ? "Edit dish" : "Add a dish"}
        </Text>
        <Field label="Name" value={name} onChangeText={setName} />
        <Field
          label="Description"
          value={description}
          onChangeText={setDescription}
          maxLength={240}
        />
        <Field
          label="Price in dollars"
          value={price}
          onChangeText={setPrice}
          keyboardType="decimal-pad"
          placeholder="0.00"
        />
        {item?.optionSummary ? (
          <Text style={{ fontSize: 14, color: colors.muted }}>
            Choices: {item.optionSummary}. Edit choices on the website.
          </Text>
        ) : null}
        {save.error ? (
          <Text
            accessibilityRole="alert"
            style={{ color: "#B3261E", fontSize: 16 }}
          >
            {errorText(save.error)}
          </Text>
        ) : null}
        <Button
          label="Save dish"
          busy={save.isPending}
          disabled={!ok}
          onPress={() =>
            save.mutate({
              id: item?.id,
              restaurantId,
              categoryId,
              name: name.trim(),
              description: description.trim() || undefined,
              priceCents,
              isAvailable: item?.isAvailable ?? true,
            })
          }
        />
      </View>
    </Sheet>
  );
}

function Menu({ restaurantId }: { restaurantId: string }) {
  const menu = useQuery(trpc.kitchen.menu.queryOptions({ restaurantId }));
  const setAvailable = useMutation(
    trpc.kitchen.setItemAvailable.mutationOptions(mutationDefaults),
  );
  const [editing, setEditing] = useState<{
    categoryId: string;
    item: MenuRow | null;
  } | null>(null);
  if (menu.isLoading) return <Spinner />;
  return (
    <ScrollView contentContainerStyle={scrollContent}>
      <Muted className="text-base">
        Switch a dish off when you run out. Tap a dish to change its name or
        price.
      </Muted>
      {(menu.data ?? []).map((c) => (
        <View key={c.id} className="gap-2">
          <Text className="text-foreground text-xl font-bold">{c.name}</Text>
          <Card className="gap-0 py-1">
            {c.items.map((item, i) => (
              <View
                key={item.id}
                className={
                  (i > 0 ? "border-border border-t " : "") +
                  "flex-row items-center gap-3 py-3"
                }
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Edit ${item.name}`}
                  onPress={() => setEditing({ categoryId: c.id, item })}
                  className="flex-1 active:opacity-70"
                >
                  <Body className="font-semibold">{item.name}</Body>
                  <Muted>
                    {formatCents(item.priceCents)}
                    {item.isAvailable ? "" : " · Sold out"}
                    {item.optionSummary ? " · Has choices" : ""}
                  </Muted>
                </Pressable>
                <Switch
                  accessibilityLabel={`${item.name} available`}
                  value={item.isAvailable}
                  onValueChange={(isAvailable) =>
                    setAvailable.mutate({
                      restaurantId,
                      itemId: item.id,
                      isAvailable,
                    })
                  }
                  trackColor={{ true: colors.green, false: colors.line }}
                />
              </View>
            ))}
            <Button
              label={`Add a dish to ${c.name}`}
              variant="quiet"
              className="h-11"
              onPress={() => setEditing({ categoryId: c.id, item: null })}
            />
          </Card>
        </View>
      ))}
      {editing ? (
        <ItemSheet
          restaurantId={restaurantId}
          categoryId={editing.categoryId}
          item={editing.item}
          onClose={() => setEditing(null)}
        />
      ) : null}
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
  if (q.isLoading) return <Spinner />;
  const s = q.data;
  if (!s) {
    return (
      <View className="flex-1 items-center justify-center gap-3 px-6">
        <Body className="text-center">We couldn’t load your sales.</Body>
        <Button label="Try again" onPress={() => void q.refetch()} />
      </View>
    );
  }
  const t = s[period];
  const peak = Math.max(1, ...s.days.map((d) => d.cents));
  return (
    <ScrollView contentContainerStyle={scrollContent}>
      <Choices options={PERIODS} value={period} onChange={setPeriod} />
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
          <Text className="text-foreground text-lg font-bold">
            What you keep
          </Text>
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
        <Muted className="font-semibold uppercase">Last 14 days</Muted>
        <View
          accessibilityLabel="Sales for each of the last 14 days"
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

      <Text className="text-foreground mt-2 text-xl font-bold">Top dishes</Text>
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

      <Text className="text-foreground mt-2 text-xl font-bold">
        Past orders
      </Text>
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
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;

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
  const find = useAddressCheck();
  const set = (key: keyof typeof form) => (text: string) => {
    find.clear();
    setForm((f) => ({ ...f, [key]: text }));
  };
  const [hours, setHours] = useState<([string, string] | null)[]>(
    profile.hours ?? WEEKDAYS.map(() => ["11:00", "21:00"]),
  );
  const save = useMutation(
    trpc.kitchen.updateProfile.mutationOptions({
      onSuccess: () => {
        void refreshKitchen();
        Alert.alert("Saved", "Customers see the changes straight away.");
      },
      onError: (e) => Alert.alert("That didn’t save", errorText(e)),
    }),
  );
  const badHours = hours.some(
    (h) => h && (!TIME.test(h[0]) || !TIME.test(h[1])),
  );
  const prep = Number(form.prepMinutes);
  const ok =
    form.name.trim().length >= 2 &&
    form.line1.trim().length >= 3 &&
    form.city.trim().length >= 2 &&
    form.state.trim().length >= 2 &&
    form.postalCode.trim().length >= 5 &&
    prep >= 5 &&
    prep <= 120 &&
    !badHours;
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
      hours,
    });
  // Only a changed address, or one never placed exactly, is looked up.
  const placed =
    profile.address.line1 === form.line1 &&
    profile.address.postalCode === form.postalCode &&
    !profile.address.approximate;

  return (
    <>
      <Card className="gap-3">
        <Text className="text-foreground text-lg font-bold">
          Your restaurant page
        </Text>
        <Field label="Name" value={form.name} onChangeText={set("name")} />
        <Field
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
        />
        <Field
          label="Usual minutes to prepare an order"
          value={form.prepMinutes}
          onChangeText={set("prepMinutes")}
          keyboardType="number-pad"
        />
      </Card>
      <Card className="gap-3">
        <Text className="text-foreground text-lg font-bold">Address</Text>
        {profile.address.approximate ? (
          <Muted>
            Approximate location: we only know your ZIP code area on the map.
            Save this page to find the exact spot.
          </Muted>
        ) : null}
        <Field
          label="Street address"
          value={form.line1}
          onChangeText={set("line1")}
        />
        <Field
          label="Suite or floor"
          value={form.line2}
          onChangeText={set("line2")}
        />
        <View className="flex-row gap-2">
          <Field
            label="City"
            flex={3}
            value={form.city}
            onChangeText={set("city")}
          />
          <Field
            label="State"
            flex={1.4}
            value={form.state}
            onChangeText={set("state")}
            autoCapitalize="characters"
          />
          <Field
            label="ZIP"
            flex={2}
            value={form.postalCode}
            onChangeText={set("postalCode")}
            keyboardType="numbers-and-punctuation"
          />
        </View>
      </Card>
      <Card className="gap-3">
        <View className="gap-0.5">
          <Text className="text-foreground text-lg font-bold">
            Opening hours
          </Text>
          <Muted>
            Use 24-hour times, such as 11:00 and 21:30. Outside these hours
            customers see you as closed.
          </Muted>
        </View>
        {WEEKDAYS.map((day, i) => {
          const h = hours[i] ?? null;
          const setDay = (next: [string, string] | null) =>
            setHours((all) => all.map((x, j) => (j === i ? next : x)));
          return (
            <View key={day} className="gap-2">
              <View className="flex-row items-center justify-between">
                <Body className="font-semibold">{day}</Body>
                <Switch
                  accessibilityLabel={`Open on ${day}`}
                  value={!!h}
                  onValueChange={(on) => setDay(on ? ["11:00", "21:00"] : null)}
                  trackColor={{ true: colors.green, false: colors.line }}
                />
              </View>
              {h ? (
                <View className="flex-row gap-2">
                  <Field
                    label="Opens"
                    flex={1}
                    value={h[0]}
                    onChangeText={(t) => setDay([t, h[1]])}
                    keyboardType="numbers-and-punctuation"
                  />
                  <Field
                    label="Closes"
                    flex={1}
                    value={h[1]}
                    onChangeText={(t) => setDay([h[0], t])}
                    keyboardType="numbers-and-punctuation"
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
        <Button
          label={badHours ? "Fix the opening times" : "Save restaurant page"}
          busy={find.busy || save.isPending}
          disabled={!ok}
          onPress={() => {
            if (placed) send(form);
            else void find.check(form, (spot) => send(form, spot));
          }}
        />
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
      onError: (e) => Alert.alert("That didn’t work", errorText(e)),
    }),
  );
  const remove = useMutation(
    trpc.kitchen.removeStaff.mutationOptions(mutationDefaults),
  );
  return (
    <Card className="gap-3">
      <View className="gap-0.5">
        <Text className="text-foreground text-lg font-bold">
          Who can sign in
        </Text>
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
              variant="quiet"
              className="h-11 px-2"
              onPress={() =>
                Alert.alert(`Remove ${s.name || s.email}?`, undefined, [
                  { text: "Keep", style: "cancel" },
                  {
                    text: "Remove",
                    style: "destructive",
                    onPress: () =>
                      remove.mutate({
                        restaurantId: profile.id,
                        userId: s.userId,
                      }),
                  },
                ])
              }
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
  if (profile.isLoading) return <Spinner />;
  const p = profile.data;
  if (!p) {
    return (
      <View className="flex-1 items-center justify-center gap-3 px-6">
        <Body className="text-center">We couldn’t load your restaurant.</Body>
        <Button label="Try again" onPress={() => void profile.refetch()} />
      </View>
    );
  }
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={{ flex: 1 }}
    >
      <ScrollView
        contentContainerStyle={scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <SoundCard owner="kitchen" />
        <Choices<MoreSection>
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
              <Text className="text-foreground text-lg font-bold">Payouts</Text>
              <Muted className="text-base">
                Test payments are on, so no money moves yet. Adding a bank
                account for payouts arrives with real payments.
              </Muted>
            </Card>
            <AccountEnd />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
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
      {tab !== "orders" && waiting > 0 ? (
        <View className="px-5 pb-4">
          <Button
            label={`${newOrders} · See ${waiting === 1 ? "it" : "them"}`}
            onPress={() => openTab("orders")}
          />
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
          <Orders board={board.data} ringing={ringing} onSeen={seen} />
        ) : (
          <View className="flex-1 items-center justify-center gap-3 px-6">
            {board.error ? (
              <>
                <Body className="text-center">
                  We couldn’t load your orders. Check your connection.
                </Body>
                <Button
                  label="Try again"
                  onPress={() => void board.refetch()}
                />
              </>
            ) : (
              <ActivityIndicator color={colors.green} />
            )}
          </View>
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
