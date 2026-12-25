"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import {
  asksForItems,
  errorText,
  formatCents,
  PROBLEM_KIND_LABEL,
} from "@opendash/validators";

import { AdminPage } from "~/components/admin-page";
import { formatDayTime } from "~/components/format";
import { Waiting } from "~/components/load";
import { ProblemChip } from "~/components/order-problems";
import {
  Button,
  Card,
  ChoiceRow,
  Empty,
  Field,
  Input,
  Modal,
  Notice,
  Textarea,
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Problem = RouterOutputs["admin"]["problems"][number];

/** Reads a typed amount. Null when it isn't one. */
function toCents(text: string) {
  const typed = text.trim().replace(/^\$/, "");
  return /^(\d+\.?\d{0,2}|\.\d{1,2})$/.test(typed)
    ? Math.round(Number(typed) * 100)
    : null;
}

function Reply({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <Field
      label="Reply to the customer"
      hint="They read this on their order page."
    >
      <Textarea
        required
        minLength={2}
        maxLength={500}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

/** Gives money back, or closes the report without. Both send a reply. */
function Answer({
  problem: p,
  mode,
  onClose,
}: {
  problem: Problem;
  mode: "refund" | "close";
  onClose: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const start = p.kind === "never_arrived" ? p.refundableCents : p.itemsCents;
  const [amount, setAmount] = useState(
    start > 0 ? (Math.min(start, p.refundableCents) / 100).toFixed(2) : "",
  );
  const [paidBy, setPaidBy] = useState<"restaurant" | "operator">(
    asksForItems(p.kind) ? "restaurant" : "operator",
  );
  const [reply, setReply] = useState("");
  const options = {
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() });
      onClose();
    },
  };
  const refund = useMutation(trpc.admin.refundProblem.mutationOptions(options));
  const close = useMutation(trpc.admin.closeProblem.mutationOptions(options));
  const cents = toCents(amount);
  const tooMuch = cents !== null && cents > p.refundableCents;
  const ok = cents !== null && cents > 0 && !tooMuch;
  const byRestaurant =
    paidBy === "restaurant" ? Math.min(cents ?? 0, p.restaurantMaxCents) : 0;
  const byOperator = (cents ?? 0) - byRestaurant;
  const error = refund.error ?? close.error;

  return (
    <Modal
      title={
        mode === "refund"
          ? `Refund order #${p.order.number}`
          : `Close without a refund`
      }
      onClose={onClose}
    >
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (mode === "close") {
            close.mutate({ problemId: p.id, reply });
          } else if (ok) {
            refund.mutate({
              problemId: p.id,
              amountCents: cents,
              paidBy,
              reply,
            });
          }
        }}
      >
        {mode === "refund" ? (
          <>
            <Field
              label="Amount to give back, dollars"
              hint={
                p.itemsCents > 0
                  ? `The items they picked cost ${formatCents(p.itemsCents)}. You can refund up to ${formatCents(p.refundableCents)}.`
                  : `You can refund up to ${formatCents(p.refundableCents)}, everything the customer paid.`
              }
            >
              <Input
                required
                inputMode="decimal"
                aria-invalid={tooMuch}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            {tooMuch ? (
              <Notice tone="red">
                That is more than the customer paid. The most you can refund is{" "}
                {formatCents(p.refundableCents)}.
              </Notice>
            ) : null}
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">
                Who pays for it?
              </legend>
              {(
                [
                  [
                    "restaurant",
                    p.order.restaurantName,
                    "When food was missing or wrong. It comes off their next payout.",
                  ],
                  [
                    "operator",
                    "OpenDash",
                    "For anything that wasn’t the restaurant’s doing.",
                  ],
                ] as const
              ).map(([key, label, hint]) => (
                <ChoiceRow
                  key={key}
                  type="radio"
                  name="paidBy"
                  checked={paidBy === key}
                  onChange={() => setPaidBy(key)}
                >
                  <span className="font-medium">{label}</span>
                  <span className="text-muted-foreground block text-xs">
                    {hint}
                  </span>
                </ChoiceRow>
              ))}
              <p className="text-muted-foreground text-xs">
                The driver always keeps their pay and tip.
              </p>
            </fieldset>
            {ok && paidBy === "restaurant" && byOperator > 0 ? (
              <Notice tone="amber">
                {p.order.restaurantName} has {formatCents(p.restaurantMaxCents)}{" "}
                left from this order’s food, so it pays{" "}
                {formatCents(byRestaurant)} and OpenDash pays the other{" "}
                {formatCents(byOperator)}.
              </Notice>
            ) : null}
          </>
        ) : null}
        <Reply value={reply} onChange={setReply} />
        {error ? <Notice tone="red">{errorText(error)}</Notice> : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={
              refund.isPending ||
              close.isPending ||
              reply.trim().length < 2 ||
              (mode === "refund" && !ok)
            }
          >
            {mode === "close"
              ? "Send reply and close"
              : ok
                ? `Refund ${formatCents(cents)}`
                : "Refund"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Report({
  problem: p,
  onAnswer,
}: {
  problem: Problem;
  onAnswer: (mode: "refund" | "close") => void;
}) {
  const facts = [
    [
      "Customer",
      [p.order.customerName, p.order.customerPhone].filter(Boolean).join(", "),
    ],
    [
      "Restaurant",
      [p.order.restaurantName, p.order.restaurantPhone]
        .filter(Boolean)
        .join(", "),
    ],
    ["Driver", p.order.driverName ?? "None"],
    [
      "Delivered",
      p.order.deliveredAt
        ? `${formatDayTime(p.order.deliveredAt)}${p.order.leftAtDoor ? ", left at the door" : ""}`
        : "No",
    ],
    ["Customer paid", formatCents(p.order.totalCents)],
  ] as const;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold">
            {PROBLEM_KIND_LABEL[p.kind]}, order{" "}
            <Link
              href={`/admin/orders/${p.order.id}`}
              className="text-primary underline"
            >
              #{p.order.number}
            </Link>
          </h3>
          <p className="text-muted-foreground text-sm">
            Reported {formatDayTime(p.createdAt)}
          </p>
        </div>
        <ProblemChip problem={p} />
      </div>
      {p.note ? (
        <blockquote className="bg-muted mt-3 rounded-lg px-4 py-3 text-sm">
          “{p.note}”
        </blockquote>
      ) : null}
      {p.items.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-1 text-sm">
          {p.items.map((i) => (
            <li key={i.id} className="flex justify-between gap-3">
              <span>
                {i.quantity} × {i.name}
              </span>
              <span className="tabular-nums">{formatCents(i.cents)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <dl className="mt-4 grid gap-x-6 gap-y-2 border-t pt-4 text-sm sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {p.status === "open" ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {p.refundableCents > 0 ? (
            <Button
              variant="ghost"
              aria-label={`Refund order ${p.order.number}`}
              onClick={() => onAnswer("refund")}
            >
              Refund
            </Button>
          ) : null}
          <Button
            variant="quiet"
            aria-label={`Close the report on order ${p.order.number} without a refund`}
            onClick={() => onAnswer("close")}
          >
            Close without a refund
          </Button>
        </div>
      ) : (
        <p className="mt-4 text-sm">
          <span className="font-semibold">You replied:</span> {p.reply}
        </p>
      )}
    </Card>
  );
}

function Problems() {
  const trpc = useTRPC();
  const q = useQuery(
    trpc.admin.problems.queryOptions(undefined, { refetchInterval: 15_000 }),
  );
  const [answering, setAnswering] = useState<{
    problem: Problem;
    mode: "refund" | "close";
  } | null>(null);
  if (!q.data) {
    return <Waiting query={q} what="the reports" />;
  }
  const open = q.data.filter((p) => p.status === "open");
  const done = q.data.filter((p) => p.status !== "open");
  const list = (problems: Problem[]) => (
    <div className="mt-3 flex flex-col gap-4">
      {problems.map((p) => (
        <Report
          key={p.id}
          problem={p}
          onAnswer={(mode) => setAnswering({ problem: p, mode })}
        />
      ))}
    </div>
  );
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <section>
        <h2 className="text-xl font-bold">
          Waiting for an answer{open.length > 0 ? ` (${open.length})` : ""}
        </h2>
        {open.length > 0 ? (
          <>
            <p className="text-muted-foreground mt-1 text-sm">
              Customers were told to expect a reply within a day. Oldest first.
            </p>
            {list(open)}
          </>
        ) : (
          <div className="mt-3">
            <Empty title="Nothing to answer">
              When a customer reports a problem with an order, it appears here.
            </Empty>
          </div>
        )}
      </section>
      {done.length > 0 ? (
        <section>
          <h2 className="text-xl font-bold">Answered</h2>
          {list(done)}
        </section>
      ) : null}
      {answering ? (
        <Answer {...answering} onClose={() => setAnswering(null)} />
      ) : null}
    </div>
  );
}

export default function AdminProblemsPage() {
  return (
    <AdminPage title="Problems">
      <Problems />
    </AdminPage>
  );
}
