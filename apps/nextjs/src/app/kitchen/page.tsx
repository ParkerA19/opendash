"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import type { KitchenCancelReason } from "@opendash/validators";
import {
  errorText,
  formatCents,
  KITCHEN_CANCEL_REASONS,
  MORE_MINUTES,
} from "@opendash/validators";

import { formatTime, waited } from "~/components/format";
import { Gate, Page } from "~/components/header";
import { SoundControl, useKitchenBoard } from "~/components/kitchen-alerts";
import { ConnectionLost, Waiting } from "~/components/load";
import {
  Button,
  Chip,
  ChoiceRow,
  Field,
  Input,
  Modal,
  Notice,
  Switch,
  ToggleChip,
} from "~/components/ui";
import { useMyRestaurant } from "~/components/use-restaurant";
import { useTRPC } from "~/trpc/react";

type BoardOrder = RouterOutputs["kitchen"]["board"]["orders"][number];

/** The ticket itself, big enough to read from across the counter. */
function Items({ order }: { order: BoardOrder }) {
  return (
    <>
      {order.note ? (
        <div className="bg-warn text-warn-foreground mt-3 rounded-lg px-3 py-2">
          <p className="text-sm font-bold">Customer note</p>
          <p className="text-base font-semibold wrap-anywhere">{order.note}</p>
        </div>
      ) : null}
      <ul className="mt-3 flex flex-col divide-y border-y">
        {order.items.map((i) => (
          <li key={i.id} className="flex gap-3 py-2.5">
            <span className="min-w-8 text-xl leading-7 font-bold tabular-nums">
              {i.quantity} ×
            </span>
            <div className="min-w-0">
              <p className="text-xl leading-7 font-bold">{i.name}</p>
              {i.options.length > 0 ? (
                <ul className="text-base">
                  {i.options.map((o, n) => (
                    <li key={n}>{o}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function CourierLine({
  order,
  cookAfterMatch,
}: {
  order: BoardOrder;
  cookAfterMatch: boolean;
}) {
  const d = order.delivery;
  if (!d) return null;
  return (
    <p className="mt-3 text-sm font-medium">
      {d.courierFirstName
        ? `Driver: ${d.courierFirstName}${d.status === "picked_up" ? " has it" : d.arrivedAt ? " is here" : " is on the way"}`
        : order.status !== "accepted"
          ? "Finding a driver"
          : cookAfterMatch
            ? "Hold off cooking until a driver accepts"
            : "Start cooking. A driver is sent to arrive as it’s ready."}
    </p>
  );
}

/** Asks for more minutes on an order that is running late. */
function MoreTime({
  order,
  busy,
  onPick,
}: {
  order: BoardOrder;
  busy: boolean;
  onPick: (minutes: (typeof MORE_MINUTES)[number]) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button
        variant="ghost"
        aria-label={`Need more time for order ${order.number}`}
        onClick={() => setOpen(true)}
      >
        Need more time
      </Button>
    );
  }
  return (
    <div
      role="group"
      aria-label={`More time for order ${order.number}`}
      className="flex w-full flex-col gap-2 rounded-lg border p-3"
    >
      <p className="text-sm">
        How much longer? The customer
        {order.delivery?.courierFirstName
          ? ` and ${order.delivery.courierFirstName} are`
          : " is"}{" "}
        told right away.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {MORE_MINUTES.map((m) => (
          <Button
            key={m}
            variant="ghost"
            disabled={busy}
            onClick={() => {
              onPick(m);
              setOpen(false);
            }}
          >
            +{m} min
          </Button>
        ))}
        <Button variant="quiet" onClick={() => setOpen(false)}>
          Never mind
        </Button>
      </div>
    </div>
  );
}

/** Cancels an accepted order, after saying what that costs and why. */
function CantMake({
  order,
  cancellationPayCents,
  onClose,
  onDone,
}: {
  order: BoardOrder;
  cancellationPayCents: number;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const trpc = useTRPC();
  const [reason, setReason] = useState<KitchenCancelReason | null>(null);
  const cancel = useMutation(
    trpc.kitchen.cancelAccepted.mutationOptions({
      onSuccess: onClose,
      onSettled: onDone,
    }),
  );
  const driver = order.delivery?.courierFirstName;
  return (
    <Modal title={`Can’t make order #${order.number}?`} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason) cancel.mutate({ orderId: order.id, reason });
        }}
      >
        <p className="text-sm">
          The order is cancelled. {order.customerFirstName} is refunded in full
          and told why.
          {driver && cancellationPayCents > 0
            ? ` ${driver} already accepted the delivery, so they are paid ${formatCents(cancellationPayCents)}, which comes off your next payout.`
            : ""}
        </p>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">What happened?</legend>
          {(
            Object.entries(KITCHEN_CANCEL_REASONS) as [
              KitchenCancelReason,
              { label: string },
            ][]
          ).map(([key, { label }]) => (
            <ChoiceRow
              key={key}
              type="radio"
              name="reason"
              checked={reason === key}
              onChange={() => setReason(key)}
            >
              {label}
            </ChoiceRow>
          ))}
        </fieldset>
        {cancel.error ? (
          <Notice tone="red">{errorText(cancel.error)}</Notice>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Keep order
          </Button>
          <Button
            type="submit"
            variant="destroy"
            disabled={!reason || cancel.isPending}
          >
            Cancel and refund
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Board({ restaurantId }: { restaurantId: string }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const board = useKitchenBoard(restaurantId);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: trpc.kitchen.board.queryKey() });
  /** What went wrong, and on which ticket it is shown. */
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [said, setSaid] = useState("");
  const options = (done: string) => ({
    onSuccess: (_: unknown, { orderId }: { orderId: string }) => {
      setError(null);
      const number = board.data?.orders.find((o) => o.id === orderId)?.number;
      setSaid(`Order ${number ?? ""} ${done}.`);
      return refresh();
    },
    onError: (e: unknown, { orderId }: { orderId: string }) => {
      setError({ id: orderId, text: errorText(e) });
      // Someone else may have moved the order, so show how it stands now.
      void refresh();
    },
  });
  const accept = useMutation(
    trpc.kitchen.accept.mutationOptions(options("accepted")),
  );
  const ready = useMutation(
    trpc.kitchen.markReady.mutationOptions(options("marked ready")),
  );
  const moreTime = useMutation(
    trpc.kitchen.needMoreTime.mutationOptions(options("has more time")),
  );
  // This one fails inside its own dialog.
  const reject = useMutation(
    trpc.kitchen.reject.mutationOptions({
      onSuccess: () => setRejecting(null),
      onSettled: refresh,
    }),
  );
  const setOpen = useMutation(
    trpc.kitchen.setOpen.mutationOptions({ onSettled: refresh }),
  );
  const [cantMake, setCantMake] = useState<BoardOrder | null>(null);

  const [minutes, setMinutes] = useState<Record<string, number>>({});
  const [rejecting, setRejecting] = useState<BoardOrder | null>(null);
  const [reason, setReason] = useState("");

  if (!board.data) return <Waiting query={board} what="your orders" />;
  const { restaurant, orders } = board.data;
  const columns = [
    { title: "New", orders: orders.filter((o) => o.status === "placed") },
    {
      title: "Preparing",
      orders: orders.filter((o) => o.status === "accepted"),
    },
    {
      title: "Ready and picked up",
      orders: orders.filter(
        (o) => o.status === "ready" || o.status === "picked_up",
      ),
    },
  ];

  // Always with the restaurant's own usual time, which starts out picked.
  const minutesFor = (o: BoardOrder) => minutes[o.id] ?? restaurant.prepMinutes;
  const choices = [...new Set([15, 25, 35, restaurant.prepMinutes])].sort(
    (a, b) => a - b,
  );

  return (
    <>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
      <ConnectionLost query={board} />
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-3xl font-bold">{restaurant.name}</h1>
        <SoundControl />
        {restaurant.paused ? null : (
          <div className="border-input-border flex h-11 items-center gap-3 rounded-lg border px-3">
            <span className="text-sm font-medium">
              {!restaurant.isOpen
                ? "Paused"
                : restaurant.outsideHours
                  ? "Closed for now"
                  : "Taking orders"}
            </span>
            <Switch
              label="Taking orders"
              checked={restaurant.isOpen}
              disabled={setOpen.isPending}
              onChange={(isOpen) => setOpen.mutate({ restaurantId, isOpen })}
            />
          </div>
        )}
      </div>
      {restaurant.paused ? null : !restaurant.isOpen ? (
        <div className="mt-4">
          <Notice tone="amber">
            New orders are paused. Customers see you as closed until you switch
            this back on.
          </Notice>
        </div>
      ) : restaurant.outsideHours ? (
        <div className="mt-4">
          <Notice tone="amber">
            You are outside your opening hours, so customers see you as closed.
            {restaurant.opensNext
              ? ` You start taking orders again ${restaurant.opensNext}.`
              : ""}{" "}
            <Link
              href="/kitchen/restaurant"
              className="font-semibold underline"
            >
              Change your hours
            </Link>
          </Notice>
        </div>
      ) : null}
      {setOpen.error ? (
        <div className="mt-4">
          <Notice tone="red">{errorText(setOpen.error)}</Notice>
        </div>
      ) : null}

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        {columns.map((col) => (
          <section key={col.title} className="bg-muted rounded-xl p-3">
            <h2 className="flex items-center justify-between px-2 py-1 text-lg font-bold">
              {col.title}
              <span className="text-muted-foreground tabular-nums">
                {col.orders.length}
                <span className="sr-only">
                  {col.orders.length === 1 ? " order" : " orders"}
                </span>
              </span>
            </h2>
            <div className="mt-2 flex flex-col gap-3">
              {col.orders.length === 0 ? (
                <p className="text-muted-foreground px-2 py-6 text-center text-sm">
                  {col.title === "New"
                    ? "New orders appear here on their own."
                    : "Nothing here right now."}
                </p>
              ) : null}
              {col.orders.map((o) => (
                <article
                  key={o.id}
                  className="bg-background rounded-lg border p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-bold">
                      #{o.number} {o.customerFirstName}
                    </h3>
                    {o.status === "placed" ? (
                      <Chip tone="amber" className="text-sm">
                        {waited(o.placedAt)} ago
                      </Chip>
                    ) : o.status === "accepted" ? (
                      <Chip tone="green" className="text-sm">
                        Due {formatTime(o.estimatedReadyAt)}
                      </Chip>
                    ) : o.status === "ready" ? (
                      <Chip tone="green">Ready</Chip>
                    ) : (
                      <Chip>Picked up</Chip>
                    )}
                  </div>
                  <Items order={o} />
                  <p className="text-muted-foreground mt-2 text-sm">
                    Food total {formatCents(o.subtotalCents)}
                  </p>

                  {o.status === "placed" ? (
                    <div className="mt-3 flex flex-col gap-2">
                      <div role="group" aria-label="Ready in">
                        <p aria-hidden className="text-sm font-medium">
                          Ready in
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {choices.map((m) => (
                            <ToggleChip
                              key={m}
                              on={minutesFor(o) === m}
                              className="px-3"
                              onClick={() =>
                                setMinutes((s) => ({ ...s, [o.id]: m }))
                              }
                            >
                              {m} min
                            </ToggleChip>
                          ))}
                        </div>
                      </div>
                      <Button
                        size="lg"
                        className="mt-1 w-full"
                        disabled={accept.isPending}
                        onClick={() =>
                          accept.mutate({
                            orderId: o.id,
                            readyInMinutes: minutesFor(o),
                          })
                        }
                      >
                        Accept, ready in {minutesFor(o)} min
                      </Button>
                      <Button
                        variant="danger"
                        aria-label={`Reject order ${o.number}`}
                        onClick={() => {
                          setReason("");
                          reject.reset();
                          setRejecting(o);
                        }}
                      >
                        Reject
                      </Button>
                    </div>
                  ) : null}
                  {o.status === "accepted" ? (
                    <>
                      <CourierLine
                        order={o}
                        cookAfterMatch={restaurant.cookAfterMatch}
                      />
                      <Button
                        size="lg"
                        className="mt-3 w-full"
                        aria-label={`Mark order ${o.number} ready`}
                        disabled={ready.isPending}
                        onClick={() => ready.mutate({ orderId: o.id })}
                      >
                        Mark ready
                      </Button>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <MoreTime
                          order={o}
                          busy={moreTime.isPending}
                          onPick={(m) =>
                            moreTime.mutate({ orderId: o.id, minutes: m })
                          }
                        />
                        <Button
                          variant="danger"
                          aria-label={`Can’t make order ${o.number}`}
                          onClick={() => setCantMake(o)}
                        >
                          Can’t make this order
                        </Button>
                      </div>
                    </>
                  ) : null}
                  {o.status === "ready" || o.status === "picked_up" ? (
                    <CourierLine
                      order={o}
                      cookAfterMatch={restaurant.cookAfterMatch}
                    />
                  ) : null}
                  {o.status === "ready" ? (
                    <Button
                      className="mt-3"
                      variant="danger"
                      aria-label={`Can’t make order ${o.number}`}
                      onClick={() => setCantMake(o)}
                    >
                      Can’t make this order
                    </Button>
                  ) : null}
                  {error?.id === o.id ? (
                    <div className="mt-3">
                      <Notice tone="red">{error.text}</Notice>
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>

      {cantMake ? (
        <CantMake
          order={cantMake}
          cancellationPayCents={restaurant.cancellationPayCents}
          onClose={() => setCantMake(null)}
          onDone={refresh}
        />
      ) : null}
      {rejecting ? (
        <Modal
          title={`Reject order #${rejecting.number}?`}
          onClose={() => setRejecting(null)}
        >
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              reject.mutate({ orderId: rejecting.id, reason });
            }}
          >
            <p className="text-muted-foreground text-sm">
              The customer is refunded in full and sees your reason.
            </p>
            <Field label="Reason">
              <Input
                required
                minLength={2}
                data-autofocus
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Out of an ingredient, closing early…"
              />
            </Field>
            {reject.error ? (
              <Notice tone="red">{errorText(reject.error)}</Notice>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRejecting(null)}>
                Keep order
              </Button>
              <Button
                type="submit"
                variant="destroy"
                disabled={reject.isPending}
              >
                Reject and refund
              </Button>
            </div>
          </form>
        </Modal>
      ) : null}
    </>
  );
}

function Kitchen() {
  const restaurant = useMyRestaurant();
  return restaurant ? <Board restaurantId={restaurant.id} /> : null;
}

export default function KitchenPage() {
  return (
    <Page>
      <Gate need="staff">
        <Kitchen />
      </Gate>
    </Page>
  );
}
