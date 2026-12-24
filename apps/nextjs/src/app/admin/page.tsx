"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { cn } from "@opendash/ui";
import {
  countdown,
  DELIVERY_STATUS_LABEL,
  errorText,
  formatCents,
  ORDER_STATUS_LABEL,
} from "@opendash/validators";

import { AdminTabs } from "~/components/admin-tabs";
import { useTabTitle } from "~/components/alerts";
import { Gate, Page } from "~/components/header";
import { TripMap } from "~/components/trip-map";
import {
  Button,
  buttonClass,
  Card,
  Chip,
  Empty,
  Field,
  Input,
  inputClass,
  minutesSince,
  Modal,
  Notice,
  timeOf,
  useNow,
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Row = RouterOutputs["admin"]["overview"]["orders"][number];
const LIVE = ["placed", "accepted", "ready", "picked_up"];

function Manage({ order, onClose }: { order: Row; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const setup = useQuery(trpc.admin.setup.queryOptions());
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() });
    onClose();
  };
  const assign = useMutation(
    trpc.admin.assignCourier.mutationOptions({ onSuccess: done }),
  );
  const cancel = useMutation(
    trpc.admin.cancelOrder.mutationOptions({ onSuccess: done }),
  );
  const [courier, setCourier] = useState("");
  const [reason, setReason] = useState("");
  const free = setup.data?.couriers.filter((c) => !c.activeOrderNumber) ?? [];
  const canAssign =
    order.delivery &&
    (order.delivery.status === "open" || order.delivery.status === "claimed");
  const delivered = useMutation(
    trpc.admin.markDelivered.mutationOptions({ onSuccess: done }),
  );
  const fail = useMutation(
    trpc.admin.failDelivery.mutationOptions({ onSuccess: done }),
  );
  const pickedUp = order.status === "picked_up";
  const driver = order.delivery?.courierName ?? "The driver";
  const error = assign.error ?? cancel.error ?? delivered.error ?? fail.error;
  const stops = [
    { ...order.pickup, letter: "R" },
    { ...order.dropoff, letter: "H" },
  ].flatMap(({ lat, lng, letter }) =>
    lat != null && lng != null ? [{ lat, lng, letter }] : [],
  );

  return (
    <Modal title={`Order #${order.number}`} onClose={onClose}>
      <div className="flex flex-col gap-6">
        <p className="text-muted-foreground text-sm">
          {order.restaurantName} to {order.customerName} ·{" "}
          {formatCents(order.totalCents)}
        </p>
        {error ? <Notice tone="red">{errorText(error)}</Notice> : null}
        {stops.length === 2 ? (
          <TripMap
            stops={stops}
            label={`Map with ${order.restaurantName}, marked R, and ${order.customerName}’s address, marked H.`}
            approximate={order.pickup.approximate || order.dropoff.approximate}
          />
        ) : null}

        {canAssign && order.delivery ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (order.delivery) {
                assign.mutate({
                  deliveryId: order.delivery.id,
                  courierUserId: courier,
                });
              }
            }}
          >
            <Field
              label={
                order.delivery.courierName
                  ? "Give to another driver"
                  : "Assign a driver"
              }
              hint="Only drivers who are not on a delivery are listed."
            >
              <select
                required
                className={inputClass}
                value={courier}
                onChange={(e) => setCourier(e.target.value)}
              >
                <option value="">Choose a driver</option>
                {free.map((c) => (
                  <option key={c.userId} value={c.userId}>
                    {c.name} ({c.online ? "online" : "offline"})
                  </option>
                ))}
              </select>
            </Field>
            <Button type="submit" disabled={assign.isPending || !courier}>
              Assign
            </Button>
          </form>
        ) : null}

        {pickedUp ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm">
              {driver} has the food
              {order.delivery?.courierPhone
                ? `. Their number is ${order.delivery.courierPhone}`
                : ""}
              . If it arrived but they couldn’t mark it, do it for them. The
              customer is then charged and {driver} is paid as usual.
            </p>
            <Button
              disabled={delivered.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    `Mark order #${order.number} as delivered? The customer’s card is charged.`,
                  )
                )
                  delivered.mutate({ orderId: order.id });
              }}
            >
              Mark delivered
            </Button>
          </div>
        ) : null}

        <form
          className="flex flex-col gap-3 border-t pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (pickedUp) fail.mutate({ orderId: order.id, reason });
            else cancel.mutate({ orderId: order.id, reason });
          }}
        >
          <Field
            label={pickedUp ? "The food won’t arrive" : "Cancel and refund"}
            hint={
              pickedUp
                ? "The customer is refunded in full and sees this reason. OpenDash still pays the driver for the trip and the restaurant for the food."
                : "The customer is refunded in full and sees this reason."
            }
          >
            <Input
              required
              minLength={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason"
            />
          </Field>
          <Button
            type="submit"
            variant="danger"
            disabled={cancel.isPending || fail.isPending}
          >
            {pickedUp ? "Mark as not delivered" : "Cancel order"} and refund{" "}
            {formatCents(order.totalCents)}
          </Button>
        </form>
      </div>
    </Modal>
  );
}

/** One order that went wrong after pickup, and what to do about it. */
function Trouble({ order: o, onManage }: { order: Row; onManage: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const clear = useMutation(
    trpc.admin.clearTrouble.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() }),
    }),
  );
  const now = useNow();
  const d = o.delivery;
  if (!d) return null;
  const driver = d.courierName ?? "The driver";
  const waiting = d.doorWaitUntil && now < d.doorWaitUntil.getTime();
  const [title, text] =
    o.trouble === "failed"
      ? [
          d.failReason === "food_issue"
            ? "Something happened to the food"
            : `${driver} couldn’t finish the delivery`,
          `${o.customerName} was told and refunded in full. ${driver} is still paid ${formatCents(d.payCents)}. Call ${driver} to find out what happened.`,
        ]
      : o.trouble === "door_wait"
        ? [
            `${o.customerName} isn’t answering the door`,
            waiting && d.doorWaitUntil
              ? `${driver} is waiting. In ${countdown(d.doorWaitUntil, now)} they may leave the food at the door. A call to the customer may help.`
              : `The wait is over, so ${driver} may leave the food at the door.`,
          ]
        : [
            `Picked up ${minutesSince(d.pickedUpAt)} min ago and not delivered`,
            `Call ${driver} to check that everything is fine.`,
          ];
  const people = [
    [driver, d.courierPhone],
    [o.customerName, o.customerPhone],
  ] as const;
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 py-4">
      <div className="min-w-64 flex-1">
        <p className="font-semibold">
          <Link
            href={`/orders/${o.id}`}
            className="underline-offset-2 hover:underline"
          >
            #{o.number}
          </Link>{" "}
          · {title}
        </p>
        <p className="mt-0.5 text-sm">{text}</p>
        <p className="text-muted-foreground mt-1 flex flex-wrap gap-x-4 text-sm">
          {people.map(([name, phone]) =>
            phone ? (
              <a key={name} href={`tel:${phone}`} className="underline">
                Call {name}, {phone}
              </a>
            ) : null,
          )}
        </p>
        {clear.error ? (
          <p role="alert" className="text-destructive mt-1 text-sm">
            {errorText(clear.error)}
          </p>
        ) : null}
      </div>
      {o.trouble === "failed" ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={clear.isPending}
          onClick={() => clear.mutate({ orderId: o.id })}
        >
          Done, hide this
        </Button>
      ) : (
        <Button variant="ghost" size="sm" onClick={onManage}>
          Manage
        </Button>
      )}
    </li>
  );
}

function Overview() {
  const trpc = useTRPC();
  const q = useQuery(
    trpc.admin.overview.queryOptions(undefined, {
      refetchInterval: 5000,
      // Keeps the count in the tab title right while the tab is hidden. The
      // next round is the retry, because a retry waits for the tab to be seen.
      refetchIntervalInBackground: true,
      retry: false,
    }),
  );
  const [managing, setManaging] = useState<Row | null>(null);
  const attention =
    q.data?.orders.filter((o) => o.unanswered || !!o.trouble).length ?? 0;
  useTabTitle(
    attention > 0
      ? `(${attention}) ${attention === 1 ? "Order needs" : "Orders need"} attention`
      : null,
  );
  if (q.isLoading || !q.data) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }
  const { counts, orders } = q.data;
  const stats = [
    { label: "Orders in progress", value: counts.inProgress },
    { label: "Drivers online", value: counts.couriersOnline },
    { label: "Restaurant hasn’t answered", value: counts.unanswered },
    { label: "Waiting for a driver", value: counts.unclaimed },
  ];
  const unanswered = orders.filter((o) => o.unanswered);
  const trouble = orders.filter((o) => o.trouble);

  return (
    <>
      {trouble.length > 0 ? (
        <Card className="border-destructive/40 mb-4 pb-1">
          <h2 className="text-destructive text-lg font-bold">
            {trouble.length === 1
              ? "1 delivery needs you"
              : `${trouble.length} deliveries need you`}
          </h2>
          <ul className="divide-y">
            {trouble.map((o) => (
              <Trouble key={o.id} order={o} onManage={() => setManaging(o)} />
            ))}
          </ul>
        </Card>
      ) : null}
      {counts.openProblems > 0 ? (
        <Card className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-semibold">
            {counts.openProblems === 1
              ? "1 customer reported a problem and is waiting for a reply"
              : `${counts.openProblems} problem reports are waiting for a reply`}
          </p>
          <Link href="/admin/problems" className={buttonClass("ghost", "sm")}>
            Answer
          </Link>
        </Card>
      ) : null}
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl border p-5">
            <dt className="text-muted-foreground text-sm">{s.label}</dt>
            <dd className="font-display mt-1 text-3xl font-bold tabular-nums">
              {s.value}
            </dd>
          </div>
        ))}
      </dl>

      {unanswered.length > 0 ? (
        <div className="mt-4">
          <Notice tone="amber">
            <p className="font-semibold">
              {unanswered.length === 1
                ? "A restaurant hasn’t answered an order"
                : `${unanswered.length} orders haven’t been answered`}
            </p>
            <ul className="mt-1 flex flex-col gap-0.5">
              {unanswered.map((o) => (
                <li key={o.id}>
                  #{o.number} has waited {minutesSince(o.placedAt)} min.{" "}
                  {o.restaurantPhone
                    ? `Call ${o.restaurantName} on ${o.restaurantPhone}.`
                    : `Get in touch with ${o.restaurantName}.`}
                </li>
              ))}
            </ul>
            <p className="mt-1">
              If they never answer, the order is cancelled and refunded on its
              own.
            </p>
          </Notice>
        </div>
      ) : null}

      <h2 className="mt-8 mb-3 text-xl font-bold">Last 24 hours</h2>
      {orders.length === 0 ? (
        <Empty title="No orders yet today">
          Orders appear here the moment a customer pays.
        </Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted text-muted-foreground text-xs">
              <tr>
                {[
                  "Order",
                  "Restaurant",
                  "Customer",
                  "Status",
                  "Driver",
                  "Total",
                  "",
                ].map((h) => (
                  <th key={h} className="px-4 py-2.5 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {orders.map((o) => {
                const live = LIVE.includes(o.status);
                const waiting =
                  o.delivery?.status === "open"
                    ? minutesSince(o.delivery.openSince)
                    : 0;
                return (
                  <tr
                    key={o.id}
                    className={cn((o.unanswered || o.trouble) && "bg-warn/50")}
                  >
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Link
                        href={`/orders/${o.id}`}
                        className="font-semibold underline-offset-2 hover:underline"
                      >
                        #{o.number}
                      </Link>
                      <span className="text-muted-foreground ml-2 text-xs">
                        {timeOf(o.placedAt)}
                      </span>
                    </td>
                    <td className="px-4 py-3">{o.restaurantName}</td>
                    <td className="px-4 py-3">{o.customerName}</td>
                    <td className="px-4 py-3">
                      <Chip
                        tone={
                          o.unanswered
                            ? "amber"
                            : ["rejected", "cancelled", "failed"].includes(
                                  o.status,
                                )
                              ? "red"
                              : live
                                ? "green"
                                : "gray"
                        }
                      >
                        {o.unanswered
                          ? `No answer for ${minutesSince(o.placedAt)} min`
                          : ORDER_STATUS_LABEL[o.status]}
                      </Chip>
                    </td>
                    <td className="px-4 py-3">
                      {!o.delivery ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        (o.delivery.courierName ??
                        (o.delivery.status === "open" ? (
                          <Chip tone={waiting >= 5 ? "amber" : "gray"}>
                            Unclaimed {waiting} min
                          </Chip>
                        ) : (
                          DELIVERY_STATUS_LABEL[o.delivery.status]
                        )))
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {formatCents(o.totalCents)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {live ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setManaging(o)}
                        >
                          Manage
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {managing ? (
        <Manage order={managing} onClose={() => setManaging(null)} />
      ) : null}
    </>
  );
}

export default function AdminPage() {
  return (
    <Page>
      <Gate need="admin">
        <h1 className="mb-4 text-3xl font-bold">Operator</h1>
        <AdminTabs />
        <Overview />
      </Gate>
    </Page>
  );
}
