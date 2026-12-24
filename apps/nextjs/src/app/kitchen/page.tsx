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

import { Gate, Page } from "~/components/header";
import { SoundControl, useKitchenBoard } from "~/components/kitchen-alerts";
import {
  Button,
  buttonClass,
  Chip,
  Field,
  Input,
  minutesSince,
  Modal,
  Notice,
  Switch,
  timeOf,
} from "~/components/ui";
import { useMyRestaurant } from "~/components/use-restaurant";
import { useTRPC } from "~/trpc/react";

type BoardOrder = RouterOutputs["kitchen"]["board"]["orders"][number];

function Items({ order }: { order: BoardOrder }) {
  return (
    <ul className="mt-3 flex flex-col gap-1.5 text-sm">
      {order.items.map((i) => (
        <li key={i.id}>
          <span className="font-semibold">{i.quantity} ×</span> {i.name}
          {i.options.length > 0 ? (
            <span className="text-muted-foreground block pl-6 text-xs">
              {i.options.join(", ")}
            </span>
          ) : null}
        </li>
      ))}
      {order.note ? (
        <li className="bg-warn text-warn-foreground mt-1 rounded-md px-2 py-1 text-xs">
          Note: {order.note}
        </li>
      ) : null}
    </ul>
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
    <p className="text-muted-foreground mt-3 text-xs">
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
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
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
      <p className="text-xs">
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
            size="sm"
            disabled={busy}
            onClick={() => {
              onPick(m);
              setOpen(false);
            }}
          >
            +{m} min
          </Button>
        ))}
        <Button variant="quiet" size="sm" onClick={() => setOpen(false)}>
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
            <label
              key={key}
              className="has-checked:border-primary has-checked:bg-accent flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-sm"
            >
              <input
                type="radio"
                name="reason"
                className="accent-primary size-4"
                checked={reason === key}
                onChange={() => setReason(key)}
              />
              {label}
            </label>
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
            variant="danger"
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
  const [error, setError] = useState<string | null>(null);
  const options = {
    onSuccess: () => {
      setError(null);
      return refresh();
    },
    onError: (e: unknown) => {
      setError(errorText(e));
      // Someone else may have moved the order, so show how it stands now.
      void refresh();
    },
  };
  const accept = useMutation(trpc.kitchen.accept.mutationOptions(options));
  const reject = useMutation(trpc.kitchen.reject.mutationOptions(options));
  const ready = useMutation(trpc.kitchen.markReady.mutationOptions(options));
  const setOpen = useMutation(trpc.kitchen.setOpen.mutationOptions(options));
  const moreTime = useMutation(
    trpc.kitchen.needMoreTime.mutationOptions(options),
  );
  const [cantMake, setCantMake] = useState<BoardOrder | null>(null);

  const [minutes, setMinutes] = useState<Record<string, number>>({});
  const [rejecting, setRejecting] = useState<BoardOrder | null>(null);
  const [reason, setReason] = useState("");

  if (board.isLoading || !board.data) {
    return <p className="text-muted-foreground text-sm">Loading orders…</p>;
  }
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

  return (
    <>
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="flex-1 text-3xl font-bold">{restaurant.name}</h1>
        <SoundControl />
        <Link href="/kitchen/menu" className={buttonClass("ghost")}>
          Edit menu
        </Link>
        {restaurant.paused ? null : (
          <div className="flex items-center gap-3 rounded-lg border px-3 py-2">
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
      {error ? (
        <div className="mt-4">
          <Notice tone="red">{error}</Notice>
        </div>
      ) : null}

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        {columns.map((col) => (
          <section key={col.title} className="bg-muted rounded-xl p-3">
            <h2 className="flex items-center justify-between px-2 py-1 text-sm font-bold">
              {col.title}
              <span className="text-muted-foreground font-normal">
                {col.orders.length}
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
                    <h3 className="font-bold">
                      #{o.number} · {o.customerFirstName}
                    </h3>
                    {o.status === "placed" ? (
                      <Chip tone="amber">
                        {minutesSince(o.placedAt)} min ago
                      </Chip>
                    ) : o.status === "accepted" ? (
                      <Chip tone="green">Due {timeOf(o.estimatedReadyAt)}</Chip>
                    ) : o.status === "ready" ? (
                      <Chip tone="green">Ready</Chip>
                    ) : (
                      <Chip>Picked up</Chip>
                    )}
                  </div>
                  <Items order={o} />
                  <p className="text-muted-foreground mt-2 text-xs">
                    Food total {formatCents(o.subtotalCents)}
                  </p>

                  {o.status === "placed" ? (
                    <div className="mt-3 flex flex-col gap-2">
                      <div
                        className="flex items-center gap-1.5"
                        role="group"
                        aria-label="Ready in"
                      >
                        <span className="text-muted-foreground mr-1 text-xs">
                          Ready in
                        </span>
                        {[15, 25, 35].map((m) => {
                          const picked =
                            (minutes[o.id] ?? restaurant.prepMinutes) === m;
                          return (
                            <button
                              key={m}
                              type="button"
                              aria-pressed={picked}
                              onClick={() =>
                                setMinutes((s) => ({ ...s, [o.id]: m }))
                              }
                              className={
                                picked
                                  ? "border-primary bg-accent text-accent-foreground h-8 rounded-md border px-2.5 text-xs font-semibold"
                                  : "hover:bg-muted h-8 rounded-md border px-2.5 text-xs font-semibold"
                              }
                            >
                              {m} min
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex gap-2">
                        <Button
                          className="flex-1"
                          disabled={accept.isPending}
                          onClick={() =>
                            accept.mutate({
                              orderId: o.id,
                              readyInMinutes:
                                minutes[o.id] ?? restaurant.prepMinutes,
                            })
                          }
                        >
                          Accept
                        </Button>
                        <Button
                          variant="danger"
                          onClick={() => {
                            setReason("");
                            setRejecting(o);
                          }}
                        >
                          Reject
                        </Button>
                      </div>
                    </div>
                  ) : null}
                  {o.status === "accepted" ? (
                    <>
                      <CourierLine
                        order={o}
                        cookAfterMatch={restaurant.cookAfterMatch}
                      />
                      <Button
                        className="mt-3 w-full"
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
                          size="sm"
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
                      className="mt-2 -ml-3"
                      variant="quiet"
                      size="sm"
                      onClick={() => setCantMake(o)}
                    >
                      Can’t make this order
                    </Button>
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
              reject.mutate(
                { orderId: rejecting.id, reason },
                { onSuccess: () => setRejecting(null) },
              );
            }}
          >
            <p className="text-muted-foreground text-sm">
              The customer is refunded in full and sees your reason.
            </p>
            <Field label="Reason">
              <Input
                required
                minLength={2}
                autoFocus
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Out of an ingredient, closing early…"
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRejecting(null)}>
                Keep order
              </Button>
              <Button
                type="submit"
                variant="danger"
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
