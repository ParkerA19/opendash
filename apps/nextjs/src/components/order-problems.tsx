"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import type { ProblemKind } from "@opendash/validators";
import {
  asksForItems,
  errorText,
  formatCents,
  PROBLEM_KIND_LABEL,
  PROBLEM_SENT_TEXT,
} from "@opendash/validators";

import { useTRPC } from "~/trpc/react";
import { Button, Card, Chip, inputClass, Modal, Notice } from "./ui";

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
  return p.status === "open" ? (
    <Chip tone="amber">Sent</Chip>
  ) : p.status === "refunded" ? (
    <Chip tone="green">Refunded {formatCents(p.refundCents)}</Chip>
  ) : (
    <Chip>Closed</Chip>
  );
}

/** What was reported about an order, and what OpenDash answered. */
export function ProblemReports({ problems }: { problems: Problem[] }) {
  return problems.map((p) => (
    <Card key={p.id}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-bold">Reported problem</h2>
        <ProblemChip problem={p} />
      </div>
      <p className="mt-2 text-sm">
        <span className="font-semibold">{PROBLEM_KIND_LABEL[p.kind]}</span>
        {p.items.length > 0 ? `: ${problemItems(p)}` : ""}
      </p>
      {p.note ? (
        <p className="text-muted-foreground mt-1 text-sm">“{p.note}”</p>
      ) : null}
      {p.status === "open" ? (
        <p className="mt-3 text-sm">{PROBLEM_SENT_TEXT}</p>
      ) : (
        <div className="bg-muted mt-3 rounded-lg px-4 py-3 text-sm">
          <p className="font-semibold">OpenDash replied</p>
          <p className="mt-0.5">{p.reply}</p>
          {p.status === "refunded" ? (
            <p className="text-muted-foreground mt-1">
              {formatCents(p.refundCents)} is going back to your card. Banks
              usually take a few days to show it.
            </p>
          ) : null}
        </div>
      )}
    </Card>
  ));
}

/** The form a customer fills in when something was wrong with their order. */
export function ReportProblem({
  order,
  onClose,
}: {
  order: Order;
  onClose: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<ProblemKind | null>(null);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const send = useMutation(
    trpc.order.reportProblem.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: trpc.order.pathKey() });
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

  return (
    <Modal title="Report a problem" onClose={onClose}>
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!kind) return;
          send.mutate({
            orderId: order.id,
            kind,
            items: needsItems ? items : [],
            note: note.trim() || undefined,
          });
        }}
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">What went wrong?</legend>
          {KINDS.map(([key, label]) => (
            <label
              key={key}
              className="has-checked:border-primary has-checked:bg-accent flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-sm"
            >
              <input
                type="radio"
                name="kind"
                className="accent-primary size-4"
                checked={kind === key}
                onChange={() => setKind(key)}
              />
              {label}
            </label>
          ))}
        </fieldset>

        {needsItems ? (
          <fieldset className="flex flex-col divide-y rounded-lg border px-4">
            <legend className="mb-2 text-sm font-medium">
              {kind === "missing_items"
                ? "Which items were missing?"
                : "Which items were wrong or poor quality?"}
            </legend>
            {order.items.map((i) => {
              const quantity = picked[i.id] ?? 0;
              return (
                <div key={i.id} className="flex items-center gap-3 py-3">
                  <label className="flex flex-1 cursor-pointer items-center gap-3 text-sm">
                    <input
                      type="checkbox"
                      className="accent-primary size-4"
                      checked={quantity > 0}
                      onChange={(e) =>
                        setPicked((p) => ({
                          ...p,
                          [i.id]: e.target.checked ? i.quantity : 0,
                        }))
                      }
                    />
                    <span>
                      {i.name}
                      {i.options.length > 0 ? (
                        <span className="text-muted-foreground block text-xs">
                          {i.options.join(", ")}
                        </span>
                      ) : null}
                    </span>
                  </label>
                  {i.quantity > 1 && quantity > 0 ? (
                    <select
                      aria-label={`How many ${i.name}`}
                      className="bg-background h-9 rounded-lg border px-2 text-sm"
                      value={quantity}
                      onChange={(e) =>
                        setPicked((p) => ({
                          ...p,
                          [i.id]: Number(e.target.value),
                        }))
                      }
                    >
                      {Array.from({ length: i.quantity }, (_, n) => (
                        <option key={n + 1} value={n + 1}>
                          {n + 1} of {i.quantity}
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>
              );
            })}
          </fieldset>
        ) : null}

        {kind ? (
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">
              {kind === "other"
                ? "Tell us what was wrong"
                : "Anything else we should know? (optional)"}
            </span>
            <textarea
              className={`${inputClass} h-24 py-2`}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        ) : null}

        {send.error ? (
          <Notice tone="red">{errorText(send.error)}</Notice>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!ready || send.isPending}>
            Send report
          </Button>
        </div>
      </form>
    </Modal>
  );
}
