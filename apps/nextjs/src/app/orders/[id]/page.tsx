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
  straightLineMiles,
  VEHICLE_LABEL,
} from "@opendash/validators";

import { useNewIds, useTabTitle } from "~/components/alerts";
import { Gate, Page } from "~/components/header";
import { OrderAgain } from "~/components/order-again";
import { ProblemReports, ReportProblem } from "~/components/order-problems";
import { RateOrder } from "~/components/rate-order";
import { TripMap } from "~/components/trip-map";
import {
  Button,
  buttonClass,
  Card,
  Empty,
  Input,
  Notice,
  timeOf,
  useNow,
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

const STEPS = [
  { status: "placed", label: "Order sent" },
  { status: "accepted", label: "Restaurant is preparing it" },
  { status: "ready", label: "Ready for pickup" },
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
          Updated {timeOf(d.driver.seenAt)}.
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
              : `Please answer or message by ${timeOf(wait.until)}. After that ${driver} may leave your food at the door.`}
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

/** Messages with the driver, open while they have the order. */
function Chat({ orderId, driver }: { orderId: string; driver: string }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const thread = useQuery(
    trpc.chat.thread.queryOptions({ orderId }, { refetchInterval: 3000 }),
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
  const list = useRef<HTMLOListElement>(null);
  const count = thread.data?.messages.length ?? 0;
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [count]);
  const open = thread.data?.open ?? false;

  return (
    <Card id="messages">
      <h2 className="text-lg font-bold">Messages with {driver}</h2>
      <ol
        ref={list}
        className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto"
      >
        {count === 0 ? (
          <li className="text-muted-foreground text-sm">
            No messages yet. Say where to leave the food, or ask where they are.
          </li>
        ) : (
          thread.data?.messages.map((m) => (
            <li
              key={m.id}
              className={cn(
                "max-w-[80%] rounded-2xl px-3.5 py-2 text-sm",
                m.mine
                  ? "bg-primary text-primary-foreground self-end"
                  : "bg-muted self-start",
              )}
            >
              {m.body}
              <span
                className={cn(
                  "block text-[11px]",
                  m.mine
                    ? "text-primary-foreground/75"
                    : "text-muted-foreground",
                )}
              >
                {timeOf(m.createdAt)}
              </span>
            </li>
          ))
        )}
      </ol>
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
          Messages close when the delivery ends.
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

function orderHeadline(o: RouterOutputs["order"]["byId"]) {
  const driver = o.delivery?.courierFirstName ?? "Your driver";
  switch (o.status) {
    case "rejected":
      return `${o.restaurant.name} couldn’t take this order`;
    case "failed":
      return "We couldn’t deliver this order";
    case "cancelled":
      return "This order was cancelled";
    case "delivered":
      return o.delivery?.leftAtDoor
        ? "Your food is at the door"
        : "Delivered. Enjoy!";
    case "picked_up":
      return `${driver} is ${o.delivery?.doorWait ? "at your door" : "on the way"}`;
    case "placed":
      return `Waiting for ${o.restaurant.name} to accept`;
    default:
      return `${o.restaurant.name} is preparing your order`;
  }
}

function OrderView({ id }: { id: string }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: trpc.order.pathKey() });
  const cancel = useMutation(
    trpc.order.cancel.mutationOptions({ onSuccess: refresh }),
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
  const o = q.data;
  const headline = o ? orderHeadline(o) : null;
  useTabTitle(headline);
  const [said, setSaid] = useState("");
  useNewIds(headline ? [headline] : undefined, ([latest]) =>
    setSaid(latest ?? ""),
  );
  if (q.isLoading) {
    return <p className="text-muted-foreground text-sm">Loading your order…</p>;
  }
  if (!o) {
    return (
      <Empty title="We couldn’t find that order">
        <Link href="/orders" className="text-primary font-medium">
          See your orders
        </Link>
      </Empty>
    );
  }

  const failed = o.status === "failed";
  const stopped = failed || o.status === "rejected" || o.status === "cancelled";
  const t = o.totals;
  const driver = o.delivery?.courierFirstName ?? "your driver";
  const hadChat = o.chat.open || o.chat.unread > 0;
  const askCancel = () => {
    if (window.confirm("Cancel this order? Nothing is charged to your card."))
      cancel.mutate({ id: o.id });
  };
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
    <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
      <div className="flex flex-col gap-6">
        <div>
          <p className="text-muted-foreground text-sm">
            Order #{o.number} · {o.restaurant.name}
          </p>
          <h1 className="mt-1 text-3xl font-bold">{headline}</h1>
          <p aria-live="polite" className="sr-only">
            {said}
          </p>
          {!stopped && o.estimatedReadyAt && reached < 2 ? (
            <p className="text-muted-foreground mt-1">
              Ready for pickup around {timeOf(o.estimatedReadyAt)}.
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
            Your food should be ready around {timeOf(o.estimatedReadyAt)}, and
            then it comes to you.
          </Notice>
        ) : null}
        {o.delivery?.leftAtDoor ? (
          <Notice tone="amber">
            {o.delivery.courierFirstName ?? "Your driver"} couldn’t reach you,
            so your food was left at the door at{" "}
            {timeOf(o.delivery.deliveredAt)}.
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
              <Button
                variant="ghost"
                disabled={cancel.isPending}
                onClick={() => cancel.mutate({ id: o.id })}
              >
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
              You can keep waiting or cancel for a full refund.
              {o.autoCancelAt
                ? ` If they don’t answer by ${timeOf(o.autoCancelAt)}, we’ll cancel it for you and you won’t be charged.`
                : ""}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                disabled={keepWaiting.isPending}
                onClick={() => keepWaiting.mutate({ id: o.id })}
              >
                Keep waiting
              </Button>
              <Button
                variant="ghost"
                disabled={cancel.isPending}
                onClick={() => cancel.mutate({ id: o.id })}
              >
                Cancel for a full refund
              </Button>
            </div>
          </Card>
        ) : null}
        {(cancel.error ?? keepWaiting.error) ? (
          <Notice tone="red">
            {errorText(cancel.error ?? keepWaiting.error)}
          </Notice>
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
              the hold of {formatCents(t.holdCents)} on your card was released.
              There is nothing you need to do.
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
                const current = i === reached && o.status !== "delivered";
                return (
                  <li key={step.status} className="flex gap-4">
                    <div className="flex flex-col items-center">
                      <span
                        className={cn(
                          "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold",
                          done
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border text-transparent",
                          current && "ring-accent ring-4",
                        )}
                      >
                        ✓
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
                        {step.label}
                      </p>
                      <p className="text-muted-foreground text-sm">
                        {done ? when(step.status) : ""}
                        {step.status === "accepted" && o.delivery
                          ? o.delivery.courierFirstName
                            ? ` · ${o.delivery.courierFirstName}${o.delivery.vehicle ? `, by ${VEHICLE_LABEL[o.delivery.vehicle].toLowerCase()},` : ""} ${reached >= 3 ? "delivers it" : o.delivery.arrivedAt ? "is at the restaurant" : "will deliver it"}`
                            : " · Finding a driver"
                          : ""}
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
        {o.canReportProblem ? (
          <Card className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">
                {o.problems.length > 0
                  ? "Is something else wrong?"
                  : "Was something wrong?"}
              </h2>
              <p className="text-muted-foreground mt-1 text-sm">
                Tell us within 48 hours of delivery and we’ll look at it.
              </p>
            </div>
            <Button variant="ghost" onClick={() => setReporting(true)}>
              Report a problem
            </Button>
          </Card>
        ) : null}
        {reporting ? (
          <ReportProblem order={o} onClose={() => setReporting(false)} />
        ) : null}

        {hadChat ? <Chat orderId={o.id} driver={driver} /> : null}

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

        {o.canCancel && !o.noDriverNotice && !o.noAnswerNotice ? (
          <div>
            <Button
              variant="danger"
              disabled={cancel.isPending}
              onClick={askCancel}
            >
              Cancel order
            </Button>
          </div>
        ) : null}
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
