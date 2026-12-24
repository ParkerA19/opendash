"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { cn } from "@opendash/ui";
import {
  DELIVERY_STATUS_LABEL,
  errorText,
  formatCents,
  ORDER_STATUS_LABEL,
} from "@opendash/validators";

import { AdminTabs } from "~/components/admin-tabs";
import { Gate, Page } from "~/components/header";
import {
  Button,
  Chip,
  Empty,
  Field,
  Input,
  inputClass,
  minutesSince,
  Modal,
  Notice,
  timeOf,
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
  const error = assign.error ?? cancel.error;

  return (
    <Modal title={`Order #${order.number}`} onClose={onClose}>
      <div className="flex flex-col gap-6">
        <p className="text-muted-foreground text-sm">
          {order.restaurantName} to {order.customerName} ·{" "}
          {formatCents(order.totalCents)}
        </p>
        {error ? <Notice tone="red">{errorText(error)}</Notice> : null}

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

        <form
          className="flex flex-col gap-3 border-t pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            cancel.mutate({ orderId: order.id, reason });
          }}
        >
          <Field
            label="Cancel and refund"
            hint="The customer is refunded in full and sees this reason."
          >
            <Input
              required
              minLength={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason"
            />
          </Field>
          <Button type="submit" variant="danger" disabled={cancel.isPending}>
            Cancel order and refund {formatCents(order.totalCents)}
          </Button>
        </form>
      </div>
    </Modal>
  );
}

function Overview() {
  const trpc = useTRPC();
  const q = useQuery(
    trpc.admin.overview.queryOptions(undefined, { refetchInterval: 5000 }),
  );
  const [managing, setManaging] = useState<Row | null>(null);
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

  return (
    <>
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
                  <tr key={o.id} className={cn(o.unanswered && "bg-warn/50")}>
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
                            : o.status === "rejected" ||
                                o.status === "cancelled"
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
