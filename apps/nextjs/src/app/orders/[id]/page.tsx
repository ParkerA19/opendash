"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { cn } from "@opendash/ui";
import {
  countdown,
  errorText,
  failedText,
  formatCents,
  NO_ANSWER_REASON,
  REPORT_HOURS,
  straightLineMiles,
} from "@opendash/validators";

import { useNewIds, useTabTitle } from "~/components/alerts";
import { formatTime, formatTimeRange } from "~/components/format";
import { Gate, Page } from "~/components/header";
import { ConnectionLost, Waiting } from "~/components/load";
import { OrderAgain } from "~/components/order-again";
import { ProblemReports, ReportProblem } from "~/components/order-problems";
import { RateOrder } from "~/components/rate-order";
import { TripMap } from "~/components/trip-map";
import {
  Button,
  buttonClass,
  Card,
  Confirm,
  Empty,
  Input,
  Notice,
  Tick,
  useNow,
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

const STEPS = [
  { status: "placed", label: "Order sent" },
  { status: "accepted", label: "Being made" },
  { status: "ready", label: "Food is ready" },
  { status: "picked_up", label: "On its way" },
  { status: "delivered", label: "Delivered" },
] as const;

type OrderDelivery = NonNullable<RouterOutputs["order"]["byId"]["delivery"]>;

/** Where the driver is, in words and on a map that says the same thing. */
function DriverSpot({
  delivery: d,
  restaurantName,
}: {
  delivery: OrderDelivery;
  restaurantName: string;
}) {
  const name = d.courierFirstName ?? "Your driver";
  const pickedUp = d.status === "picked_up";
  const next = pickedUp ? d.dropoff : d.pickup;
  const miles = d.driver && next ? straightLineMiles(d.driver, next) : null;
  const where = pickedUp ? "you" : "the restaurant";
  const says = !d.driver
    ? `${name}’s location shows here once they are on the move.`
    : miles == null
      ? `${name} is ${pickedUp ? "on the way to you" : "heading to the restaurant"}.`
      : miles < 0.1
        ? `${name} is right by ${where}.`
        : `${name} is about ${miles.toFixed(1)} mi from ${where}.`;
  const stops = [
    ...(d.pickup ? [{ ...d.pickup, letter: "R" }] : []),
    ...(d.dropoff ? [{ ...d.dropoff, letter: "H" }] : []),
  ];
  return (
    <Card>
      <h2 className="text-lg font-bold">
        Where {d.courierFirstName ?? "your driver"} is
      </h2>
      {stops.length > 0 || d.driver ? (
        <div className="mt-3">
          <TripMap
            stops={stops}
            driver={
              d.driver
                ? {
                    lat: d.driver.lat,
                    lng: d.driver.lng,
                    letter: name.charAt(0).toUpperCase(),
                  }
                : null
            }
            toward={next}
            label={`Map with ${restaurantName}, marked R, and your address, marked H. ${says}`}
            approximate={d.pickupApproximate || d.dropoffApproximate}
          />
        </div>
      ) : null}
      <p className="mt-3">{says}</p>
      {d.driver ? (
        <p className="text-muted-foreground mt-1 text-sm">
          Updated {formatTime(d.driver.seenAt)}.
        </p>
      ) : null}
    </Card>
  );
}

/** The driver is at the door and the customer isn't answering. */
function DoorWait({
  driver,
  wait,
}: {
  driver: string;
  wait: { until: Date; answered: boolean };
}) {
  const now = useNow();
  const over = now >= wait.until.getTime();
  return (
    <Card className="border-warn-foreground/30 bg-warn text-warn-foreground">
      <div role="alert">
        <h2 className="text-lg font-bold">
          {wait.answered
            ? `${driver} is at your door`
            : `${driver} is at your door and can’t reach you`}
        </h2>
        <p className="mt-1 text-sm">
          {wait.answered
            ? `${driver} has your message. Please go and meet them.`
            : over
              ? `The time to answer is up, so ${driver} may leave your food at the door.`
              : `Please answer or message by ${formatTime(wait.until)}. After that ${driver} may leave your food at the door.`}
        </p>
      </div>
      {over || wait.answered ? null : (
        <p className="mt-2 text-2xl font-bold tabular-nums" aria-hidden>
          {countdown(wait.until, now)}
        </p>
      )}
      <a href="#messages" className={buttonClass("primary", "md", "mt-4")}>
        Message {driver}
      </a>
    </Card>
  );
}

/** Messages with the driver. Once the delivery ends they can only be read. */
function Chat({
  orderId,
  driver,
  open,
}: {
  orderId: string;
  driver: string;
  open: boolean;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const thread = useQuery(
    trpc.chat.thread.queryOptions(
      { orderId },
      { refetchInterval: open ? 3000 : false, retry: false },
    ),
  );
  const [body, setBody] = useState("");
  const send = useMutation(
    trpc.chat.send.mutationOptions({
      onSuccess: () => {
        setBody("");
        void queryClient.invalidateQueries({ queryKey: trpc.chat.pathKey() });
      },
    }),
  );
  const log = useRef<HTMLDivElement>(null);
  const messages = thread.data?.messages ?? [];
  const count = messages.length;
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [count]);
  // After the delivery there is nothing to show unless something was said.
  if (!open && count === 0) return null;

  return (
    <Card id="messages" className="scroll-mt-20">
      <h2 className="text-lg font-bold">Messages with {driver}</h2>
      {thread.data ? (
        <div
          ref={log}
          role="log"
          aria-label={`Messages with ${driver}`}
          tabIndex={0}
          className="mt-3 flex max-h-72 flex-col gap-3 overflow-y-auto"
        >
          {count === 0 ? (
            <p className="text-muted-foreground text-sm">
              No messages yet. Say where to leave the food, or ask where they
              are.
            </p>
          ) : null}
          {messages.map((m) => (
            <div
              key={m.id}
              className={cn(
                "flex max-w-[80%] flex-col gap-1",
                m.mine ? "items-end self-end" : "items-start self-start",
              )}
            >
              <p className="text-muted-foreground text-xs">
                <span className="text-foreground font-semibold">
                  {m.mine ? "You" : driver}
                </span>{" "}
                {formatTime(m.createdAt)}
              </p>
              <p
                className={cn(
                  "rounded-2xl px-3.5 py-2 text-sm wrap-anywhere",
                  m.mine ? "bg-primary text-primary-foreground" : "bg-muted",
                )}
              >
                {m.body}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3">
          <Waiting query={thread} what="your messages" />
        </div>
      )}
      {open ? (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (body.trim()) send.mutate({ orderId, body: body.trim() });
          }}
        >
          <Input
            aria-label={`Message ${driver}`}
            placeholder={`Message ${driver}`}
            maxLength={500}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <Button type="submit" disabled={send.isPending || !body.trim()}>
            Send
          </Button>
        </form>
      ) : (
        <p className="text-muted-foreground mt-3 text-sm">
          The delivery is over, so new messages can’t be sent.
        </p>
      )}
      {send.error ? (
        <p role="alert" className="text-destructive mt-2 text-sm">
          {errorText(send.error)}
        </p>
      ) : null}
    </Card>
  );
}

type Order = RouterOutputs["order"]["byId"];

const VEHICLE_BY = {
  bike: "by bike",
  scooter: "by scooter",
  car: "by car",
  foot: "on foot",
} as const;

function readyText(at: Date | null) {
  if (!at) return "When the food is ready,";
  return at.getTime() > Date.now()
    ? `The food should be ready around ${formatTime(at)}. Then`
    : "The food should be ready any minute. Then";
}

/** What is happening now, and what happens after that. */
function story(o: Order): { now: string; next: string | null } {
  const name = o.delivery?.courierFirstName;
  const driver = name ?? "Your driver";
  const place = o.restaurant.name;
  switch (o.status) {
    case "pending_payment":
      return { now: "Your order hasn’t been paid for", next: null };
    case "placed":
      return {
        now: `Waiting for ${place} to accept`,
        next: "They say yes and start cooking. You only pay once the food arrives.",
      };
    case "accepted":
      if (o.waitingToCook) {
        return {
          now: "Finding you a driver",
          next: `${place} starts cooking when a driver accepts.`,
        };
      }
      return {
        now: `${place} is making your food`,
        next: `${readyText(o.estimatedReadyAt)} ${name ?? "a driver"} brings it to you.`,
      };
    case "ready":
      return name
        ? {
            now: `Your food is ready and waiting for ${name}`,
            next: `${name} picks it up and brings it to you. You don’t need to go anywhere.`,
          }
        : {
            now: "Your food is ready. We’re finding a driver",
            next: "A driver picks it up and brings it to you. You don’t need to go anywhere.",
          };
    case "picked_up":
      return o.delivery?.doorWait
        ? { now: `${driver} is at your door`, next: null }
        : {
            now: `${driver} is on the way with your food`,
            next: "They hand it to you at your door. Keep your phone close.",
          };
    case "delivered":
      return {
        now: o.delivery?.leftAtDoor
          ? "Your food is at the door"
          : "Delivered. Enjoy!",
        next: null,
      };
    case "failed":
      return { now: "We couldn’t deliver this order", next: null };
    case "rejected":
      return { now: `${place} couldn’t take this order`, next: null };
    case "cancelled":
      return { now: "This order was cancelled", next: null };
  }
}

/** Who brings it, for the step where the food is being made. */
function driverPlan({ status, delivery: d }: Order) {
  if (!d) return null;
  if (!d.courierFirstName) return "Finding a driver";
  const by = d.vehicle ? `, ${VEHICLE_BY[d.vehicle]},` : "";
  const does =
    status === "picked_up" || status === "delivered"
      ? "delivers it"
      : d.arrivedAt
        ? "is at the restaurant"
        : "will deliver it";
  return `${d.courierFirstName}${by} ${does}`;
}

/** What to do when something is off, whatever stage the order is at. */
function Help({
  order: o,
  onCancel,
  onReport,
}: {
  order: Order;
  onCancel: () => void;
  onReport: () => void;
}) {
  const cooking = o.status === "accepted" || o.status === "ready";
  const waiting = o.problems.some((p) => p.status === "open");
  return (
    <Card>
      <h2 className="text-lg font-bold">Need help?</h2>
      <div className="mt-2 flex flex-col gap-3 text-sm">
        {o.canCancel ? (
          <p>
            {o.status === "placed"
              ? "You can cancel for free until the restaurant accepts."
              : "No driver has been found, so you can cancel and pay nothing."}
          </p>
        ) : cooking ? (
          <p>
            {o.restaurant.name}{" "}
            {o.waitingToCook ? "has accepted" : "has started on your food"}, so
            this order can’t be cancelled any more.
          </p>
        ) : o.status === "picked_up" ? (
          <p>
            Your food is on its way, so this order can’t be cancelled any more.
            For anything about the delivery, message your driver.
          </p>
        ) : null}
        {o.canReportProblem ? (
          <p>
            Missing, wrong or cold food? Tell us within {REPORT_HOURS} hours of
            delivery and we’ll look at it.
          </p>
        ) : waiting ? (
          <p>We have your report and will reply on this page.</p>
        ) : null}
        {o.restaurant.phone ? (
          <p>
            Question about the food? Call {o.restaurant.name} at{" "}
            <a
              href={`tel:${o.restaurant.phone}`}
              className="text-primary font-semibold whitespace-nowrap underline"
            >
              {o.restaurant.phone}
            </a>
            .
          </p>
        ) : null}
      </div>
      {o.canCancel || o.canReportProblem ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {o.canReportProblem ? (
            <Button variant="ghost" onClick={onReport}>
              Report a problem
            </Button>
          ) : null}
          {o.canCancel ? (
            <Button variant="danger" onClick={onCancel}>
              Cancel order
            </Button>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function OrderView({ id }: { id: string }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: trpc.order.pathKey() });
  const cancel = useMutation(
    trpc.order.cancel.mutationOptions({
      onSuccess: async () => {
        await refresh();
        setCancelling(false);
      },
      // It may have moved on in the meantime, so show how it stands now.
      onError: () => void refresh(),
    }),
  );
  const keepWaiting = useMutation(
    trpc.order.keepWaiting.mutationOptions({ onSuccess: refresh }),
  );
  const q = useQuery(
    trpc.order.byId.queryOptions(
      { id },
      {
        // Keep the page live until the order is finished, and while a
        // report is waiting for an answer.
        refetchInterval: (query) => {
          const now = query.state.data;
          if (now?.problems.some((p) => p.status === "open")) return 15_000;
          return ["delivered", "failed", "rejected", "cancelled"].includes(
            now?.status ?? "",
          )
            ? false
            : 4000;
        },
        // Keeps the name of the browser tab right while it is hidden.
        refetchIntervalInBackground: true,
        retry: false,
      },
    ),
  );
  const [reporting, setReporting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const askCancel = () => {
    cancel.reset();
    setCancelling(true);
  };
  const o = q.data;
  const { now: headline, next } = o ? story(o) : { now: null, next: null };
  useTabTitle(headline);
  const [said, setSaid] = useState("");
  useNewIds(headline ? [headline] : undefined, ([latest]) =>
    setSaid(latest ?? ""),
  );
  if (!o) {
    return ["NOT_FOUND", "BAD_REQUEST"].includes(q.error?.data?.code ?? "") ? (
      <Empty title="We couldn’t find that order">
        <p>It may belong to another account, or the link is wrong.</p>
        <Link href="/orders" className={buttonClass("primary", "md", "mt-4")}>
          See your orders
        </Link>
      </Empty>
    ) : (
      <Waiting query={q} what="your order" />
    );
  }

  const failed = o.status === "failed";
  const stopped = failed || o.status === "rejected" || o.status === "cancelled";
  const t = o.totals;
  const driver = o.delivery?.courierFirstName ?? "your driver";
  const reached = STEPS.findIndex((s) => s.status === o.status);
  const stopNote = [...o.events]
    .reverse()
    .find((e) => e.subject === "order" && e.toStatus === o.status)?.note;
  const when = (status: string) =>
    formatTime(
      o.events.find((e) => e.subject === "order" && e.toStatus === status)
        ?.createdAt,
    );

  const live = !stopped && o.status !== "delivered";

  return (
    <>
      {live ? <ConnectionLost query={q} /> : null}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex flex-col gap-6">
          <div>
            <p className="text-muted-foreground text-sm">
              Order #{o.number} from {o.restaurant.name}
            </p>
            <h1 className="mt-1 text-3xl font-bold">{headline}</h1>
            <p aria-live="polite" className="sr-only">
              {said}
            </p>
            {o.arrival && !o.noDriverNotice ? (
              <p className="mt-2 text-xl">
                Arriving around{" "}
                <strong>{formatTimeRange(o.arrival.from, o.arrival.to)}</strong>
              </p>
            ) : null}
            {next ? (
              <p className="mt-2 text-lg">
                <span className="font-semibold">Next:</span> {next}
              </p>
            ) : null}
            {o.canOrderAgain ? (
              <div className="mt-3">
                <OrderAgain orderId={o.id} />
              </div>
            ) : null}
          </div>

          {o.delivery?.doorWait ? (
            <DoorWait
              driver={o.delivery.courierFirstName ?? "Your driver"}
              wait={o.delivery.doorWait}
            />
          ) : null}
          {o.delayMinutes ? (
            <Notice tone="amber">
              <strong>
                {o.restaurant.name} needs about {o.delayMinutes} more minutes.
              </strong>{" "}
              Your food should be ready around {formatTime(o.estimatedReadyAt)},
              and then it comes to you.
            </Notice>
          ) : null}
          {o.delivery?.leftAtDoor ? (
            <Notice tone="amber">
              {o.delivery.courierFirstName ?? "Your driver"} couldn’t reach you,
              so your food was left at the door at{" "}
              {formatTime(o.delivery.deliveredAt)}.
            </Notice>
          ) : null}
          {o.noDriverNotice && !stopped ? (
            <Card className="border-warn-foreground/30 bg-warn">
              <h2 className="text-warn-foreground text-lg font-bold">
                We haven’t found a driver yet
              </h2>
              <p className="text-warn-foreground mt-1 text-sm">
                Every driver nearby has been asked and we are still trying. You
                can keep waiting, or cancel and pay nothing.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  disabled={keepWaiting.isPending}
                  onClick={() => keepWaiting.mutate({ id: o.id })}
                >
                  Keep waiting
                </Button>
                <Button variant="ghost" onClick={askCancel}>
                  Cancel and pay nothing
                </Button>
              </div>
            </Card>
          ) : null}
          {o.noAnswerNotice ? (
            <Card className="border-warn-foreground/30 bg-warn">
              <h2 className="text-warn-foreground text-lg font-bold">
                {o.restaurant.name} hasn’t answered yet
              </h2>
              <p className="text-warn-foreground mt-1 text-sm">
                You can keep waiting, or cancel and pay nothing.
                {o.autoCancelAt
                  ? ` If they don’t answer by ${formatTime(o.autoCancelAt)}, we’ll cancel it for you and you won’t be charged.`
                  : ""}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  disabled={keepWaiting.isPending}
                  onClick={() => keepWaiting.mutate({ id: o.id })}
                >
                  Keep waiting
                </Button>
                <Button variant="ghost" onClick={askCancel}>
                  Cancel and pay nothing
                </Button>
              </div>
            </Card>
          ) : null}
          {keepWaiting.error ? (
            <Notice tone="red">{errorText(keepWaiting.error)}</Notice>
          ) : null}

          {failed ? (
            <Notice tone="red">
              <p className="font-semibold">
                {failedText(
                  o.delivery?.failReason ?? null,
                  o.delivery?.courierFirstName ?? "Your driver",
                  stopNote,
                )}
              </p>
              <p className="mt-1">
                We’re sorry. You get everything back: you were not charged, and
                the hold of {formatCents(t.holdCents)} on your card was
                released. There is nothing you need to do.
              </p>
            </Notice>
          ) : stopped ? (
            <Notice tone="red">
              {stopNote === NO_ANSWER_REASON
                ? `${stopNote} `
                : stopNote
                  ? `Reason: ${stopNote}. `
                  : ""}
              {o.refunded && stopNote === NO_ANSWER_REASON
                ? `The hold of ${formatCents(t.holdCents)} on your card was released.`
                : o.refunded
                  ? `The hold of ${formatCents(t.holdCents)} on your card was released. You were not charged.`
                  : ""}
            </Notice>
          ) : (
            <Card>
              <ol className="flex flex-col">
                {STEPS.map((step, i) => {
                  const done = i <= reached;
                  // Cooking and driving take a while, the rest is a moment.
                  const under =
                    i === reached &&
                    (step.status === "accepted" || step.status === "picked_up");
                  return (
                    <li
                      key={step.status}
                      aria-current={i === reached ? "step" : undefined}
                      className="flex gap-4"
                    >
                      <div aria-hidden className="flex flex-col items-center">
                        <span
                          className={cn(
                            "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2",
                            under
                              ? "border-primary ring-accent ring-4"
                              : done
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-input-border",
                          )}
                        >
                          {under ? (
                            <span className="bg-primary size-2.5 rounded-full" />
                          ) : done ? (
                            <Tick />
                          ) : null}
                        </span>
                        {i < STEPS.length - 1 ? (
                          <span
                            className={cn(
                              "my-1 w-0.5 flex-1",
                              i < reached ? "bg-primary" : "bg-border",
                            )}
                          />
                        ) : null}
                      </div>
                      <div
                        className={cn("pb-5", !done && "text-muted-foreground")}
                      >
                        <p className={cn(done && "font-semibold")}>
                          {step.status === "accepted" && o.waitingToCook
                            ? "Accepted"
                            : step.label}
                          <span className="sr-only">
                            {under ? ", now" : done ? ", done" : ", not yet"}
                          </span>
                        </p>
                        <p className="text-muted-foreground text-sm">
                          {[
                            done ? when(step.status) : null,
                            step.status === "accepted" ? driverPlan(o) : null,
                          ]
                            .filter(Boolean)
                            .join(". ")}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </Card>
          )}

          {o.delivery?.status === "claimed" ||
          o.delivery?.status === "picked_up" ? (
            <DriverSpot
              delivery={o.delivery}
              restaurantName={o.restaurant.name}
            />
          ) : null}

          <RateOrder key={o.id} order={o} onReport={() => setReporting(true)} />
          <ProblemReports problems={o.problems} />
          {reporting ? (
            <ReportProblem order={o} onClose={() => setReporting(false)} />
          ) : null}

          {o.chat.open || (!live && o.delivery?.courierFirstName) ? (
            <Chat orderId={o.id} driver={driver} open={o.chat.open} />
          ) : null}

          <Card>
            <h2 className="text-lg font-bold">Delivering to</h2>
            <p className="mt-2 text-sm">
              {o.customerName}
              <br />
              {o.dropoff.line1}
              {o.dropoff.line2 ? `, ${o.dropoff.line2}` : ""}
              <br />
              {o.dropoff.city}, {o.dropoff.state} {o.dropoff.postalCode}
            </p>
            {o.dropoff.notes ? (
              <p className="text-muted-foreground mt-2 text-sm">
                Note: {o.dropoff.notes}
              </p>
            ) : null}
          </Card>

          <Help
            order={o}
            onCancel={askCancel}
            onReport={() => setReporting(true)}
          />
        </div>

        <aside className="flex flex-col gap-6">
          <Card>
            <h2 className="text-lg font-bold">Your order</h2>
            <ul className="mt-3 flex flex-col gap-2 text-sm">
              {o.items.map((i) => (
                <li key={i.id} className="flex justify-between gap-3">
                  <span>
                    {i.quantity} × {i.name}
                    {i.options.length > 0 ? (
                      <span className="text-muted-foreground block text-xs">
                        {i.options.join(", ")}
                      </span>
                    ) : null}
                  </span>
                  <span className="tabular-nums">
                    {formatCents(i.unitPriceCents * i.quantity)}
                  </span>
                </li>
              ))}
            </ul>
            {o.note ? (
              <p className="text-muted-foreground mt-3 text-sm">
                Note for the kitchen: {o.note}
              </p>
            ) : null}
            <dl className="mt-4 flex flex-col gap-1 border-t pt-3 text-sm">
              {(
                [
                  ["Food", t.subtotalCents],
                  t.settled
                    ? [
                        "Delivery, paid to your driver",
                        t.deliveryFeeCents - t.deliveryRefundCents,
                      ]
                    : ["Delivery", t.deliveryFeeCents],
                  ["Tip", t.tipCents],
                  ...(t.serviceFeeCents > 0
                    ? ([["OpenDash fee", t.serviceFeeCents]] as const)
                    : []),
                  ["Card processing fee", t.processingFeeCents],
                ] as [string, number][]
              ).map(([label, value]) => (
                <div key={label} className="flex justify-between">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="tabular-nums">{formatCents(value)}</dd>
                </div>
              ))}
              <div className="mt-1 flex justify-between border-t pt-2 text-base font-bold">
                <dt>
                  {t.settled
                    ? "Charged to your card"
                    : stopped
                      ? "Total"
                      : "Held on your card"}
                </dt>
                <dd className="tabular-nums">
                  {formatCents(t.settled ? t.totalCents : t.holdCents)}
                </dd>
              </div>
              {t.refundedCents > 0 ? (
                <>
                  <div className="flex justify-between">
                    <dt>Refunded to your card</dt>
                    <dd className="tabular-nums">
                      {formatCents(-t.refundedCents)}
                    </dd>
                  </div>
                  <div className="flex justify-between text-base font-bold">
                    <dt>You paid in the end</dt>
                    <dd className="tabular-nums">
                      {formatCents(t.totalCents - t.refundedCents)}
                    </dd>
                  </div>
                </>
              ) : null}
            </dl>
            {t.settled && t.holdCents > t.totalCents ? (
              <p className="text-muted-foreground mt-2 text-xs">
                {formatCents(t.holdCents)} was held at checkout, so{" "}
                {formatCents(t.holdCents - t.totalCents)} was never charged. The
                delivery price was {formatCents(t.deliveryFeeCents)} and your
                driver earned{" "}
                {formatCents(t.deliveryFeeCents - t.deliveryRefundCents)}.
              </p>
            ) : !t.settled && !stopped ? (
              <p className="text-muted-foreground mt-2 text-xs">
                You are charged when the food arrives, and never more than this.
                About {formatCents(t.deliveryRefundCents)} of the delivery price
                should come off.
              </p>
            ) : null}
          </Card>

          {o.ledger && t.settled ? (
            <Card className="bg-accent border-transparent">
              <h2 className="text-lg font-bold">Where your money went</h2>
              <dl className="mt-3 flex flex-col gap-2 text-sm">
                {(
                  [
                    [o.restaurant.name, o.ledger.restaurantCents],
                    [
                      `${o.delivery?.courierFirstName ?? "Your driver"}, pay and tip`,
                      o.ledger.courierCents,
                    ],
                    ["Card company", o.ledger.processorCents],
                    ["OpenDash", o.ledger.coopCents],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-3">
                    <dt>{label}</dt>
                    <dd className="font-semibold tabular-nums">
                      {formatCents(value)}
                    </dd>
                  </div>
                ))}
              </dl>
            </Card>
          ) : null}
        </aside>
      </div>
      {cancelling ? (
        <Confirm
          title="Cancel this order?"
          confirm="Cancel order"
          keep="Keep order"
          pending={cancel.isPending}
          error={cancel.error}
          onConfirm={() => cancel.mutate({ id: o.id })}
          onClose={() => setCancelling(false)}
        >
          <p>
            {o.restaurant.name} is told right away. You pay nothing, and the
            hold of {formatCents(t.holdCents)} on your card is released.
          </p>
        </Confirm>
      ) : null}
    </>
  );
}

export default function OrderPage(props: { params: Promise<{ id: string }> }) {
  const { id } = use(props.params);
  return (
    <Page>
      <Gate need="signed-in">
        <OrderView id={id} />
      </Gate>
    </Page>
  );
}
