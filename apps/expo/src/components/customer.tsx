import type { TextInput as TextInputType } from "react-native";
import { useRef, useState } from "react";
import {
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
  countdown,
  errorText,
  failedText,
  formatCents,
  localWeekday,
  MAX_QUANTITY,
  NO_ANSWER_REASON,
  parseTip,
  TIP_PERCENTS,
  tipForPercent,
  VEHICLE_LABEL,
  zipProblem,
} from "@opendash/validators";

import type { Spot, TypedAddress } from "~/utils/address";
import type { RouterOutputs } from "~/utils/api";
import { useLookup } from "~/utils/address";
import { announce, buzz, useNewIds } from "~/utils/alerts";
import { queryClient, trpc } from "~/utils/api";
import { useCart } from "~/utils/cart";
import { sayTime } from "~/utils/hours";
import { AccountEnd, ProfileCard } from "./account";
import { AddressQuestion, useAddressCheck } from "./address-check";
import { ChatScreen } from "./chat";
import { Header, Tabs } from "./header";
import { place, routeSummary, TripMap, useRoute } from "./map";
import { OrderAgain } from "./order-again";
import { RateOrder } from "./rate-order";
import { ProblemReports, ReportProblem } from "./report-problem";
import {
  AddressFields,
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
  Disclosure,
  Dot,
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
  Row,
  Screen,
  scrollContent,
  Sheet,
  SheetText,
  SheetTitle,
  Stepper,
  Tile,
  timeOf,
  timeRange,
  useBack,
  useNow,
} from "./ui";

type Me = NonNullable<RouterOutputs["me"]["get"]>;
type Restaurant = RouterOutputs["restaurant"]["bySlug"];
type MenuItem = Restaurant["categories"][number]["items"][number];
type SavedAddress = RouterOutputs["me"]["addresses"][number];

type View_ =
  | { name: "home" }
  | { name: "restaurant"; slug: string }
  | { name: "cart" }
  | { name: "checkout" }
  | { name: "order"; id: string }
  | { name: "chat"; id: string };

// ------------------------------------------------------------------- Home

/**
 * One restaurant in the list. The words keep their full color when it can't
 * deliver now: a chip says so instead.
 */
function RestaurantCard({
  r,
  onPress,
}: {
  r: RouterOutputs["restaurant"]["list"][number];
  onPress: () => void;
}) {
  const state = r.tooFarFrom
    ? "Too far"
    : r.isOpen
      ? null
      : r.unavailable
        ? "Unavailable"
        : "Closed";
  const facts = r.tooFarFrom
    ? [`Doesn’t deliver to ${r.tooFarFrom}`]
    : [
        `About ${r.prepMinutes + 15} min`,
        `Delivery from ${formatCents(r.deliveryFromCents)}`,
      ];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[r.name, r.cuisine, state, ...facts, r.description]
        .filter(Boolean)
        .join(". ")}
      onPress={onPress}
      className="active:opacity-70"
    >
      <Card className="gap-3">
        <View className="flex-row items-center gap-3">
          <Tile name={r.name} kind={r.cuisine} side={64} />
          <View className="flex-1 gap-1">
            <Text className="text-foreground text-xl font-bold">{r.name}</Text>
            {r.cuisine ? (
              <Muted className="text-base">{r.cuisine}</Muted>
            ) : null}
            {state ? (
              <Chip tone={state === "Closed" ? "gray" : "amber"}>{state}</Chip>
            ) : null}
          </View>
        </View>
        {r.description ? <Body>{r.description}</Body> : null}
        <View className="border-border border-t pt-3">
          <Body className="font-semibold">{facts.join(" · ")}</Body>
        </View>
      </Card>
    </Pressable>
  );
}

/** Search and filters over the restaurant list. */
function RestaurantList({ onOpen }: { onOpen: (slug: string) => void }) {
  const list = useQuery(trpc.restaurant.list.queryOptions());
  const [search, setSearch] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [cuisine, setCuisine] = useState<string | null>(null);
  if (!list.data) return <LoadState query={list} what="restaurants" />;
  const cuisines = [
    ...new Set(list.data.map((r) => r.cuisine).filter((c) => !!c)),
  ] as string[];
  const words = search.trim().toLowerCase();
  const shown = list.data.filter(
    (r) =>
      (!openOnly || r.isOpen) &&
      (!cuisine || r.cuisine === cuisine) &&
      (!words ||
        [r.name, r.cuisine ?? "", ...r.dishes].some((t) =>
          t.toLowerCase().includes(words),
        )),
  );
  const filtering = !!words || openOnly || !!cuisine;

  return (
    <ScrollView
      contentContainerStyle={scrollContent}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      refreshControl={<Refresh onRefresh={() => list.refetch()} />}
    >
      <TextInput
        accessibilityLabel="Search restaurants and dishes"
        placeholder="Search restaurants and dishes"
        placeholderTextColor={colors.muted}
        value={search}
        onChangeText={setSearch}
        autoCorrect={false}
        clearButtonMode="while-editing"
        returnKeyType="search"
        style={{
          minHeight: 50,
          paddingVertical: 10,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: colors.edge,
          backgroundColor: "#FFFFFF",
          paddingHorizontal: 14,
          fontSize: 16,
          color: colors.ink,
        }}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginHorizontal: -20 }}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }}
      >
        {[
          ["open", "Open now", openOnly, () => setOpenOnly((v) => !v)] as const,
          ...cuisines.map(
            (c) =>
              [
                c,
                c,
                cuisine === c,
                () => setCuisine((v) => (v === c ? null : c)),
              ] as const,
          ),
        ].map(([key, label, on, press]) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected: on }}
            onPress={press}
            style={{
              minHeight: 44,
              paddingHorizontal: 16,
              paddingVertical: 8,
              borderRadius: 22,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: on ? colors.green : colors.edge,
              backgroundColor: on ? colors.tint : "#FFFFFF",
            }}
          >
            <Text
              style={{ fontSize: 15, fontWeight: "600", color: colors.ink }}
            >
              {on ? `✓ ${label}` : label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      {shown.length === 0 ? (
        <View className="items-center gap-3 py-8">
          <Body className="text-center font-semibold">
            {filtering
              ? "No restaurant matches that"
              : "No restaurants here yet. Check back soon."}
          </Body>
          {filtering ? (
            <Button
              label="Clear search and filters"
              variant="ghost"
              onPress={() => {
                setSearch("");
                setOpenOnly(false);
                setCuisine(null);
              }}
            />
          ) : null}
        </View>
      ) : null}
      {shown.map((r) => (
        <RestaurantCard key={r.id} r={r} onPress={() => onOpen(r.slug)} />
      ))}
      <Muted className="text-center">
        Your driver keeps their whole pay and tip. OpenDash adds only the card
        processing fee.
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
  function toggle(group: MenuItem["optionGroups"][number], id: string) {
    setPicked((prev) => {
      const now = prev[group.id] ?? [];
      // An optional single choice can be taken back by pressing it again.
      if (group.maxChoices === 1) {
        const off = group.minChoices === 0 && now.includes(id);
        return { ...prev, [group.id]: off ? [] : [id] };
      }
      if (now.includes(id)) {
        return { ...prev, [group.id]: now.filter((x) => x !== id) };
      }
      if (now.length >= group.maxChoices) return prev;
      return { ...prev, [group.id]: [...now, id] };
    });
  }

  const waitingFor = item.optionGroups.find(
    (g) => (picked[g.id]?.length ?? 0) < g.minChoices,
  );

  return (
    <Sheet
      onClose={onClose}
      footer={
        <Button
          label={
            waitingFor
              ? `Choose: ${waitingFor.name}`
              : `Add to cart · ${formatCents(item.priceCents + extra)}`
          }
          disabled={!!waitingFor}
          onPress={() => onAdd(chosen)}
        />
      }
    >
      <SheetTitle>{item.name}</SheetTitle>
      {item.description ? <SheetText>{item.description}</SheetText> : null}
      {item.optionGroups.map((g) => {
        const now = picked[g.id] ?? [];
        const rule =
          g.minChoices > 0
            ? g.minChoices === g.maxChoices
              ? `Choose ${g.minChoices}`
              : `Choose ${g.minChoices} to ${g.maxChoices}`
            : `Optional, up to ${g.maxChoices}`;
        return (
          <View key={g.id} style={{ gap: 8, marginTop: 6 }}>
            <View accessible accessibilityRole="header" style={{ gap: 2 }}>
              <Text
                style={{ fontSize: 18, fontWeight: "700", color: colors.ink }}
              >
                {g.name}
              </Text>
              <SheetText>{rule}</SheetText>
            </View>
            {g.options.map((o) => {
              const on = now.includes(o.id);
              const full =
                g.maxChoices > 1 && !on && now.length >= g.maxChoices;
              return (
                <OptionRow
                  key={o.id}
                  role={g.maxChoices === 1 ? "radio" : "checkbox"}
                  label={o.name}
                  extra={
                    !o.isAvailable
                      ? "Sold out"
                      : o.extraCents === 0
                        ? undefined
                        : `${o.extraCents > 0 ? "+" : ""}${formatCents(o.extraCents)}`
                  }
                  selected={on}
                  disabled={!o.isAvailable || full}
                  onPress={() => toggle(g, o.id)}
                />
              );
            })}
          </View>
        );
      })}
    </Sheet>
  );
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function Menu({ slug, cartOwner }: { slug: string; cartOwner: string }) {
  const q = useQuery(trpc.restaurant.bySlug.queryOptions({ slug }));
  const { cart, add, clear } = useCart(cartOwner);
  /** Adds the dish once they agree to empty the cart they have. */
  const [replacing, setReplacing] = useState<(() => void) | null>(null);
  const [choosing, setChoosing] = useState<MenuItem | null>(null);
  const r = q.data;
  if (!r) return <LoadState query={q} what="this menu" />;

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
    const go = () => {
      add(r, line);
      buzz("gentle");
      announce(`${item.name} added to your cart.`);
    };
    if (cart && cart.restaurantId !== r.id) setReplacing(() => go);
    else go();
  }

  const inCart = (itemId: string) =>
    cart?.restaurantId === r.id
      ? cart.lines
          .filter((l) => l.menuItemId === itemId)
          .reduce((sum, l) => sum + l.quantity, 0)
      : 0;
  const today = localWeekday();

  return (
    <>
      <ScrollView
        contentContainerStyle={scrollContent}
        refreshControl={<Refresh onRefresh={() => q.refetch()} />}
      >
        {r.isOpen ? null : (
          <Notice>
            {`${r.closedMessage ?? ""} You can still look at the menu.`}
          </Notice>
        )}
        <View className="gap-1">
          {r.description ? <Body>{r.description}</Body> : null}
          <Muted>
            {r.line1}, {r.city}
            {r.hours?.[today]
              ? ` · Open today ${sayTime(r.hours[today][0])} to ${sayTime(r.hours[today][1])}`
              : r.hours
                ? ` · Closed on ${WEEKDAYS[today]}`
                : ""}
          </Muted>
        </View>
        {r.categories.map((c) => (
          <View key={c.id} className="gap-2">
            <Heading>{c.name}</Heading>
            <Card className="gap-0 py-1">
              {c.items.map((item, i) => {
                const n = inCart(item.id);
                const can = r.isOpen && item.isAvailable;
                const chooses = item.optionGroups.length > 0;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={[
                      item.name,
                      formatCents(item.priceCents),
                      item.isAvailable ? null : "Sold out",
                      n > 0 ? `${n} in your cart` : null,
                      item.description,
                    ]
                      .filter(Boolean)
                      .join(". ")}
                    accessibilityHint={
                      !can
                        ? undefined
                        : chooses
                          ? "Opens its choices"
                          : "Adds one to your cart"
                    }
                    accessibilityState={{ disabled: !can }}
                    disabled={!can}
                    onPress={() =>
                      chooses ? setChoosing(item) : put(item, [])
                    }
                    className="active:opacity-70"
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 16,
                        paddingVertical: 16,
                        borderTopWidth: i > 0 ? 1 : 0,
                        borderTopColor: colors.line,
                      }}
                    >
                      <View className="flex-1 gap-1">
                        <Text className="text-foreground text-lg font-semibold">
                          {item.name}
                        </Text>
                        {item.description ? (
                          <Muted className="text-base">
                            {item.description}
                          </Muted>
                        ) : null}
                        <Body className="font-semibold">
                          {formatCents(item.priceCents)}
                          {chooses ? (
                            <Text className="text-muted-foreground font-normal">
                              {" · with choices"}
                            </Text>
                          ) : null}
                        </Body>
                      </View>
                      {can ? (
                        <Dot side={44} tone={n > 0 ? "solid" : "tint"}>
                          <Text
                            allowFontScaling={false}
                            className={
                              n > 0
                                ? "text-primary-foreground text-lg font-bold"
                                : "text-primary text-2xl font-semibold"
                            }
                          >
                            {n > 0 ? n : "+"}
                          </Text>
                        </Dot>
                      ) : item.isAvailable ? null : (
                        <Chip>Sold out</Chip>
                      )}
                    </View>
                  </Pressable>
                );
              })}
            </Card>
          </View>
        ))}
      </ScrollView>
      {choosing ? (
        <OptionPicker
          item={choosing}
          onClose={() => setChoosing(null)}
          onAdd={(ids) => {
            put(choosing, ids);
            setChoosing(null);
          }}
        />
      ) : replacing && cart ? (
        <ConfirmSheet
          title="Start a new cart?"
          confirm="Start a new cart"
          cancel="Keep my cart"
          onConfirm={() => {
            clear();
            replacing();
            setReplacing(null);
          }}
          onClose={() => setReplacing(null)}
        >
          {`Your cart has food from ${cart.restaurantName}. An order comes from one restaurant at a time, so that food is removed.`}
        </ConfirmSheet>
      ) : null}
    </>
  );
}

// ------------------------------------------------------------------- Cart

function EmptyCart({ onBrowse }: { onBrowse: () => void }) {
  return (
    <View className="flex-1 justify-center gap-4 px-6">
      <View className="gap-1">
        <Text className="text-foreground text-center text-lg font-bold">
          Your cart is empty
        </Text>
        <Muted className="text-center text-base">
          Pick a restaurant and add something you like.
        </Muted>
      </View>
      <Button label="Browse restaurants" onPress={onBrowse} />
    </View>
  );
}

function Cart({
  cartOwner,
  onCheckout,
  onBrowse,
  onAddMore,
}: {
  cartOwner: string;
  onCheckout: () => void;
  onBrowse: () => void;
  onAddMore: () => void;
}) {
  const { cart, setQuantity, setNote, subtotalCents } = useCart(cartOwner);
  if (!cart) {
    return <EmptyCart onBrowse={onBrowse} />;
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
        <Card className="gap-3">
          {cart.lines.map((l) => (
            <View key={l.key} className="flex-row items-center gap-3">
              <View className="flex-1">
                <Body className="font-semibold">{l.name}</Body>
                {l.optionNames.length > 0 ? (
                  <Muted>{l.optionNames.join(", ")}</Muted>
                ) : null}
                <Body>{formatCents(l.unitPriceCents * l.quantity)}</Body>
                {l.quantity >= MAX_QUANTITY ? (
                  <Muted>{MAX_QUANTITY} is the most per order.</Muted>
                ) : null}
              </View>
              <Stepper
                one={l.name}
                value={l.quantity}
                min={0}
                max={MAX_QUANTITY}
                onChange={(n) => setQuantity(l.key, n)}
              />
            </View>
          ))}
          <Button label="Add more food" variant="quiet" onPress={onAddMore} />
        </Card>
        <Card className="gap-3">
          <Field
            label="Note for the kitchen"
            placeholder="Allergies, no onions, extra napkins"
            value={cart.note}
            onChangeText={setNote}
            maxLength={240}
            multiline
          />
        </Card>
        <Card className="gap-1.5">
          <Row label="Food" value={formatCents(subtotalCents)} strong />
          <Muted>Delivery, tip and the card fee are shown at checkout.</Muted>
        </Card>
      </ScrollView>
      <View className="border-border border-t px-5 pt-3 pb-2">
        <Button label="Go to checkout" onPress={onCheckout} />
      </View>
    </KeyboardAvoidingView>
  );
}

// --------------------------------------------------------------- Checkout

type Tip = (typeof TIP_PERCENTS)[number] | "other";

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
  const { cart, clear, subtotalCents, reprice, checkoutKey } =
    useCart(cartOwner);
  const saved = useQuery(trpc.me.addresses.queryOptions());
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
  const [tip, setTip] = useState<Tip>(15);
  const [otherTip, setOtherTip] = useState("");
  const notesField = useRef<TextInputType>(null);
  const nameField = useRef<TextInputType>(null);
  const phoneField = useRef<TextInputType>(null);
  // Null until a typed tip makes sense, so it never quietly becomes $0.
  const typedTip = tip === "other" ? parseTip(otherTip) : null;
  const tipCents =
    tip === "other"
      ? (typedTip?.cents ?? null)
      : tipForPercent(subtotalCents, tip);

  // Half a ZIP code would only bring back an error while they are typing.
  const addressReady =
    form.line1.trim().length >= 3 && form.postalCode.trim().length >= 5;
  const usingSaved = (a: SavedAddress) =>
    a.line1 === form.line1 && a.postalCode === form.postalCode;
  // The phone looks up any address the server can't already place exactly.
  const lookup = useLookup(
    addressReady &&
      !zipProblem(form.postalCode) &&
      form.city.trim().length >= 2 &&
      form.state.trim().length >= 2 &&
      !saved.isLoading &&
      !saved.data?.some((a) => usingSaved(a) && !a.approximate)
      ? form
      : null,
  );
  const spot = lookup.result?.kind === "found" ? lookup.result.spot : null;
  const question =
    lookup.result?.kind === "different" || lookup.result?.kind === "missing"
      ? lookup.result
      : null;
  const quote = useQuery(
    trpc.order.quote.queryOptions(
      {
        restaurantId: cart?.restaurantId ?? "",
        dropoff: addressReady
          ? {
              line1: form.line1.trim(),
              postalCode: form.postalCode.trim(),
              ...spot,
            }
          : undefined,
      },
      {
        enabled: !!cart,
        placeholderData: (prev) => prev,
        // Notices when the restaurant closes while this screen is open.
        refetchInterval: 30_000,
      },
    ),
  );
  // The old address's price stays on screen while the new one loads, but
  // nobody can order at it.
  const repricing = quote.isPlaceholderData;

  const place = useMutation(
    trpc.order.place.mutationOptions({
      onSuccess: (order) => {
        clear();
        void queryClient.invalidateQueries({
          queryKey: trpc.order.pathKey(),
        });
        void queryClient.invalidateQueries({ queryKey: trpc.me.pathKey() });
        void queryClient.invalidateQueries({
          queryKey: trpc.restaurant.list.queryKey(),
        });
        onPlaced(order.id);
      },
      // The button stays busy until this is done, so the next press is at the
      // new total.
      onError: async (error) => {
        if (error.data?.priceChanged && cart) {
          const [menu] = await Promise.all([
            queryClient
              .fetchQuery(
                trpc.restaurant.bySlug.queryOptions({
                  slug: cart.restaurantSlug,
                }),
              )
              .catch(() => null),
            quote.refetch(),
          ]);
          if (menu) reprice(menu.categories.flatMap((c) => c.items));
        } else {
          await quote.refetch();
        }
      },
    }),
  );

  if (!cart) {
    return <EmptyCart onBrowse={onBrowse} />;
  }

  const q = quote.data;
  // Once it has failed, until it works. Trying again keeps the message up.
  const noTotal = !q && quote.errorUpdateCount > 0;
  const totals =
    q && tipCents != null
      ? computeTotals({
          subtotalCents,
          deliveryFeeCents: q.deliveryFeeCents,
          tipCents,
          fees: q.fees,
        })
      : null;
  const closed = q?.closedMessage ?? null;
  const undeliverable = addressReady ? (q?.addressMessage ?? null) : null;
  const backCents = q ? q.deliveryFeeCents - q.driverPayCents : 0;
  const missing =
    form.line1.trim().length < 3
      ? "Add a street address"
      : form.city.trim().length < 2 ||
          form.state.trim().length < 2 ||
          form.postalCode.trim().length < 5
        ? "Add a city, state and ZIP"
        : form.name.trim().length < 1
          ? "Add your name"
          : !form.phone.trim()
            ? "Add a phone number"
            : phoneProblem(form.phone)
              ? "Enter a full phone number"
              : tipCents == null
                ? "Enter a tip"
                : undeliverable
                  ? "Can’t deliver to this address"
                  : question
                    ? "Check the address first"
                    : lookup.looking
                      ? "Finding the address…"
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
        {closed ? (
          <Notice>
            {`${closed} Your cart stays here while the app is open.`}
          </Notice>
        ) : null}
        <Card className="gap-3">
          <CardTitle>Where should it go?</CardTitle>
          {saved.data && saved.data.length > 0 ? (
            <Choices
              wrap
              label="Saved address"
              options={saved.data.map(
                (a) => [a.id, a.label ?? a.line1] as const,
              )}
              value={saved.data.find(usingSaved)?.id ?? null}
              onChange={(id) => {
                const a = saved.data.find((x) => x.id === id);
                if (!a) return;
                setForm((f) => ({
                  ...f,
                  line1: a.line1,
                  line2: a.line2 ?? "",
                  city: a.city,
                  state: a.state,
                  postalCode: a.postalCode,
                  notes: a.notes ?? "",
                }));
              }}
            />
          ) : null}
          <AddressFields
            value={form}
            onChange={(key) => set(key)}
            next={notesField}
          />
          <Field
            ref={notesField}
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => nameField.current?.focus()}
            label="Note for the driver"
            placeholder="Buzzer, which door, where to leave it"
            value={form.notes}
            onChangeText={set("notes")}
            maxLength={240}
          />
          {question ? (
            <AddressQuestion
              question={question}
              onUse={(address, found) => {
                lookup.answer(address, { kind: "found", spot: found });
                setForm((f) => ({ ...f, ...address }));
              }}
              onKeep={() => lookup.answer(form, { kind: "unavailable" })}
            />
          ) : undeliverable ? (
            <View accessible accessibilityRole="alert">
              <Notice>{undeliverable}</Notice>
            </View>
          ) : null}
        </Card>

        <Card className="gap-3">
          <CardTitle>Who is it for?</CardTitle>
          <Field
            ref={nameField}
            label="Name"
            value={form.name}
            onChangeText={set("name")}
            autoComplete="name"
            textContentType="name"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => phoneField.current?.focus()}
          />
          <Field
            ref={phoneField}
            error={phoneProblem(form.phone)}
            textContentType="telephoneNumber"
            label="Phone (only your driver sees this)"
            value={form.phone}
            onChangeText={set("phone")}
            keyboardType="phone-pad"
            autoComplete="tel"
          />
        </Card>

        <Card className="gap-3">
          <View className="gap-0.5">
            <CardTitle>Tip your driver</CardTitle>
            <Muted>
              The whole tip goes to your driver, who sees it before accepting.
            </Muted>
          </View>
          <Choices<Tip>
            label="Tip"
            options={[
              ...TIP_PERCENTS.map(
                (p) =>
                  [
                    p,
                    `${p}%\n${formatCents(tipForPercent(subtotalCents, p))}`,
                  ] as const,
              ),
              ["other", "Other"] as const,
            ]}
            value={tip}
            onChange={setTip}
          />
          {tip === "other" ? (
            <Field
              label="Tip in dollars (0 for no tip)"
              value={otherTip}
              onChangeText={setOtherTip}
              keyboardType="decimal-pad"
              placeholder="0.00"
              error={otherTip ? typedTip?.error : null}
              autoFocus
            />
          ) : null}
        </Card>

        <Card className="gap-3">
          <CardTitle>Payment</CardTitle>
          <Notice>
            Test payments are on. No card is charged for this order.
          </Notice>
        </Card>

        {undeliverable ? null : totals && q ? (
          <Card className="gap-1.5">
            <Row label="Food" value={formatCents(totals.subtotalCents)} />
            <Row
              label={`Delivery, ${q.trip.assumed ? "about " : ""}${q.trip.miles} mi`}
              value={formatCents(totals.deliveryFeeCents)}
            />
            <Row label="Tip" value={formatCents(totals.tipCents)} />
            {totals.serviceFeeCents > 0 ? (
              <Row
                label="OpenDash fee"
                value={formatCents(totals.serviceFeeCents)}
              />
            ) : null}
            {totals.processingFeeCents > 0 ? (
              <Row
                label="Card processing fee"
                value={formatCents(totals.processingFeeCents)}
              />
            ) : null}
            <View className="border-border mt-1 border-t pt-2">
              <Row
                label="Most you’ll pay"
                value={formatCents(totals.totalCents)}
                strong
              />
            </View>
            <Body>
              You are charged when the food arrives, never more than this.
            </Body>
            <Disclosure label="How this works">
              <Muted className="text-base">
                {`Delivery costs exactly what your driver earns, which we know once they arrive. About ${formatCents(backCents)} of the delivery price should come off. OpenDash keeps nothing. The only fee is what the card company charges.`}
              </Muted>
            </Disclosure>
          </Card>
        ) : null}
      </ScrollView>
      <View className="border-border gap-2 border-t px-5 pt-3 pb-2">
        <ErrorLine
          error={
            place.error
              ? `${errorText(place.error)}${
                  place.error.data?.priceChanged && totals
                    ? ` The most you’ll pay is now ${formatCents(totals.totalCents)}. Press the button again if that’s fine.`
                    : ""
                }`
              : noTotal
                ? "We couldn’t work out your total. Check your connection."
                : null
          }
        />
        {noTotal ? (
          <Button
            label="Try again"
            busy={quote.isFetching}
            onPress={() => void quote.refetch()}
          />
        ) : (
          <Button
            label={
              closed
                ? "Closed right now"
                : (missing ??
                  (repricing
                    ? "Updating the price…"
                    : totals
                      ? `Place order · ${formatCents(totals.totalCents)}`
                      : "Getting your total…"))
            }
            busy={place.isPending}
            disabled={!!missing || !totals || repricing || !!closed}
            onPress={() => {
              if (!totals || tipCents == null) return;
              place.mutate({
                expectedTotalCents: totals.totalCents,
                idempotencyKey: checkoutKey(),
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
                  ...spot,
                },
                tipCents,
                name: form.name,
                phone: form.phone,
                note: cart.note.trim() || undefined,
              });
            }}
          />
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

// ----------------------------------------------------------------- Orders

type OrderDelivery = NonNullable<RouterOutputs["order"]["byId"]["delivery"]>;

/** Where the driver is right now, with the route to their next stop. */
function DriverMap({
  delivery: d,
  restaurantName,
}: {
  delivery: OrderDelivery;
  restaurantName: string;
}) {
  const name = d.courierFirstName ?? "Your driver";
  const pickup = place(d.pickup, restaurantName);
  const home = place(d.dropoff, "You");
  const driver = place(d.driver, name);
  const pickedUp = d.status === "picked_up";
  const next = pickedUp ? home : pickup;
  const route = useRoute(
    driver,
    next,
    d.vehicle === "foot" ? "walking" : "driving",
  );
  const stops = [
    ...(pickup && !pickedUp ? [{ ...pickup, letter: "R" }] : []),
    ...(home ? [{ ...home, letter: "H" }] : []),
  ];
  if (stops.length === 0 && !driver) return null;

  return (
    <View className="gap-2">
      <TripMap
        stops={stops}
        route={route}
        from={driver}
        to={next}
        driver={driver}
      />
      <Muted>
        {!driver
          ? `${name}’s location shows here once they are on the move.`
          : route
            ? `${name} is about ${routeSummary(route)} from ${pickedUp ? "you" : "the restaurant"}.`
            : `${name} is ${pickedUp ? "on the way to you" : "heading to the restaurant"}.`}
      </Muted>
      {d.dropoffApproximate || (d.pickupApproximate && !pickedUp) ? (
        <Muted>
          Approximate location. A pin shows the middle of the ZIP code, not the
          exact address.
        </Muted>
      ) : null}
    </View>
  );
}

const STEPS = [
  { status: "placed", label: "Order sent" },
  { status: "accepted", label: "Restaurant is preparing it" },
  { status: "ready", label: "Food is ready" },
  { status: "picked_up", label: "On its way to you" },
  { status: "delivered", label: "Delivered" },
] as const;

const FINISHED = ["delivered", "failed", "rejected", "cancelled"];

/** One line that is true right now, and what happens next, if anything does. */
function orderStory(o: {
  status: string;
  restaurantName: string;
  courierFirstName?: string | null;
  arrived?: boolean;
  leftAtDoor?: boolean;
  atDoor?: boolean;
  noDriverNotice?: boolean;
  waitingToCook?: boolean;
}): { now: string; next: string | null } {
  const driver = o.courierFirstName;
  if (o.noDriverNotice && !FINISHED.includes(o.status)) {
    return {
      now: "Still looking for a driver",
      next: "Keep waiting, or cancel and pay nothing.",
    };
  }
  switch (o.status) {
    case "failed":
      return { now: "We couldn’t deliver this order", next: null };
    case "rejected":
      return {
        now: `${o.restaurantName} couldn’t take this order`,
        next: null,
      };
    case "cancelled":
      return { now: "This order was cancelled", next: null };
    case "delivered":
      return {
        now: o.leftAtDoor ? "Your food is at the door" : "Delivered. Enjoy!",
        next: null,
      };
    case "picked_up":
      return o.atDoor
        ? {
            now: `${driver ?? "Your driver"} is at your door`,
            next: "Go and meet them, or send a message.",
          }
        : {
            now: `${driver ?? "Your driver"} is on the way`,
            next: `${driver ?? "Your driver"} hands you the food at your door.`,
          };
    case "ready":
      return {
        now: "Your food is ready",
        next: !driver
          ? "We find a driver to bring it to you."
          : o.arrived
            ? `${driver} is at the restaurant to pick it up.`
            : `${driver} picks it up and brings it to you.`,
      };
    case "accepted":
      return o.waitingToCook
        ? {
            now: "Finding you a driver",
            next: `${o.restaurantName} starts cooking when a driver accepts.`,
          }
        : {
            now: `${o.restaurantName} is preparing your order`,
            next: driver
              ? o.arrived
                ? `${driver} is there, and brings it to you when it’s ready.`
                : `${driver} picks it up when it’s ready.`
              : "A driver picks it up when it’s ready.",
          };
    case "placed":
      return {
        now: `Waiting for ${o.restaurantName} to accept`,
        next: "They say yes and start on your food.",
      };
    default:
      return { now: "Sending your order", next: null };
  }
}

function useOrder(id: string) {
  return useQuery(
    trpc.order.byId.queryOptions(
      { id },
      {
        // Keep the screen live until the order is finished, and while a
        // report is waiting for an answer.
        refetchInterval: (query) => {
          const now = query.state.data;
          if (now?.problems.some((p) => p.status === "open")) return 15_000;
          return FINISHED.includes(now?.status ?? "") ? false : 4000;
        },
      },
    ),
  );
}

/** The driver is at the door and the customer isn't answering. */
function DoorWait({
  driver,
  wait,
  onChat,
}: {
  driver: string;
  wait: NonNullable<OrderDelivery["doorWait"]>;
  onChat: () => void;
}) {
  const now = useNow();
  const over = now >= wait.until.getTime();
  return (
    <Card className="gap-3">
      <View
        accessible
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        className="gap-1"
      >
        <CardTitle>
          {wait.answered
            ? `${driver} is at your door`
            : `${driver} is at your door and can’t reach you`}
        </CardTitle>
        <Body>
          {wait.answered
            ? `${driver} has your message. Please go and meet them.`
            : over
              ? `The time to answer is up, so ${driver} may leave your food at the door.`
              : `Please answer or message by ${timeOf(wait.until)}. After that ${driver} may leave your food at the door.`}
        </Body>
      </View>
      {over || wait.answered ? null : (
        <Text className="text-foreground text-3xl font-bold">
          {countdown(wait.until, now)}
        </Text>
      )}
      <Button label={`Message ${driver}`} onPress={onChat} />
    </Card>
  );
}

function OrderDetail({
  id,
  cartOwner,
  onChat,
  onCart,
}: {
  id: string;
  cartOwner: string;
  onChat: () => void;
  onCart: () => void;
}) {
  const q = useOrder(id);
  const o = q.data;
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: trpc.order.pathKey() });
  const [cancelling, setCancelling] = useState(false);
  const cancel = useMutation(
    trpc.order.cancel.mutationOptions({
      onSuccess: async () => {
        await refresh();
        setCancelling(false);
      },
      onError: () => void refresh(),
    }),
  );
  const keepWaiting = useMutation(
    trpc.order.keepWaiting.mutationOptions({
      onSuccess: refresh,
    }),
  );
  const [reporting, setReporting] = useState(false);
  if (!o) return <LoadState query={q} what="this order" />;
  const failed = o.status === "failed";
  const stopped = failed || o.status === "rejected" || o.status === "cancelled";
  const driver = o.delivery?.courierFirstName ?? "Your driver";
  const reached = STEPS.findIndex((s) => s.status === o.status);
  const stopNote = [...o.events]
    .reverse()
    .find((e) => e.subject === "order" && e.toStatus === o.status)?.note;
  const when = (status: string) =>
    timeOf(
      o.events.find((e) => e.subject === "order" && e.toStatus === status)
        ?.createdAt,
    );
  const t = o.totals;
  const confirmCancel = () => {
    cancel.reset();
    setCancelling(true);
  };
  const story = orderStory({
    status: o.status,
    restaurantName: o.restaurant.name,
    courierFirstName: o.delivery?.courierFirstName,
    arrived: !!o.delivery?.arrivedAt,
    leftAtDoor: o.delivery?.leftAtDoor,
    atDoor: !!o.delivery?.doorWait,
    noDriverNotice: o.noDriverNotice,
    waitingToCook: o.waitingToCook,
  });
  /** Who brings it, said under the step where that gets settled. */
  const detail = (status: string) => {
    if (status !== "accepted" || !o.delivery) return "";
    const { courierFirstName: name, vehicle } = o.delivery;
    if (!name) return " · We find a driver close to when it’s ready";
    const by = vehicle
      ? `, ${vehicle === "foot" ? "on" : "by"} ${vehicle === "foot" ? "foot" : VEHICLE_LABEL[vehicle].toLowerCase()},`
      : "";
    return ` · ${name}${by} ${reached >= 3 ? "delivers it" : o.delivery.arrivedAt ? "is at the restaurant" : "will deliver it"}`;
  };
  const cooking = o.status === "accepted" && !o.waitingToCook;
  const next =
    cooking && o.estimatedReadyAt && !o.delayMinutes
      ? `Food ready around ${timeOf(o.estimatedReadyAt)}, then ${o.delivery?.courierFirstName ?? "a driver"} brings it to you.`
      : story.next;
  // These say what is next themselves, with the buttons to answer.
  const asked =
    !!o.delivery?.doorWait || !!o.noDriverNotice || !!o.noAnswerNotice;

  return (
    <FormScroll refreshControl={<Refresh onRefresh={() => q.refetch()} />}>
      {next && !asked ? (
        <View accessible className="bg-accent gap-2 rounded-2xl p-4">
          {o.arrival ? (
            <View>
              <Muted className="text-base">Arriving around</Muted>
              <Text className="text-foreground text-2xl font-bold">
                {timeRange(o.arrival.from, o.arrival.to)}
              </Text>
            </View>
          ) : null}
          <Body>
            <Text className="font-bold">Next: </Text>
            {next}
          </Body>
        </View>
      ) : null}
      {o.delivery?.doorWait ? (
        <DoorWait driver={driver} wait={o.delivery.doorWait} onChat={onChat} />
      ) : null}
      {o.delivery?.leftAtDoor ? (
        <Notice>
          {`${driver} couldn’t reach you, so your food was left at the door at ${timeOf(o.delivery.deliveredAt)}.`}
        </Notice>
      ) : null}
      {o.delayMinutes ? (
        <Notice>
          {`${o.restaurant.name} needs about ${o.delayMinutes} more minutes. Your food should be ready around ${timeOf(o.estimatedReadyAt)}, and then it comes to you.`}
        </Notice>
      ) : null}

      {o.noDriverNotice && !stopped ? (
        <Card className="gap-3">
          <CardTitle>We haven’t found a driver yet</CardTitle>
          <Body>
            Every driver nearby has been asked and we are still trying. You can
            keep waiting, or cancel and pay nothing.
          </Body>
          <ErrorLine error={keepWaiting.error} />
          <Button
            label="Keep waiting"
            busy={keepWaiting.isPending}
            onPress={() => keepWaiting.mutate({ id })}
          />
          <Button
            label="Cancel and pay nothing"
            variant="ghost"
            onPress={confirmCancel}
          />
        </Card>
      ) : null}

      {o.noAnswerNotice ? (
        <Card className="gap-3">
          <CardTitle>{o.restaurant.name} hasn’t answered yet</CardTitle>
          <Body>
            You can keep waiting or cancel for a full refund.
            {o.autoCancelAt
              ? ` If they don’t answer by ${timeOf(o.autoCancelAt)}, we’ll cancel it for you and you won’t be charged.`
              : ""}
          </Body>
          <ErrorLine error={keepWaiting.error} />
          <Button
            label="Keep waiting"
            busy={keepWaiting.isPending}
            onPress={() => keepWaiting.mutate({ id })}
          />
          <Button
            label="Cancel for a full refund"
            variant="ghost"
            onPress={confirmCancel}
          />
        </Card>
      ) : null}

      {o.delivery &&
      (o.delivery.status === "claimed" || o.delivery.status === "picked_up") ? (
        <DriverMap delivery={o.delivery} restaurantName={o.restaurant.name} />
      ) : null}

      {o.chat.open && !o.delivery?.doorWait ? (
        <Button
          label={`Message ${o.delivery?.courierFirstName ?? "your driver"}`}
          variant="ghost"
          badge={o.chat.unread}
          onPress={onChat}
        />
      ) : null}

      {failed ? (
        <Notice>
          {`${failedText(o.delivery?.failReason ?? null, driver, stopNote)} We’re sorry. You get everything back: you were not charged, and the ${formatCents(t.holdCents)} held on your card was released. There is nothing you need to do.`}
        </Notice>
      ) : stopped ? (
        <Notice>
          {stopNote === NO_ANSWER_REASON
            ? `${stopNote} `
            : stopNote
              ? `${stopNote}. `
              : ""}
          {o.refunded && stopNote === NO_ANSWER_REASON
            ? `The ${formatCents(t.holdCents)} held on your card was released.`
            : o.refunded
              ? `Nothing was charged. The ${formatCents(t.holdCents)} held on your card was released.`
              : ""}
        </Notice>
      ) : (
        <Card className="gap-0">
          {STEPS.map((step, i) => {
            const done = i <= reached;
            return (
              <View
                key={step.status}
                accessible
                accessibilityLabel={`${step.label}. ${done ? ["Done", when(step.status)].filter(Boolean).join(", ") : "Not yet"}${detail(step.status)}`}
                className="flex-row gap-3"
              >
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
                  <Muted className="text-base">
                    {`${done ? when(step.status) : ""}${detail(step.status)}`}
                  </Muted>
                </View>
              </View>
            );
          })}
        </Card>
      )}

      {o.canOrderAgain ? (
        <OrderAgain
          orderId={o.id}
          orderNumber={o.number}
          cartOwner={cartOwner}
          onCart={onCart}
        />
      ) : null}
      <RateOrder key={o.id} order={o} onReport={() => setReporting(true)} />
      <ProblemReports problems={o.problems} />
      {o.canReportProblem ? (
        <Card className="gap-3">
          <View className="gap-0.5">
            <CardTitle>
              {o.problems.length > 0
                ? "Is something else wrong?"
                : "Was something wrong?"}
            </CardTitle>
            <Muted className="text-base">
              Tell us within 48 hours of delivery and we’ll look at it.
            </Muted>
          </View>
          <Button
            label="Report a problem"
            variant="ghost"
            size="small"
            onPress={() => setReporting(true)}
          />
        </Card>
      ) : null}
      {reporting ? (
        <ReportProblem order={o} onClose={() => setReporting(false)} />
      ) : null}
      {cancelling ? (
        <ConfirmSheet
          title="Cancel this order?"
          confirm="Cancel order"
          cancel="Keep my order"
          busy={cancel.isPending}
          error={cancel.error}
          onConfirm={() => cancel.mutate({ id })}
          onClose={() => setCancelling(false)}
        >
          {`You pay nothing. The ${formatCents(t.holdCents)} held on your card is released.`}
        </ConfirmSheet>
      ) : null}

      {o.canCancel && !o.noDriverNotice && !o.noAnswerNotice ? (
        <Button label="Cancel order" variant="ghost" onPress={confirmCancel} />
      ) : null}

      <Card className="gap-1">
        <Muted accessibilityRole="header" className="font-semibold uppercase">
          Delivering to
        </Muted>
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
        <Muted accessibilityRole="header" className="font-semibold uppercase">
          {t.settled ? "Receipt" : "Your order"}
        </Muted>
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
        {o.note ? <Muted>Note for the kitchen: {o.note}</Muted> : null}
        <View className="border-border mt-1 gap-1.5 border-t pt-3">
          <Row label="Food" value={formatCents(t.subtotalCents)} />
          {t.settled ? (
            <>
              <Row
                label="Delivery, paid to your driver"
                value={formatCents(t.deliveryFeeCents - t.deliveryRefundCents)}
              />
              <Row label="Tip" value={formatCents(t.tipCents)} />
              {t.serviceFeeCents > 0 ? (
                <Row
                  label="OpenDash fee"
                  value={formatCents(t.serviceFeeCents)}
                />
              ) : null}
              <Row
                label="Card processing fee"
                value={formatCents(t.processingFeeCents)}
              />
              <Row
                label="Charged to your card"
                value={formatCents(t.totalCents)}
                strong
              />
              {t.refundedCents > 0 ? (
                <>
                  <Row
                    label="Refunded to your card"
                    value={formatCents(-t.refundedCents)}
                  />
                  <Row
                    label="You paid in the end"
                    value={formatCents(t.totalCents - t.refundedCents)}
                    strong
                  />
                </>
              ) : null}
              {t.holdCents > t.totalCents ? (
                <Muted>
                  {formatCents(t.holdCents)} was held at checkout, so{" "}
                  {formatCents(t.holdCents - t.totalCents)} was never charged.
                  The delivery price was {formatCents(t.deliveryFeeCents)} and
                  your driver earned{" "}
                  {formatCents(t.deliveryFeeCents - t.deliveryRefundCents)}.
                </Muted>
              ) : null}
            </>
          ) : (
            <>
              <Row label="Delivery" value={formatCents(t.deliveryFeeCents)} />
              <Row label="Tip" value={formatCents(t.tipCents)} />
              {t.serviceFeeCents > 0 ? (
                <Row
                  label="OpenDash fee"
                  value={formatCents(t.serviceFeeCents)}
                />
              ) : null}
              <Row
                label="Card processing fee"
                value={formatCents(t.processingFeeCents)}
              />
              <Row
                label={stopped ? "Total" : "Held on your card"}
                value={formatCents(t.holdCents)}
                strong
              />
              {stopped ? null : (
                <Muted>
                  You are charged when the food arrives, and never more than
                  this. About {formatCents(t.deliveryRefundCents)} of the
                  delivery price should come off.
                </Muted>
              )}
            </>
          )}
        </View>
      </Card>

      {o.ledger && t.settled ? (
        <Card className="gap-1.5">
          <Muted accessibilityRole="header" className="font-semibold uppercase">
            Where your money went
          </Muted>
          <Row
            label={o.restaurant.name}
            value={formatCents(o.ledger.restaurantCents)}
          />
          <Row
            label={`${o.delivery?.courierFirstName ?? "Your driver"}, pay and tip`}
            value={formatCents(o.ledger.courierCents)}
          />
          <Row
            label="Card company"
            value={formatCents(o.ledger.processorCents)}
          />
          <Row label="OpenDash" value={formatCents(o.ledger.coopCents)} />
        </Card>
      ) : null}
    </FormScroll>
  );
}

function newMessages(count: number) {
  return `${count} new ${count === 1 ? "message" : "messages"}`;
}

function OrderList({
  cartOwner,
  onOpen,
  onCart,
  onBrowse,
}: {
  cartOwner: string;
  onOpen: (id: string) => void;
  onCart: () => void;
  onBrowse: () => void;
}) {
  const q = useQuery({
    ...trpc.order.mine.queryOptions(),
    refetchInterval: 5000,
  });
  if (!q.data) return <LoadState query={q} what="your orders" />;
  if (q.data.length === 0) {
    return (
      <View className="flex-1 justify-center gap-4 px-6">
        <View className="gap-1">
          <Text className="text-foreground text-center text-lg font-bold">
            No orders yet
          </Text>
          <Muted className="text-center text-base">
            When you order, you can follow it here.
          </Muted>
        </View>
        <Button label="Browse restaurants" onPress={onBrowse} />
      </View>
    );
  }
  return (
    <>
      <ConnectionBanner query={q} />
      <ScrollView
        contentContainerStyle={scrollContent}
        refreshControl={<Refresh onRefresh={() => q.refetch()} />}
      >
        {q.data.map((o) => (
          <Card key={o.id} className="gap-3">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Order ${o.number} from ${o.restaurantName}, ${dayOf(o.placedAt)}. ${orderStory(o).now.replace(/[.!]$/, "")}. Total ${formatCents(o.totalCents)}.${o.unreadIds.length > 0 ? ` ${newMessages(o.unreadIds.length)}.` : ""}`}
              onPress={() => onOpen(o.id)}
              className="active:opacity-70"
            >
              <View className="gap-2">
                <View className="flex-row items-start justify-between gap-3">
                  <View className="flex-1">
                    <Text className="text-foreground text-lg font-bold">
                      {o.restaurantName}
                    </Text>
                    <Muted>
                      #{o.number} · {dayOf(o.placedAt)} ·{" "}
                      {formatCents(o.totalCents)}
                    </Muted>
                  </View>
                  <Chip
                    tone={
                      o.status === "delivered"
                        ? "gray"
                        : ["rejected", "cancelled", "failed"].includes(o.status)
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
                          : o.status === "failed"
                            ? "Not delivered"
                            : o.status === "picked_up"
                              ? "On its way"
                              : o.status === "placed"
                                ? "Sent"
                                : o.status === "ready"
                                  ? "Food is ready"
                                  : "Accepted"}
                  </Chip>
                </View>
                {FINISHED.includes(o.status) ? null : (
                  <Body className="font-semibold">{orderStory(o).now}</Body>
                )}
                {o.unreadIds.length > 0 ? (
                  <Text className="text-primary text-base font-semibold">
                    {`${newMessages(o.unreadIds.length)} from ${o.courierFirstName ?? "your driver"}`}
                  </Text>
                ) : null}
              </View>
            </Pressable>
            {o.canOrderAgain ? (
              <OrderAgain
                orderId={o.id}
                orderNumber={o.number}
                cartOwner={cartOwner}
                onCart={onCart}
              />
            ) : null}
          </Card>
        ))}
      </ScrollView>
    </>
  );
}

// ---------------------------------------------------------------- Account

const EMPTY_ADDRESS = {
  label: "",
  line1: "",
  line2: "",
  city: "",
  state: "",
  postalCode: "",
  notes: "",
};

function AddressSheet({
  address,
  onClose,
}: {
  address: SavedAddress | null;
  onClose: () => void;
}) {
  const [form, setForm] = useState(
    address
      ? {
          label: address.label ?? "",
          line1: address.line1,
          line2: address.line2 ?? "",
          city: address.city,
          state: address.state,
          postalCode: address.postalCode,
          notes: address.notes ?? "",
        }
      : EMPTY_ADDRESS,
  );
  const [removing, setRemoving] = useState(false);
  const notes = useRef<TextInputType>(null);
  const find = useAddressCheck();
  const set = (key: keyof typeof form) => (text: string) => {
    find.clear();
    setForm((f) => ({ ...f, [key]: text }));
  };
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.me.pathKey() });
    // Which restaurants are close enough may have changed.
    void queryClient.invalidateQueries({
      queryKey: trpc.restaurant.list.queryKey(),
    });
    onClose();
  };
  const save = useMutation(
    trpc.me.saveAddress.mutationOptions({ onSuccess: done }),
  );
  const remove = useMutation(
    trpc.me.deleteAddress.mutationOptions({ onSuccess: done }),
  );
  const ok =
    form.line1.trim().length >= 3 &&
    form.city.trim().length >= 2 &&
    form.state.trim().length >= 2 &&
    form.postalCode.trim().length >= 5;
  const send = (to: TypedAddress, spot?: Spot) =>
    save.mutate({
      id: address?.id,
      label: form.label.trim() || undefined,
      line1: to.line1,
      line2: form.line2.trim() || undefined,
      city: to.city,
      state: to.state,
      postalCode: to.postalCode,
      notes: form.notes.trim() || undefined,
      ...spot,
    });
  // Only a new or changed address, or one never placed exactly, is looked up.
  const placed =
    address?.line1 === form.line1 &&
    address.postalCode === form.postalCode &&
    !address.approximate;
  if (removing && address) {
    return (
      <Sheet
        onClose={onClose}
        footer={
          <>
            <ErrorLine error={remove.error} />
            <Button
              label="Remove address"
              busy={remove.isPending}
              onPress={() => remove.mutate({ id: address.id })}
            />
            <Button
              label="Keep it"
              variant="ghost"
              disabled={remove.isPending}
              onPress={() => setRemoving(false)}
            />
          </>
        }
      >
        <SheetTitle>{`Remove ${address.label ?? address.line1}?`}</SheetTitle>
        <SheetText>
          {`${address.line1}, ${address.city} is taken off your saved addresses. Orders you already placed don’t change.`}
        </SheetText>
      </Sheet>
    );
  }
  return (
    <Sheet
      onClose={onClose}
      footer={
        find.question ? null : (
          <>
            <ErrorLine error={save.error} />
            <Button
              label={
                ok ? "Save address" : "Fill in street, city, state and ZIP"
              }
              busy={find.busy || save.isPending}
              disabled={!ok}
              onPress={() => {
                if (placed) send(form);
                else void find.check(form, (spot) => send(form, spot));
              }}
            />
          </>
        )
      }
    >
      <SheetTitle>{address ? "Edit address" : "Add an address"}</SheetTitle>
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
      ) : null}
      <AddressFields value={form} onChange={(key) => set(key)} next={notes} />
      <Field
        ref={notes}
        label="Note for the driver"
        placeholder="Buzzer, which door, where to leave it"
        value={form.notes}
        onChangeText={set("notes")}
        maxLength={240}
      />
      <Field
        label="Name for this address (optional)"
        placeholder="Home, Work"
        value={form.label}
        onChangeText={set("label")}
        maxLength={30}
      />
      {address ? (
        <Button
          label="Remove this address"
          variant="quiet"
          size="small"
          onPress={() => setRemoving(true)}
        />
      ) : null}
    </Sheet>
  );
}

function Account({ me }: { me: Me }) {
  const saved = useQuery(trpc.me.addresses.queryOptions());
  const [editing, setEditing] = useState<SavedAddress | "new" | null>(null);
  return (
    <FormScroll>
      <ProfileCard me={me} />
      <Card className="gap-3">
        <CardTitle>Saved addresses</CardTitle>
        {!saved.data ? (
          <LoadState query={saved} what="your addresses" />
        ) : saved.data.length === 0 ? (
          <Muted className="text-base">
            Addresses you order to are saved here.
          </Muted>
        ) : null}
        {saved.data?.map((a) => (
          <Pressable
            key={a.id}
            accessibilityRole="button"
            accessibilityLabel={`${a.label ? `${a.label}, ` : ""}${a.line1}, ${a.city}. Edit`}
            onPress={() => setEditing(a)}
            className="border-border flex-row items-center gap-3 border-t pt-3 active:opacity-70"
          >
            <View className="flex-1">
              <Body className="font-semibold">{a.label ?? a.line1}</Body>
              <Muted>
                {a.line1}
                {a.line2 ? `, ${a.line2}` : ""}, {a.city}
              </Muted>
              {a.approximate ? (
                <Muted>Approximate location, from the ZIP code</Muted>
              ) : null}
            </View>
            <Text className="text-primary text-base font-semibold">Edit</Text>
          </Pressable>
        ))}
        <Button
          label="Add an address"
          variant="ghost"
          onPress={() => setEditing("new")}
        />
      </Card>
      <Card className="gap-2">
        <CardTitle>Payment</CardTitle>
        <Muted className="text-base">
          Test payments are on, so there are no cards to save yet. Saved cards
          arrive with real payments.
        </Muted>
      </Card>
      <Card className="gap-2">
        <CardTitle>Notifications</CardTitle>
        <Muted className="text-base">
          Order updates show in the app while it is open. Phone notifications
          are not switched on yet.
        </Muted>
      </Card>
      <AccountEnd />
      {editing ? (
        <AddressSheet
          address={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </FormScroll>
  );
}

// ------------------------------------------------------------------ Shell

const CUSTOMER_TABS = [
  ["restaurants", "Restaurants"],
  ["orders", "Orders"],
  ["account", "Account"],
] as const;
type CustomerTab = (typeof CUSTOMER_TABS)[number][0];

/** The way back to the cart, on every screen, as long as it has food in it. */
function CartBar({
  cartOwner,
  onPress,
}: {
  cartOwner: string;
  onPress: () => void;
}) {
  const { cart, count, subtotalCents } = useCart(cartOwner);
  if (!cart) return null;
  const label = `View cart · ${count} ${count === 1 ? "item" : "items"} · ${formatCents(subtotalCents)}`;
  return (
    <View className="border-border border-t px-5 pt-3 pb-2">
      <Button
        label={label}
        accessibilityLabel={`${label.replaceAll(" · ", ", ")}, from ${cart.restaurantName}`}
        onPress={onPress}
      />
    </View>
  );
}

function OrderScreen({
  id,
  cartOwner,
  onBack,
  onChat,
  onCart,
}: {
  id: string;
  cartOwner: string;
  onBack: () => void;
  onChat: () => void;
  onCart: () => void;
}) {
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
            ? orderStory({
                status: o.status,
                restaurantName: o.restaurant.name,
                courierFirstName: o.delivery?.courierFirstName,
                arrived: !!o.delivery?.arrivedAt,
                leftAtDoor: o.delivery?.leftAtDoor,
                atDoor: !!o.delivery?.doorWait,
                noDriverNotice: o.noDriverNotice,
                waitingToCook: o.waitingToCook,
              }).now
            : "Your order"
        }
      />
      <ConnectionBanner query={q} />
      <View style={{ flex: 1 }}>
        <OrderDetail
          id={id}
          cartOwner={cartOwner}
          onChat={onChat}
          onCart={onCart}
        />
      </View>
      <CartBar cartOwner={cartOwner} onPress={onCart} />
    </Screen>
  );
}

export function CustomerApp({ me, cartOwner }: { me: Me; cartOwner: string }) {
  const [view, setView] = useState<View_>({ name: "home" });
  const [tab, setTab] = useState<CustomerTab>("restaurants");
  const { cart } = useCart(cartOwner);
  const menu = useQuery(
    trpc.restaurant.bySlug.queryOptions(
      { slug: view.name === "restaurant" ? view.slug : "" },
      { enabled: view.name === "restaurant" },
    ),
  );

  // Order news reaches the customer on every screen, not just the order's own.
  const orders = useQuery({
    ...trpc.order.mine.queryOptions(),
    refetchInterval: (query) =>
      query.state.data?.some((o) => !FINISHED.includes(o.status))
        ? 5000
        : false,
  }).data;
  const newsId = (o: NonNullable<typeof orders>[number]) =>
    `${o.id} ${orderStory(o).now}`;
  useNewIds(orders?.map(newsId), (fresh) => {
    // They just sent a "placed" order themselves, so that one is no news.
    const changed = orders?.filter(
      (o) => o.status !== "placed" && fresh.includes(newsId(o)),
    );
    if (!changed?.length) return;
    buzz("gentle");
    changed.forEach((o) => announce(`Order ${o.number}. ${orderStory(o).now}`));
  });
  const unread = orders?.flatMap((o) => o.unreadIds);
  useNewIds(unread, (fresh) => {
    const from = orders?.find((o) =>
      fresh.some((m) => o.unreadIds.includes(m)),
    );
    // They are already reading it.
    if (!from || (view.name === "chat" && view.id === from.id)) return;
    buzz("gentle");
    announce(`New message from ${from.courierFirstName ?? "your driver"}.`);
  });

  const toMenu = () =>
    setView(
      cart
        ? { name: "restaurant", slug: cart.restaurantSlug }
        : { name: "home" },
    );
  const back = () => {
    switch (view.name) {
      case "restaurant":
        return setView({ name: "home" });
      case "cart":
        return toMenu();
      case "checkout":
        return setView({ name: "cart" });
      case "order":
        setTab("orders");
        return setView({ name: "home" });
      case "chat":
        // Opening the chat marked it as read, so clear the badge too.
        void queryClient.invalidateQueries({ queryKey: trpc.order.pathKey() });
        return setView({ name: "order", id: view.id });
      default:
        return setTab("restaurants");
    }
  };
  // The chat has its own.
  useBack(
    view.name === "chat" || (view.name === "home" && tab === "restaurants")
      ? null
      : back,
  );

  if (view.name === "restaurant") {
    return (
      <Screen>
        <Header
          onBack={back}
          backLabel="Restaurants"
          eyebrow={menu.data?.cuisine ?? " "}
          title={menu.data?.name ?? " "}
        />
        <Menu slug={view.slug} cartOwner={cartOwner} />
        <CartBar
          cartOwner={cartOwner}
          onPress={() => setView({ name: "cart" })}
        />
      </Screen>
    );
  }
  if (view.name === "cart") {
    return (
      <Screen>
        <Header
          onBack={back}
          backLabel={cart ? "Menu" : "Restaurants"}
          eyebrow={cart?.restaurantName}
          title="Your cart"
        />
        <Cart
          cartOwner={cartOwner}
          onBrowse={() => setView({ name: "home" })}
          onAddMore={toMenu}
          onCheckout={() => setView({ name: "checkout" })}
        />
      </Screen>
    );
  }
  if (view.name === "checkout") {
    return (
      <Screen>
        <Header
          onBack={back}
          backLabel="Cart"
          eyebrow={cart?.restaurantName}
          title="Checkout"
        />
        <Checkout
          me={me}
          cartOwner={cartOwner}
          onBrowse={() => setView({ name: "home" })}
          onPlaced={(id) => setView({ name: "order", id })}
        />
      </Screen>
    );
  }
  if (view.name === "order") {
    return (
      <OrderScreen
        id={view.id}
        onBack={back}
        cartOwner={cartOwner}
        onChat={() => setView({ name: "chat", id: view.id })}
        onCart={() => setView({ name: "cart" })}
      />
    );
  }
  if (view.name === "chat") {
    return <ChatScreen orderId={view.id} backLabel="Order" onBack={back} />;
  }

  return (
    <Screen>
      <Header
        eyebrow={me.name ? `Hi, ${me.name.split(" ")[0]}` : "Hi there"}
        title={
          tab === "orders"
            ? "Your orders"
            : tab === "account"
              ? "Your account"
              : "What sounds good?"
        }
      />
      <View className="flex-1">
        {tab === "restaurants" ? (
          <RestaurantList
            onOpen={(slug) => setView({ name: "restaurant", slug })}
          />
        ) : tab === "orders" ? (
          <OrderList
            cartOwner={cartOwner}
            onOpen={(id) => setView({ name: "order", id })}
            onCart={() => setView({ name: "cart" })}
            onBrowse={() => setTab("restaurants")}
          />
        ) : (
          <Account me={me} />
        )}
      </View>
      <CartBar
        cartOwner={cartOwner}
        onPress={() => setView({ name: "cart" })}
      />
      <Tabs
        tabs={CUSTOMER_TABS}
        value={tab}
        badge={{
          tab: "orders",
          count: unread?.length ?? 0,
          says: newMessages(unread?.length ?? 0),
        }}
        onChange={setTab}
      />
    </Screen>
  );
}
