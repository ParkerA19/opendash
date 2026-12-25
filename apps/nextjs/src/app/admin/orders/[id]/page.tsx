"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { formatCents, THUMB_LABEL } from "@opendash/validators";

import { AdminPage } from "~/components/admin-page";
import { formatDateTime } from "~/components/format";
import { ConnectionLost, Waiting } from "~/components/load";
import { isLive, ManageOrder } from "~/components/manage-order";
import { ProblemReports } from "~/components/order-problems";
import { OrderStatusChip } from "~/components/order-status";
import { Button, Card, Empty } from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Order = RouterOutputs["admin"]["order"];
type Event = Order["events"][number];

const ORDER_STEP: Record<string, string> = {
  placed: "Order placed",
  accepted: "The restaurant accepted it",
  ready: "The food was ready",
  picked_up: "Picked up",
  delivered: "Delivered",
  failed: "Could not be delivered",
  rejected: "The restaurant turned it down",
  cancelled: "Cancelled",
};
const DELIVERY_STEP: Record<string, string> = {
  open: "Looking for a driver",
  claimed: "A driver took it",
  picked_up: "The driver picked it up",
  delivered: "The driver finished the delivery",
  failed: "The delivery ended early",
};

function stepText(e: Event) {
  // Not a step forward, only something to know, such as a delay.
  if (e.fromStatus === e.toStatus) return e.note ?? "Updated";
  if (e.subject === "order") return ORDER_STEP[e.toStatus] ?? e.toStatus;
  if (e.toStatus === "open" && e.fromStatus) {
    return "Back to looking for a driver";
  }
  return DELIVERY_STEP[e.toStatus] ?? e.toStatus;
}

/** Pickup and delivery are written down twice, for the order and the driver. */
function timeline(events: Event[]) {
  return events.filter(
    (e) =>
      e.subject === "order" ||
      !!e.note ||
      !events.some((x) => x.subject === "order" && x.toStatus === e.toStatus),
  );
}

function Lines({ rows }: { rows: [string, number][] }) {
  return rows.map(([label, cents]) => (
    <div key={label} className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{formatCents(cents)}</dd>
    </div>
  ));
}

function Person({
  role,
  name,
  phone,
  children,
}: {
  role: string;
  name: string;
  phone?: string | null;
  children?: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-muted-foreground">{role}</dt>
      <dd className="font-semibold">{name}</dd>
      {children}
      {phone ? (
        <dd>
          <a href={`tel:${phone}`} className="underline">
            {phone}
          </a>
        </dd>
      ) : null}
    </div>
  );
}

function OrderStory({ id }: { id: string }) {
  const trpc = useTRPC();
  const router = useRouter();
  const q = useQuery(
    trpc.admin.order.queryOptions(
      { id },
      {
        refetchInterval: (query) =>
          isLive(query.state.data?.row.status ?? "") ? 5000 : false,
        retry: false,
      },
    ),
  );
  const [managing, setManaging] = useState(false);
  const o = q.data;
  if (!o) {
    return !["NOT_FOUND", "BAD_REQUEST"].includes(q.error?.data?.code ?? "") ? (
      <Waiting query={q} what="the order" />
    ) : (
      <Empty title="We couldn’t find that order">
        <Link
          href="/admin/orders"
          className="text-primary font-medium underline"
        >
          See all orders
        </Link>
      </Empty>
    );
  }
  const { row, money: m } = o;
  const live = isLive(row.status);
  const over = ["failed", "rejected", "cancelled"].includes(row.status);

  return (
    <>
      {live ? <ConnectionLost query={q} /> : null}
      <button
        type="button"
        className="text-muted-foreground min-h-11 text-sm"
        // Back to the list as it was, filters included.
        onClick={() =>
          window.history.length > 1
            ? router.back()
            : router.push("/admin/orders")
        }
      >
        ← Back
      </button>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-bold">Order #{row.number}</h1>
            <OrderStatusChip status={row.status} />
          </div>
          {row.placedAt ? (
            <p className="text-muted-foreground mt-1 text-sm">
              Placed {formatDateTime(row.placedAt)}
            </p>
          ) : null}
        </div>
        {live ? (
          <Button onClick={() => setManaging(true)}>Manage</Button>
        ) : null}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="flex flex-col gap-6">
          <Card>
            <h2 className="text-lg font-bold">What happened</h2>
            {o.events.length === 0 ? (
              <p className="text-muted-foreground mt-1 text-sm">
                No steps were recorded for this order.
              </p>
            ) : null}
            <ol className="mt-3 flex flex-col divide-y">
              {timeline(o.events).map((e) => (
                <li key={e.id} className="py-2.5 text-sm">
                  <div className="flex justify-between gap-3">
                    <span className="font-semibold">{stepText(e)}</span>
                    <span className="text-muted-foreground whitespace-nowrap">
                      {formatDateTime(e.createdAt)}
                    </span>
                  </div>
                  <p className="text-muted-foreground">
                    {[
                      e.by ? `By ${e.by}` : null,
                      e.note && e.fromStatus !== e.toStatus ? e.note : null,
                    ]
                      .filter(Boolean)
                      .join(". ")}
                  </p>
                </li>
              ))}
            </ol>
          </Card>

          <ProblemReports problems={o.problems} />
          {o.problems.length === 0 ? (
            <Card>
              <h2 className="text-lg font-bold">Problems</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                The customer has not reported anything.
              </p>
            </Card>
          ) : o.problems.some((p) => p.status === "open") ? (
            <Link
              href="/admin/problems"
              className="text-primary text-sm font-semibold underline"
            >
              Answer this report on the Problems page
            </Link>
          ) : null}

          {o.rating ? (
            <Card>
              <h2 className="text-lg font-bold">What the customer thought</h2>
              <dl className="mt-3 flex flex-col gap-2 text-sm">
                {(
                  [
                    ["Food", o.rating.food, o.rating.foodNote],
                    ["Delivery", o.rating.delivery, o.rating.deliveryNote],
                  ] as const
                ).map(([label, thumb, note]) => (
                  <div key={label}>
                    <dt className="text-muted-foreground inline">{label}: </dt>
                    <dd className="inline font-semibold">
                      {thumb ? THUMB_LABEL[thumb] : "Not rated"}
                    </dd>
                    {note ? <dd>“{note}”</dd> : null}
                  </div>
                ))}
              </dl>
            </Card>
          ) : null}
        </div>

        <aside className="flex flex-col gap-6">
          <Card>
            <h2 className="text-lg font-bold">People</h2>
            <dl className="mt-3 flex flex-col gap-3 text-sm">
              <Person
                role="Customer"
                name={row.customerName}
                phone={row.customerPhone}
              >
                <dd>{o.customerEmail}</dd>
                <dd>{o.address}</dd>
              </Person>
              <Person
                role="Restaurant"
                name={row.restaurantName}
                phone={row.restaurantPhone}
              />
              <Person
                role="Driver"
                name={row.delivery?.courierName ?? "None"}
                phone={row.delivery?.courierPhone}
              />
              <div>
                <dt className="text-muted-foreground">
                  Messages between customer and driver
                </dt>
                <dd className="font-semibold">{o.messages}</dd>
              </div>
            </dl>
          </Card>

          <Card>
            <h2 className="text-lg font-bold">Items</h2>
            <ul className="mt-3 flex flex-col gap-2 text-sm">
              {o.items.map((i) => (
                <li key={i.id} className="flex justify-between gap-3">
                  <span>
                    {i.quantity} × {i.name}
                    <span className="text-muted-foreground block text-xs">
                      {[...i.options, i.note].filter(Boolean).join(", ")}
                    </span>
                  </span>
                  <span className="tabular-nums">{formatCents(i.cents)}</span>
                </li>
              ))}
            </ul>
            {o.note ? (
              <p className="text-muted-foreground mt-3 text-sm">
                Note for the kitchen: {o.note}
              </p>
            ) : null}
          </Card>

          <Card>
            <h2 className="text-lg font-bold">Money</h2>
            <dl className="mt-3 flex flex-col gap-1 text-sm">
              <Lines
                rows={[
                  ["Food", m.subtotalCents],
                  [
                    "Delivery",
                    m.settled
                      ? m.deliveryFeeCents - m.deliveryRefundCents
                      : m.deliveryFeeCents,
                  ],
                  ["Tip", m.tipCents],
                  ...(m.serviceFeeCents
                    ? [["OpenDash fee", m.serviceFeeCents] as [string, number]]
                    : []),
                  ...(m.taxCents
                    ? [["Tax", m.taxCents] as [string, number]]
                    : []),
                  ["Card fee", m.processingFeeCents],
                ]}
              />
              <div className="mt-1 flex justify-between border-t pt-2 font-bold">
                <dt>
                  {m.settled
                    ? "Charged"
                    : over
                      ? "Total, not charged"
                      : "Total, charged on delivery"}
                </dt>
                <dd className="tabular-nums">{formatCents(m.totalCents)}</dd>
              </div>
              {m.settled && m.refundedCents > 0 ? (
                <Lines rows={[["Refunded", -m.refundedCents]]} />
              ) : null}
            </dl>
            {m.settled || over ? (
              <>
                <h3 className="mt-4 text-sm font-bold">Who got what</h3>
                <dl className="mt-1 flex flex-col gap-1 text-sm">
                  <Lines
                    rows={[
                      ["Restaurant", m.restaurantCents],
                      ["Driver, pay and tip", m.driverCents],
                      ["Card company", m.cardCents],
                      ["OpenDash", m.operatorCents],
                    ]}
                  />
                </dl>
              </>
            ) : null}
          </Card>
        </aside>
      </div>
      {managing ? (
        <ManageOrder order={row} onClose={() => setManaging(false)} />
      ) : null}
    </>
  );
}

export default function AdminOrderPage(props: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(props.params);
  return (
    <AdminPage>
      <OrderStory id={id} />
    </AdminPage>
  );
}
