import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";

import {
  computeTotals,
  formatCents,
  VEHICLE_LABEL,
} from "@opendash/validators";

import type { RouterOutputs } from "~/utils/api";
import { queryClient, trpc } from "~/utils/api";
import { useCart } from "~/utils/cart";
import { Header, Tabs } from "./header";
import {
  Body,
  Button,
  Card,
  Chip,
  colors,
  Dot,
  Muted,
  Screen,
  Sheet,
  timeOf,
} from "./ui";

type Me = NonNullable<RouterOutputs["me"]["get"]>;
type Restaurant = RouterOutputs["restaurant"]["bySlug"];
type MenuItem = Restaurant["categories"][number]["items"][number];

type View_ =
  | { name: "home" }
  | { name: "restaurant"; slug: string }
  | { name: "checkout" }
  | { name: "order"; id: string; from: "checkout" | "orders" };

const scrollContent = { gap: 16, paddingHorizontal: 20, paddingBottom: 32 };

function Spinner() {
  return (
    <View className="flex-1 items-center justify-center">
      <ActivityIndicator color={colors.green} />
    </View>
  );
}

function Row({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View className="flex-row justify-between">
      <Text
        className={
          strong
            ? "text-foreground text-lg font-bold"
            : "text-muted-foreground text-base"
        }
      >
        {label}
      </Text>
      <Text
        className={
          strong
            ? "text-foreground text-lg font-bold"
            : "text-foreground text-base"
        }
      >
        {value}
      </Text>
    </View>
  );
}

// ------------------------------------------------------------ Restaurants

function RestaurantList({ onOpen }: { onOpen: (slug: string) => void }) {
  const list = useQuery(trpc.restaurant.list.queryOptions());
  if (list.isLoading) return <Spinner />;
  if (!list.data) {
    return (
      <View className="flex-1 items-center justify-center gap-3 px-6">
        <Body className="text-center">
          We couldn’t load restaurants. Check your connection.
        </Body>
        <Button label="Try again" onPress={() => void list.refetch()} />
      </View>
    );
  }
  return (
    <ScrollView contentContainerStyle={scrollContent}>
      {list.data.map((r) => (
        <Pressable
          key={r.id}
          accessibilityRole="button"
          accessibilityLabel={r.name}
          onPress={() => onOpen(r.slug)}
          className="active:opacity-70"
        >
          <Card className={r.isOpen ? "gap-2" : "gap-2 opacity-60"}>
            <View className="flex-row items-start justify-between gap-3">
              <View className="flex-1 gap-0.5">
                <Text className="text-foreground text-lg font-bold">
                  {r.name}
                </Text>
                <Muted>{r.cuisine}</Muted>
              </View>
              {r.isOpen ? null : <Chip>Closed</Chip>}
            </View>
            <Muted>
              About {r.prepMinutes + 15} min · {formatCents(r.deliveryFeeCents)}{" "}
              delivery
            </Muted>
          </Card>
        </Pressable>
      ))}
      <Muted className="text-center">
        Delivered by {list.data[0]?.coopName ?? "your local co-op"}. Couriers
        keep the whole delivery fee and tip.
      </Muted>
    </ScrollView>
  );
}

// ------------------------------------------------------------------- Menu

/** The sheet for a dish that needs choices, such as which filling. */
function OptionPicker({
  item,
  onClose,
  onAdd,
}: {
  item: MenuItem;
  onClose: () => void;
  onAdd: (optionIds: string[]) => void;
}) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const all = item.optionGroups.flatMap((g) => g.options);
  const chosen = Object.values(picked).flat();
  const extra = chosen.reduce(
    (sum, id) => sum + (all.find((o) => o.id === id)?.extraCents ?? 0),
    0,
  );
  const complete = item.optionGroups.every(
    (g) => (picked[g.id]?.length ?? 0) >= g.minChoices,
  );

  function toggle(group: MenuItem["optionGroups"][number], id: string) {
    setPicked((prev) => {
      const now = prev[group.id] ?? [];
      if (group.maxChoices === 1) return { ...prev, [group.id]: [id] };
      if (now.includes(id)) {
        return { ...prev, [group.id]: now.filter((x) => x !== id) };
      }
      if (now.length >= group.maxChoices) return prev;
      return { ...prev, [group.id]: [...now, id] };
    });
  }

  return (
    <Sheet onClose={onClose}>
      <ScrollView
        contentContainerStyle={{ gap: 20, padding: 20, paddingBottom: 12 }}
      >
        <View className="gap-1">
          <Text className="text-foreground text-2xl font-bold">
            {item.name}
          </Text>
          {item.description ? <Muted>{item.description}</Muted> : null}
        </View>
        {item.optionGroups.map((g) => (
          <View key={g.id} className="gap-2">
            <View className="flex-row items-center justify-between">
              <Text className="text-foreground text-base font-bold">
                {g.name}
              </Text>
              <Muted>
                {g.minChoices > 0
                  ? g.maxChoices === 1
                    ? "Choose 1"
                    : `Choose ${g.minChoices} to ${g.maxChoices}`
                  : `Optional, up to ${g.maxChoices}`}
              </Muted>
            </View>
            {g.options.map((o) => {
              const on = (picked[g.id] ?? []).includes(o.id);
              return (
                <Pressable
                  key={o.id}
                  accessibilityRole={g.maxChoices === 1 ? "radio" : "checkbox"}
                  accessibilityLabel={`${g.name}: ${o.name}`}
                  accessibilityState={{ checked: on }}
                  onPress={() => toggle(g, o.id)}
                  className={
                    on
                      ? "border-primary bg-accent flex-row items-center justify-between rounded-xl border px-4 py-3"
                      : "border-border flex-row items-center justify-between rounded-xl border px-4 py-3"
                  }
                >
                  <Text
                    className={
                      on
                        ? "text-accent-foreground text-base font-semibold"
                        : "text-foreground text-base"
                    }
                  >
                    {o.name}
                  </Text>
                  <Muted>
                    {o.extraCents === 0
                      ? ""
                      : `${o.extraCents > 0 ? "+" : ""}${formatCents(o.extraCents)}`}
                  </Muted>
                </Pressable>
              );
            })}
          </View>
        ))}
      </ScrollView>
      <View style={{ paddingHorizontal: 20, paddingTop: 8 }}>
        <Button
          label={
            complete
              ? `Add to cart · ${formatCents(item.priceCents + extra)}`
              : "Make your choices"
          }
          disabled={!complete}
          onPress={() => onAdd(chosen)}
        />
      </View>
    </Sheet>
  );
}

function Menu({
  slug,
  cartOwner,
  onCheckout,
}: {
  slug: string;
  cartOwner: string;
  onCheckout: () => void;
}) {
  const q = useQuery(trpc.restaurant.bySlug.queryOptions({ slug }));
  const { cart, add, clear, count, subtotalCents } = useCart(cartOwner);
  const [choosing, setChoosing] = useState<MenuItem | null>(null);
  const r = q.data;
  if (q.isLoading) return <Spinner />;
  if (!r) {
    return (
      <View className="flex-1 items-center justify-center gap-3 px-6">
        <Body className="text-center">We couldn’t load this menu.</Body>
        <Button label="Try again" onPress={() => void q.refetch()} />
      </View>
    );
  }

  function put(item: MenuItem, optionIds: string[]) {
    if (!r) return;
    const options = item.optionGroups
      .flatMap((g) => g.options)
      .filter((o) => optionIds.includes(o.id));
    const line = {
      menuItemId: item.id,
      name: item.name,
      unitPriceCents:
        item.priceCents + options.reduce((sum, o) => sum + o.extraCents, 0),
      optionIds: options.map((o) => o.id),
      optionNames: options.map((o) => o.name),
    };
    const go = () => add(r, line);
    if (cart && cart.restaurantId !== r.id) {
      Alert.alert(
        "Start a new cart?",
        `Your cart has food from ${cart.restaurantName}. An order comes from one restaurant at a time.`,
        [
          { text: "Keep my cart", style: "cancel" },
          {
            text: "Start new cart",
            style: "destructive",
            onPress: () => {
              clear();
              go();
            },
          },
        ],
      );
    } else {
      go();
    }
  }

  const inCart = (itemId: string) =>
    cart?.restaurantId === r.id
      ? cart.lines
          .filter((l) => l.menuItemId === itemId)
          .reduce((sum, l) => sum + l.quantity, 0)
      : 0;
  const showBar = cart?.restaurantId === r.id && count > 0;

  return (
    <>
      <ScrollView contentContainerStyle={scrollContent}>
        {r.isOpen ? null : (
          <View className="bg-warn rounded-xl p-3">
            <Text className="text-warn-foreground text-base">
              {r.name} isn’t taking orders right now. You can still look at the
              menu.
            </Text>
          </View>
        )}
        {r.categories.map((c) => (
          <View key={c.id} className="gap-2">
            <Text className="text-foreground text-xl font-bold">{c.name}</Text>
            <Card className="gap-0 py-1">
              {c.items.map((item, i) => {
                const n = inCart(item.id);
                const can = r.isOpen && item.isAvailable;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Add ${item.name}`}
                    accessibilityState={{ disabled: !can }}
                    disabled={!can}
                    onPress={() =>
                      item.optionGroups.length > 0
                        ? setChoosing(item)
                        : put(item, [])
                    }
                    className={
                      (i > 0 ? "border-border border-t " : "") +
                      "flex-row items-center gap-3 py-3 active:opacity-70" +
                      (item.isAvailable ? "" : " opacity-50")
                    }
                  >
                    <View className="flex-1 gap-0.5">
                      <Body className="font-semibold">{item.name}</Body>
                      {item.description ? (
                        <Muted>{item.description}</Muted>
                      ) : null}
                      <Muted className="text-foreground">
                        {item.isAvailable
                          ? formatCents(item.priceCents)
                          : "Sold out"}
                      </Muted>
                    </View>
                    {can ? (
                      <Dot side={36} tone={n > 0 ? "solid" : "outline"}>
                        <Text
                          className={
                            n > 0
                              ? "text-primary-foreground text-base font-bold"
                              : "text-primary text-xl font-semibold"
                          }
                        >
                          {n > 0 ? n : "+"}
                        </Text>
                      </Dot>
                    ) : null}
                  </Pressable>
                );
              })}
            </Card>
          </View>
        ))}
      </ScrollView>
      {showBar ? (
        <View className="border-border border-t px-5 pt-3 pb-2">
          <Button
            label={`View cart · ${count} ${count === 1 ? "item" : "items"} · ${formatCents(subtotalCents)}`}
            onPress={onCheckout}
          />
        </View>
      ) : null}
      {choosing ? (
        <OptionPicker
          item={choosing}
          onClose={() => setChoosing(null)}
          onAdd={(ids) => {
            put(choosing, ids);
            setChoosing(null);
          }}
        />
      ) : null}
    </>
  );
}

// --------------------------------------------------------------- Checkout

const TIPS = [0, 200, 300, 500];

function Field({
  label,
  flex,
  ...props
}: React.ComponentProps<typeof TextInput> & { label: string; flex?: number }) {
  return (
    <View style={{ gap: 4, flex }}>
      <Muted className="font-semibold">{label}</Muted>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={{
          height: 48,
          borderWidth: 1,
          borderColor: colors.line,
          borderRadius: 12,
          paddingHorizontal: 12,
          fontSize: 16,
          color: colors.ink,
        }}
        {...props}
      />
    </View>
  );
}

function Checkout({
  me,
  cartOwner,
  onPlaced,
  onBrowse,
}: {
  me: Me;
  cartOwner: string;
  onPlaced: (orderId: string) => void;
  onBrowse: () => void;
}) {
  const { cart, setQuantity, clear, subtotalCents } = useCart(cartOwner);
  const restaurant = useQuery(
    trpc.restaurant.bySlug.queryOptions(
      { slug: cart?.restaurantSlug ?? "" },
      { enabled: !!cart },
    ),
  );
  const d = me.lastDropoff;
  const [form, setForm] = useState({
    name: me.name,
    phone: me.phone ?? "",
    line1: d?.line1 ?? "",
    line2: d?.line2 ?? "",
    city: d?.city ?? "",
    state: d?.state ?? "",
    postalCode: d?.postalCode ?? "",
    notes: d?.notes ?? "",
  });
  const set = (key: keyof typeof form) => (text: string) =>
    setForm((f) => ({ ...f, [key]: text }));
  const [tipCents, setTipCents] = useState(300);

  const place = useMutation(
    trpc.order.place.mutationOptions({
      onSuccess: (order) => {
        clear();
        void queryClient.invalidateQueries({
          queryKey: trpc.order.pathKey(),
        });
        void queryClient.invalidateQueries({ queryKey: trpc.me.pathKey() });
        onPlaced(order.id);
      },
    }),
  );

  if (!cart) {
    return (
      <View className="flex-1 items-center justify-center gap-3 px-6">
        <Body className="font-semibold">Your cart is empty</Body>
        <Button label="Browse restaurants" onPress={onBrowse} />
      </View>
    );
  }

  const fees = restaurant.data?.fees;
  const totals = fees ? computeTotals({ subtotalCents, tipCents, fees }) : null;
  const missing =
    form.line1.trim().length < 3
      ? "Add a street address"
      : form.city.trim().length < 2 ||
          form.state.trim().length < 2 ||
          form.postalCode.trim().length < 3
        ? "Add a city, state and ZIP"
        : form.name.trim().length < 1
          ? "Add your name"
          : form.phone.trim().length < 7
            ? "Add a phone number"
            : null;

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={{ flex: 1 }}
    >
      <ScrollView
        contentContainerStyle={scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <Card className="gap-3">
          <Text className="text-foreground text-lg font-bold">
            {cart.restaurantName}
          </Text>
          {cart.lines.map((l) => (
            <View key={l.key} className="flex-row items-center gap-3">
              <View className="flex-1">
                <Body>{l.name}</Body>
                {l.optionNames.length > 0 ? (
                  <Muted>{l.optionNames.join(", ")}</Muted>
                ) : null}
                <Muted>{formatCents(l.unitPriceCents * l.quantity)}</Muted>
              </View>
              <View className="border-border flex-row items-center rounded-full border">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`One fewer ${l.name}`}
                  onPress={() => setQuantity(l.key, l.quantity - 1)}
                  style={{
                    width: 40,
                    height: 40,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text className="text-primary text-xl font-semibold">−</Text>
                </Pressable>
                <Text className="text-foreground w-6 text-center text-base font-semibold">
                  {l.quantity}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`One more ${l.name}`}
                  onPress={() => setQuantity(l.key, l.quantity + 1)}
                  style={{
                    width: 40,
                    height: 40,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text className="text-primary text-xl font-semibold">+</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </Card>

        <Card className="gap-3">
          <Text className="text-foreground text-lg font-bold">
            Where should it go?
          </Text>
          <Field
            label="Street address"
            value={form.line1}
            onChangeText={set("line1")}
            autoComplete="address-line1"
            textContentType="streetAddressLine1"
          />
          <Field
            label="Apt or unit"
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
          <Field
            label="Note for the courier"
            placeholder="Gate code, which door, where to leave it"
            value={form.notes}
            onChangeText={set("notes")}
            maxLength={240}
          />
        </Card>

        <Card className="gap-3">
          <Text className="text-foreground text-lg font-bold">
            Who is it for?
          </Text>
          <Field
            label="Name"
            value={form.name}
            onChangeText={set("name")}
            autoComplete="name"
          />
          <Field
            label="Phone (only your courier sees this)"
            value={form.phone}
            onChangeText={set("phone")}
            keyboardType="phone-pad"
            autoComplete="tel"
          />
        </Card>

        <Card className="gap-3">
          <View className="gap-0.5">
            <Text className="text-foreground text-lg font-bold">
              Tip your courier
            </Text>
            <Muted>
              The whole tip goes to the courier, along with the delivery fee.
            </Muted>
          </View>
          <View className="flex-row gap-2">
            {TIPS.map((t) => (
              <Pressable
                key={t}
                accessibilityRole="button"
                accessibilityLabel={
                  t === 0 ? "No tip" : `Tip ${formatCents(t)}`
                }
                accessibilityState={{ selected: tipCents === t }}
                onPress={() => setTipCents(t)}
                className={
                  tipCents === t
                    ? "border-primary bg-accent h-11 flex-1 items-center justify-center rounded-xl border"
                    : "border-border h-11 flex-1 items-center justify-center rounded-xl border"
                }
              >
                <Text className="text-foreground text-sm font-semibold">
                  {t === 0 ? "No tip" : formatCents(t)}
                </Text>
              </Pressable>
            ))}
          </View>
        </Card>

        {totals ? (
          <Card className="gap-1.5">
            <Row label="Food" value={formatCents(totals.subtotalCents)} />
            <Row
              label="Delivery"
              value={formatCents(totals.deliveryFeeCents)}
            />
            <Row
              label="Service fee"
              value={formatCents(totals.serviceFeeCents)}
            />
            <Row label="Tip" value={formatCents(totals.tipCents)} />
            <View className="border-border mt-1 border-t pt-2">
              <Row
                label="Total"
                value={formatCents(totals.totalCents)}
                strong
              />
            </View>
          </Card>
        ) : null}

        <View className="bg-warn rounded-xl p-3">
          <Text className="text-warn-foreground text-base">
            Test payments are on. No card is charged for this order.
          </Text>
        </View>
        {place.error ? (
          <Text
            accessibilityRole="alert"
            className="text-destructive text-base"
          >
            {place.error.message}
          </Text>
        ) : null}
      </ScrollView>
      <View className="border-border border-t px-5 pt-3 pb-2">
        <Button
          label={
            missing ??
            (totals
              ? `Place order · ${formatCents(totals.totalCents)}`
              : "Place order")
          }
          busy={place.isPending}
          disabled={!!missing || !totals}
          onPress={() =>
            place.mutate({
              restaurantId: cart.restaurantId,
              lines: cart.lines.map((l) => ({
                menuItemId: l.menuItemId,
                quantity: l.quantity,
                optionIds: l.optionIds,
              })),
              dropoff: {
                line1: form.line1,
                line2: form.line2 || undefined,
                city: form.city,
                state: form.state,
                postalCode: form.postalCode,
                notes: form.notes || undefined,
              },
              tipCents,
              name: form.name,
              phone: form.phone,
            })
          }
        />
      </View>
    </KeyboardAvoidingView>
  );
}

// ----------------------------------------------------------------- Orders

const STEPS = [
  { status: "placed", label: "Order sent" },
  { status: "accepted", label: "Restaurant is preparing it" },
  { status: "ready", label: "Ready for pickup" },
  { status: "picked_up", label: "On its way" },
  { status: "delivered", label: "Delivered" },
] as const;

const FINISHED = ["delivered", "rejected", "cancelled"];

function orderHeadline(o: {
  status: string;
  restaurantName: string;
  courierFirstName?: string | null;
}) {
  switch (o.status) {
    case "rejected":
      return `${o.restaurantName} couldn’t take this order`;
    case "cancelled":
      return "This order was cancelled";
    case "delivered":
      return "Delivered. Enjoy!";
    case "picked_up":
      return `${o.courierFirstName ?? "Your courier"} is on the way`;
    case "placed":
      return `Waiting for ${o.restaurantName} to accept`;
    default:
      return `${o.restaurantName} is preparing your order`;
  }
}

function useOrder(id: string) {
  return useQuery(
    trpc.order.byId.queryOptions(
      { id },
      {
        // Keep the screen live until the order is finished.
        refetchInterval: (query) =>
          FINISHED.includes(query.state.data?.status ?? "") ? false : 4000,
      },
    ),
  );
}

function OrderDetail({ id }: { id: string }) {
  const q = useOrder(id);
  const o = q.data;
  if (q.isLoading) return <Spinner />;
  if (!o) {
    return (
      <View className="flex-1 items-center justify-center px-6">
        <Body className="text-center">We couldn’t find that order.</Body>
      </View>
    );
  }
  const stopped = o.status === "rejected" || o.status === "cancelled";
  const reached = STEPS.findIndex((s) => s.status === o.status);
  const stopNote = [...o.events]
    .reverse()
    .find((e) => e.subject === "order" && e.toStatus === o.status)?.note;
  const when = (status: string) =>
    timeOf(
      o.events.find((e) => e.subject === "order" && e.toStatus === status)
        ?.createdAt,
    );

  return (
    <ScrollView contentContainerStyle={scrollContent}>
      {!stopped && o.estimatedReadyAt && reached < 2 ? (
        <Chip tone="amber">
          {`Ready for pickup around ${timeOf(o.estimatedReadyAt)}`}
        </Chip>
      ) : null}

      {stopped ? (
        <View className="bg-warn rounded-xl p-3">
          <Text className="text-warn-foreground text-base">
            {stopNote ? `Reason: ${stopNote}. ` : ""}
            {o.refunded
              ? `Your payment of ${formatCents(o.totals.totalCents)} was refunded.`
              : ""}
          </Text>
        </View>
      ) : (
        <Card className="gap-0">
          {STEPS.map((step, i) => {
            const done = i <= reached;
            return (
              <View key={step.status} className="flex-row gap-3">
                <View className="items-center">
                  <Dot side={24} tone={done ? "solid" : "outline"}>
                    {done ? (
                      <Text className="text-primary-foreground text-xs font-bold">
                        ✓
                      </Text>
                    ) : null}
                  </Dot>
                  {i < STEPS.length - 1 ? (
                    <View
                      style={{
                        width: 2,
                        flex: 1,
                        marginVertical: 4,
                        backgroundColor:
                          i < reached ? colors.green : colors.line,
                      }}
                    />
                  ) : null}
                </View>
                <View className="flex-1 pb-4">
                  <Text
                    className={
                      done
                        ? "text-foreground text-base font-semibold"
                        : "text-muted-foreground text-base"
                    }
                  >
                    {step.label}
                  </Text>
                  <Muted>
                    {done ? when(step.status) : ""}
                    {step.status === "accepted" && o.delivery
                      ? o.delivery.courierFirstName
                        ? ` · ${o.delivery.courierFirstName} will deliver it${o.delivery.vehicle ? ` by ${VEHICLE_LABEL[o.delivery.vehicle].toLowerCase()}` : ""}`
                        : " · Finding a courier"
                      : ""}
                  </Muted>
                </View>
              </View>
            );
          })}
        </Card>
      )}

      <Card className="gap-1">
        <Muted className="font-semibold uppercase">Delivering to</Muted>
        <Body>{o.customerName}</Body>
        <Body>
          {o.dropoff.line1}
          {o.dropoff.line2 ? `, ${o.dropoff.line2}` : ""}
        </Body>
        <Body>
          {o.dropoff.city}, {o.dropoff.state} {o.dropoff.postalCode}
        </Body>
        {o.dropoff.notes ? <Muted>Note: {o.dropoff.notes}</Muted> : null}
      </Card>

      <Card className="gap-2">
        <Muted className="font-semibold uppercase">Your order</Muted>
        {o.items.map((i) => (
          <View key={i.id} className="flex-row justify-between gap-3">
            <View className="flex-1">
              <Body>
                {i.quantity} × {i.name}
              </Body>
              {i.options.length > 0 ? (
                <Muted>{i.options.join(", ")}</Muted>
              ) : null}
            </View>
            <Body>{formatCents(i.unitPriceCents * i.quantity)}</Body>
          </View>
        ))}
        <View className="border-border mt-1 gap-1.5 border-t pt-3">
          <Row label="Food" value={formatCents(o.totals.subtotalCents)} />
          <Row
            label="Delivery"
            value={formatCents(o.totals.deliveryFeeCents)}
          />
          <Row
            label="Service fee"
            value={formatCents(o.totals.serviceFeeCents)}
          />
          <Row label="Tip" value={formatCents(o.totals.tipCents)} />
          <Row label="Total" value={formatCents(o.totals.totalCents)} strong />
        </View>
      </Card>

      {o.ledger ? (
        <Card className="gap-1.5">
          <Muted className="font-semibold uppercase">
            Where your money went
          </Muted>
          <Row
            label={o.restaurant.name}
            value={formatCents(o.ledger.restaurantCents)}
          />
          <Row
            label="Your courier"
            value={formatCents(o.ledger.courierCents)}
          />
          <Row label={o.coopName} value={formatCents(o.ledger.coopCents)} />
          <Row
            label="Card processing"
            value={formatCents(o.ledger.processorCents)}
          />
        </Card>
      ) : null}
    </ScrollView>
  );
}

function OrderList({ onOpen }: { onOpen: (id: string) => void }) {
  const q = useQuery({
    ...trpc.order.mine.queryOptions(),
    refetchInterval: 5000,
  });
  if (q.isLoading) return <Spinner />;
  if (!q.data?.length) {
    return (
      <View className="flex-1 items-center justify-center px-6">
        <Body className="font-semibold">No orders yet</Body>
        <Muted className="mt-1 text-center text-base">
          When you order, you can follow it here.
        </Muted>
      </View>
    );
  }
  return (
    <ScrollView contentContainerStyle={scrollContent}>
      {q.data.map((o) => (
        <Pressable
          key={o.id}
          accessibilityRole="button"
          accessibilityLabel={`Order ${o.number} from ${o.restaurantName}`}
          onPress={() => onOpen(o.id)}
          className="active:opacity-70"
        >
          <Card className="gap-2">
            <View className="flex-row items-start justify-between gap-3">
              <View className="flex-1">
                <Text className="text-foreground text-lg font-bold">
                  {o.restaurantName}
                </Text>
                <Muted>
                  #{o.number} ·{" "}
                  {o.placedAt?.toLocaleDateString([], {
                    month: "short",
                    day: "numeric",
                  })}{" "}
                  · {formatCents(o.totalCents)}
                </Muted>
              </View>
              <Chip
                tone={
                  o.status === "delivered"
                    ? "gray"
                    : o.status === "rejected" || o.status === "cancelled"
                      ? "amber"
                      : "green"
                }
              >
                {o.status === "delivered"
                  ? "Delivered"
                  : o.status === "rejected"
                    ? "Not accepted"
                    : o.status === "cancelled"
                      ? "Cancelled"
                      : o.status === "picked_up"
                        ? "On its way"
                        : o.status === "placed"
                          ? "Sent"
                          : "Being prepared"}
              </Chip>
            </View>
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}

// ------------------------------------------------------------------ Shell

const CUSTOMER_TABS = [
  ["restaurants", "Restaurants"],
  ["orders", "Orders"],
] as const;

function OrderScreen({ id, onBack }: { id: string; onBack: () => void }) {
  const q = useOrder(id);
  const o = q.data;
  return (
    <Screen>
      <Header
        onBack={onBack}
        backLabel="Orders"
        eyebrow={o ? `Order #${o.number} · ${o.restaurant.name}` : " "}
        title={
          o
            ? orderHeadline({
                status: o.status,
                restaurantName: o.restaurant.name,
                courierFirstName: o.delivery?.courierFirstName,
              })
            : "Your order"
        }
      />
      <OrderDetail id={id} />
    </Screen>
  );
}

export function CustomerApp({ me, cartOwner }: { me: Me; cartOwner: string }) {
  const [view, setView] = useState<View_>({ name: "home" });
  const [tab, setTab] = useState<"restaurants" | "orders">("restaurants");
  const { cart, count, subtotalCents } = useCart(cartOwner);
  const menu = useQuery(
    trpc.restaurant.bySlug.queryOptions(
      { slug: view.name === "restaurant" ? view.slug : "" },
      { enabled: view.name === "restaurant" },
    ),
  );

  if (view.name === "restaurant") {
    return (
      <Screen>
        <Header
          onBack={() => setView({ name: "home" })}
          backLabel="Restaurants"
          eyebrow={menu.data?.cuisine ?? " "}
          title={menu.data?.name ?? " "}
        />
        <Menu
          slug={view.slug}
          cartOwner={cartOwner}
          onCheckout={() => setView({ name: "checkout" })}
        />
      </Screen>
    );
  }
  if (view.name === "checkout") {
    return (
      <Screen>
        <Header
          onBack={() =>
            setView(
              cart
                ? { name: "restaurant", slug: cart.restaurantSlug }
                : { name: "home" },
            )
          }
          backLabel={cart ? "Menu" : "Restaurants"}
          title="Checkout"
        />
        <Checkout
          me={me}
          cartOwner={cartOwner}
          onBrowse={() => setView({ name: "home" })}
          onPlaced={(id) => setView({ name: "order", id, from: "checkout" })}
        />
      </Screen>
    );
  }
  if (view.name === "order") {
    return (
      <OrderScreen
        id={view.id}
        onBack={() => {
          setTab("orders");
          setView({ name: "home" });
        }}
      />
    );
  }

  return (
    <Screen>
      <Header
        eyebrow={me.name ? `Hi, ${me.name.split(" ")[0]}` : "Hi there"}
        title={tab === "orders" ? "Your orders" : "What sounds good?"}
      />
      <View className="flex-1">
        {tab === "restaurants" ? (
          <RestaurantList
            onOpen={(slug) => setView({ name: "restaurant", slug })}
          />
        ) : (
          <OrderList
            onOpen={(id) => setView({ name: "order", id, from: "orders" })}
          />
        )}
      </View>
      {cart && count > 0 ? (
        <View className="border-border border-t px-5 pt-3 pb-1">
          <Button
            label={`View cart · ${cart.restaurantName} · ${formatCents(subtotalCents)}`}
            onPress={() => setView({ name: "checkout" })}
          />
        </View>
      ) : null}
      <Tabs tabs={CUSTOMER_TABS} value={tab} onChange={setTab} />
    </Screen>
  );
}
