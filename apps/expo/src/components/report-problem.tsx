import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useMutation } from "@tanstack/react-query";

import type { ProblemKind } from "@opendash/validators";
import {
  asksForItems,
  errorText,
  formatCents,
  PROBLEM_KIND_LABEL,
  PROBLEM_SENT_TEXT,
} from "@opendash/validators";

import type { RouterOutputs } from "~/utils/api";
import { queryClient, trpc } from "~/utils/api";
import {
  Body,
  Button,
  Card,
  Chip,
  colors,
  Field,
  Muted,
  OptionRow,
  Sheet,
  SheetError,
  SheetText,
  SheetTitle,
} from "./ui";

type Order = RouterOutputs["order"]["byId"];
type Problem = Order["problems"][number];

const KINDS = Object.entries(PROBLEM_KIND_LABEL) as [ProblemKind, string][];

export function problemItems(p: Pick<Problem, "items">) {
  return p.items.map((i) => `${i.quantity} × ${i.name}`).join(", ");
}

/** Where a report stands, in the words the customer reads. */
export function ProblemChip({
  problem: p,
}: {
  problem: Pick<Problem, "status" | "refundCents">;
}) {
  return (
    <Chip
      tone={
        p.status === "open"
          ? "amber"
          : p.status === "refunded"
            ? "green"
            : "gray"
      }
    >
      {p.status === "open"
        ? "Sent"
        : p.status === "refunded"
          ? `Refunded ${formatCents(p.refundCents)}`
          : "Closed"}
    </Chip>
  );
}

/** What the customer reported, and what OpenDash answered. */
export function ProblemReports({ problems }: { problems: Problem[] }) {
  return problems.map((p) => (
    <Card key={p.id} className="gap-2">
      <View className="flex-row items-start justify-between gap-3">
        <Text className="text-foreground flex-1 text-lg font-bold">
          Your report
        </Text>
        <ProblemChip problem={p} />
      </View>
      <Body>
        {PROBLEM_KIND_LABEL[p.kind]}
        {p.items.length > 0 ? `: ${problemItems(p)}` : ""}
      </Body>
      {p.note ? <Muted>“{p.note}”</Muted> : null}
      {p.status === "open" ? (
        <Body>{PROBLEM_SENT_TEXT}</Body>
      ) : (
        <View className="bg-muted gap-1 rounded-xl p-3">
          <Body className="font-semibold">OpenDash replied</Body>
          <Body>{p.reply}</Body>
          {p.status === "refunded" ? (
            <Muted>
              {formatCents(p.refundCents)} is going back to your card. Banks
              usually take a few days to show it.
            </Muted>
          ) : null}
        </View>
      )}
    </Card>
  ));
}

function Step({
  label,
  text,
  disabled,
  onPress,
}: {
  label: string;
  text: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: 44,
        height: 44,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.line,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Text style={{ fontSize: 20, fontWeight: "600", color: colors.ink }}>
        {text}
      </Text>
    </Pressable>
  );
}

/** The form a customer fills in when something was wrong with their order. */
export function ReportProblem({
  order,
  onClose,
}: {
  order: Order;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<ProblemKind | null>(null);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const send = useMutation(
    trpc.order.reportProblem.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.order.pathKey() });
        onClose();
      },
    }),
  );
  const needsItems = kind !== null && asksForItems(kind);
  const items = Object.entries(picked)
    .filter(([, quantity]) => quantity > 0)
    .map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
  const ready =
    kind !== null &&
    (!needsItems || items.length > 0) &&
    (kind !== "other" || note.trim().length > 0);
  const setCount = (id: string, quantity: number) =>
    setPicked((p) => ({ ...p, [id]: quantity }));

  return (
    <Sheet onClose={onClose}>
      <ScrollView
        contentContainerStyle={{ gap: 14, padding: 20 }}
        keyboardShouldPersistTaps="handled"
      >
        <SheetTitle>Report a problem</SheetTitle>
        <SheetText>What went wrong?</SheetText>
        <View style={{ gap: 8 }}>
          {KINDS.map(([key, label]) => (
            <OptionRow
              key={key}
              label={label}
              selected={kind === key}
              onPress={() => setKind(key)}
            />
          ))}
        </View>

        {needsItems ? (
          <View style={{ gap: 8 }}>
            <SheetText>
              {kind === "missing_items"
                ? "Which items were missing?"
                : "Which items were wrong or poor quality?"}
            </SheetText>
            {order.items.map((i) => {
              const quantity = picked[i.id] ?? 0;
              return (
                <View key={i.id} style={{ gap: 8 }}>
                  <OptionRow
                    role="checkbox"
                    label={i.name}
                    hint={i.options.join(", ") || undefined}
                    selected={quantity > 0}
                    onPress={() =>
                      setCount(i.id, quantity > 0 ? 0 : i.quantity)
                    }
                  />
                  {i.quantity > 1 && quantity > 0 ? (
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 12,
                        paddingLeft: 16,
                      }}
                    >
                      <Step
                        label={`One fewer ${i.name}`}
                        text="−"
                        disabled={quantity <= 1}
                        onPress={() => setCount(i.id, quantity - 1)}
                      />
                      <Text style={{ fontSize: 16, color: colors.ink }}>
                        {quantity} of {i.quantity}
                      </Text>
                      <Step
                        label={`One more ${i.name}`}
                        text="+"
                        disabled={quantity >= i.quantity}
                        onPress={() => setCount(i.id, quantity + 1)}
                      />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : null}

        {kind ? (
          <Field
            label={
              kind === "other"
                ? "Tell us what was wrong"
                : "Anything else we should know? (optional)"
            }
            value={note}
            onChangeText={setNote}
            maxLength={500}
            multiline
          />
        ) : null}
        {send.error ? <SheetError>{errorText(send.error)}</SheetError> : null}
        <Button
          label="Send report"
          busy={send.isPending}
          disabled={!ready}
          onPress={() => {
            if (!kind) return;
            send.mutate({
              orderId: order.id,
              kind,
              items: needsItems ? items : [],
              note: note.trim() || undefined,
            });
          }}
        />
      </ScrollView>
    </Sheet>
  );
}
