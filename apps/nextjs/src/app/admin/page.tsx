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

import { AdminPage } from "~/components/admin-page";
import { useTabTitle } from "~/components/alerts";
import { formatTime, minutesSince, waited } from "~/components/format";
import { ConnectionLost, Waiting } from "~/components/load";
import { isLive, ManageOrder } from "~/components/manage-order";
import {
  Button,
  buttonClass,
  Card,
  Chip,
  Empty,
  Notice,
  TableBox,
  useNow,
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Row = RouterOutputs["admin"]["overview"]["orders"][number];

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
            `Picked up ${waited(d.pickedUpAt)} ago and not delivered`,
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
            href={`/admin/orders/${o.id}`}
            className="text-primary underline"
          >
            #{o.number}
          </Link>{" "}
          {title}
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
  if (!q.data) return <Waiting query={q} what="the orders" />;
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
      <ConnectionLost query={q} />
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
            Read and reply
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
                  #{o.number} has waited {waited(o.placedAt)}.{" "}
                  {o.restaurantPhone ? (
                    <>
                      Call {o.restaurantName} at{" "}
                      <a
                        href={`tel:${o.restaurantPhone}`}
                        className="font-semibold underline"
                      >
                        {o.restaurantPhone}
                      </a>
                      .
                    </>
                  ) : (
                    `Get in touch with ${o.restaurantName}.`
                  )}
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

      <div className="mt-8 mb-3 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-xl font-bold">Last 24 hours</h2>
        <Link href="/admin/orders" className="text-primary text-sm font-medium">
          Search all orders
        </Link>
      </div>
      {orders.length === 0 ? (
        <Empty title="No orders yet today">
          Orders appear here the moment a customer pays.
        </Empty>
      ) : (
        <TableBox label="Orders from the last 24 hours">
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
                  "Actions",
                ].map((h) => (
                  <th
                    key={h}
                    scope="col"
                    className="px-4 py-2.5 font-semibold whitespace-nowrap"
                  >
                    {h === "Actions" ? <span className="sr-only">{h}</span> : h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {orders.map((o) => {
                const live = isLive(o.status);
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
                        href={`/admin/orders/${o.id}`}
                        className="text-primary font-semibold underline"
                      >
                        #{o.number}
                      </Link>
                      <span className="text-muted-foreground ml-2 text-xs">
                        {formatTime(o.placedAt)}
                      </span>
                    </td>
                    <td className="min-w-36 px-4 py-3">{o.restaurantName}</td>
                    <td className="min-w-32 px-4 py-3">{o.customerName}</td>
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
                          ? `No answer for ${waited(o.placedAt)}`
                          : ORDER_STATUS_LABEL[o.status]}
                      </Chip>
                    </td>
                    <td className="px-4 py-3">
                      {!o.delivery ? (
                        <span className="text-muted-foreground">None yet</span>
                      ) : (
                        (o.delivery.courierName ??
                        (o.delivery.status === "open" ? (
                          <Chip tone={waiting >= 5 ? "amber" : "gray"}>
                            Unclaimed {waited(o.delivery.openSince)}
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
                          aria-label={`Manage order ${o.number}`}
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
        </TableBox>
      )}
      {managing ? (
        <ManageOrder order={managing} onClose={() => setManaging(null)} />
      ) : null}
    </>
  );
}

export default function AdminOverviewPage() {
  return (
    <AdminPage title="Live orders">
      <Overview />
    </AdminPage>
  );
}
