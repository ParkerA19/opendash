import { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
} from "react-native";
import { useMutation, useQuery } from "@tanstack/react-query";

import { formatCents } from "@opendash/validators";

import type { RouterOutputs } from "~/utils/api";
import { queryClient, trpc } from "~/utils/api";
import { Header, Tabs } from "./header";
import { Body, Button, Card, Chip, colors, Muted, Screen, timeOf } from "./ui";

type Board = RouterOutputs["kitchen"]["board"];
type BoardOrder = Board["orders"][number];

const scrollContent = { gap: 16, paddingHorizontal: 20, paddingBottom: 32 };
const READY_IN = [10, 20, 30, 45];
const REJECT_REASONS = ["Too busy right now", "Out of an item", "Closing soon"];

function refreshKitchen() {
  return queryClient.invalidateQueries({ queryKey: trpc.kitchen.pathKey() });
}

const mutationDefaults = {
  onSuccess: refreshKitchen,
  onError: (e: { message: string }) => {
    Alert.alert("That didn’t work", e.message);
    void refreshKitchen();
  },
};

function minutesSince(date: Date | null) {
  if (!date) return "";
  const m = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
  return m < 1 ? "just now" : `${m} min ago`;
}

function Ticket({ order }: { order: BoardOrder }) {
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
          <Muted>
            {courier ? `${courier} is collecting it.` : "Finding a courier."}
          </Muted>
          <Button
            label="Mark ready for pickup"
            busy={ready.isPending}
            onPress={() => ready.mutate({ orderId: order.id })}
          />
        </>
      ) : (
        <Chip tone={order.status === "picked_up" ? "gray" : "green"}>
          {order.status === "picked_up"
            ? `Collected by ${courier ?? "the courier"}`
            : courier
              ? `Waiting for ${courier}`
              : "Waiting for a courier"}
        </Chip>
      )}
    </Card>
  );
}

function Orders({ board }: { board: Board }) {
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
    <ScrollView contentContainerStyle={scrollContent}>
      <Card className="flex-row items-center justify-between">
        <View className="flex-1 gap-0.5">
          <Text className="text-foreground text-lg font-bold">
            {restaurant.isOpen ? "Taking orders" : "Paused"}
          </Text>
          <Muted>
            {restaurant.isOpen
              ? "Customers can order from you now."
              : "Customers see you as closed."}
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
                <Ticket key={o.id} order={o} />
              ))}
            </View>
          ) : null,
        )
      )}
    </ScrollView>
  );
}

function Menu({ restaurantId }: { restaurantId: string }) {
  const menu = useQuery(trpc.kitchen.menu.queryOptions({ restaurantId }));
  const setAvailable = useMutation(
    trpc.kitchen.setItemAvailable.mutationOptions(mutationDefaults),
  );
  if (menu.isLoading) {
    return (
      <View className="flex-1 items-center justify-center">
        <ActivityIndicator color={colors.green} />
      </View>
    );
  }
  return (
    <ScrollView contentContainerStyle={scrollContent}>
      <Muted className="text-base">
        Switch a dish off when you run out. To add dishes or change prices, use
        the OpenDash website.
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
                <View className="flex-1">
                  <Body className="font-semibold">{item.name}</Body>
                  <Muted>
                    {formatCents(item.priceCents)}
                    {item.isAvailable ? "" : " · Sold out"}
                  </Muted>
                </View>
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
          </Card>
        </View>
      ))}
    </ScrollView>
  );
}

const KITCHEN_TABS = [
  ["orders", "Orders"],
  ["menu", "Menu"],
] as const;

export function KitchenApp({ restaurantId }: { restaurantId: string }) {
  const [tab, setTab] = useState<"orders" | "menu">("orders");
  const board = useQuery({
    ...trpc.kitchen.board.queryOptions({ restaurantId }),
    refetchInterval: 4000,
  });
  const waiting =
    board.data?.orders.filter((o) => o.status === "placed").length ?? 0;

  return (
    <Screen>
      <Header
        eyebrow={board.data?.restaurant.name ?? " "}
        title={
          tab === "menu"
            ? "Menu"
            : waiting > 0
              ? `${waiting} new ${waiting === 1 ? "order" : "orders"}`
              : "Orders"
        }
      />
      <View className="flex-1">
        {tab === "menu" ? (
          <Menu restaurantId={restaurantId} />
        ) : board.data ? (
          <Orders board={board.data} />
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
      <Tabs tabs={KITCHEN_TABS} value={tab} onChange={setTab} />
    </Screen>
  );
}
