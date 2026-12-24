import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMutation } from "@tanstack/react-query";

import type { Thumb } from "@opendash/validators";
import { errorText, THUMB_LABEL } from "@opendash/validators";

import type { RouterOutputs } from "~/utils/api";
import { queryClient, trpc } from "~/utils/api";
import { Body, Button, Card, colors, Field, Muted } from "./ui";

type Order = RouterOutputs["order"]["byId"];

const QUESTION = {
  food: "How was the food?",
  delivery: "How was the delivery?",
} as const;

function Question({
  order,
  about,
  onReport,
}: {
  order: Order;
  about: "food" | "delivery";
  onReport: () => void;
}) {
  const saved = order.rating?.[about] ?? null;
  const savedNote =
    (about === "food" ? order.rating?.foodNote : order.rating?.deliveryNote) ??
    "";
  const [note, setNote] = useState(savedNote);
  const rate = useMutation(
    trpc.order.rate.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: trpc.order.pathKey() }),
    }),
  );
  const chosen = rate.isPending ? rate.variables.thumb : saved;
  return (
    <View className="gap-2">
      <Body className="font-semibold">{QUESTION[about]}</Body>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {(["up", "down"] as Thumb[]).map((thumb) => {
          const on = chosen === thumb;
          return (
            <Pressable
              key={thumb}
              accessibilityRole="button"
              accessibilityLabel={`${QUESTION[about]} ${THUMB_LABEL[thumb]}`}
              accessibilityState={{ selected: on, disabled: rate.isPending }}
              disabled={rate.isPending}
              onPress={() => rate.mutate({ orderId: order.id, about, thumb })}
              style={{
                flex: 1,
                height: 52,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                borderRadius: 12,
                borderWidth: 2,
                borderColor: on ? colors.green : colors.line,
                backgroundColor: on ? colors.tint : "#FFFFFF",
              }}
            >
              <Text style={{ fontSize: 18 }}>
                {thumb === "up" ? "👍" : "👎"}
              </Text>
              <Text
                style={{ fontSize: 16, fontWeight: "600", color: colors.ink }}
              >
                {`${THUMB_LABEL[thumb]}${on ? " ✓" : ""}`}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {chosen ? (
        <>
          <Field
            label="Add a note (optional)"
            value={note}
            onChangeText={setNote}
            maxLength={300}
          />
          {note.trim() !== savedNote ? (
            <Button
              label="Save note"
              variant="ghost"
              className="h-12"
              busy={rate.isPending}
              onPress={() =>
                rate.mutate({ orderId: order.id, about, thumb: chosen, note })
              }
            />
          ) : null}
        </>
      ) : null}
      {chosen === "down" && order.canReportProblem ? (
        <>
          <Muted className="text-base">
            Was something wrong with your order? Report it and OpenDash will
            look at it.
          </Muted>
          <Button
            label="Report a problem"
            variant="ghost"
            className="h-12"
            onPress={onReport}
          />
        </>
      ) : null}
      {rate.isSuccess ? (
        <Muted accessibilityLiveRegion="polite">Thanks, saved.</Muted>
      ) : null}
      {rate.error ? (
        <Text
          accessibilityRole="alert"
          style={{ color: "#B3261E", fontSize: 16 }}
        >
          {errorText(rate.error)}
        </Text>
      ) : null}
    </View>
  );
}

/** Two optional questions after delivery. Answers can change for 48 hours. */
export function RateOrder({
  order,
  onReport,
}: {
  order: Order;
  onReport: () => void;
}) {
  if (!order.canRate) {
    const given = (["food", "delivery"] as const).flatMap((about) => {
      const thumb = order.rating?.[about];
      return thumb ? [`${QUESTION[about]} ${THUMB_LABEL[thumb]}.`] : [];
    });
    if (given.length === 0) return null;
    return (
      <Card className="gap-1">
        <Text className="text-foreground text-lg font-bold">Your rating</Text>
        <Body>{given.join(" ")}</Body>
      </Card>
    );
  }
  return (
    <Card className="gap-4">
      <View className="gap-0.5">
        <Text className="text-foreground text-lg font-bold">
          How did it go?
        </Text>
        <Muted>
          Optional. You can change your answers for 48 hours. The restaurant
          sees what you say about the food, without your name. Drivers only see
          an overall score.
        </Muted>
      </View>
      <Question order={order} about="food" onReport={onReport} />
      <Question order={order} about="delivery" onReport={onReport} />
    </Card>
  );
}
