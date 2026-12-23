"use client";

import { use } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { cn } from "@opendash/ui";
import { formatCents, VEHICLE_LABEL } from "@opendash/validators";

import { Gate, Page } from "~/components/header";
import { Card, Empty, Notice, timeOf } from "~/components/ui";
import { useTRPC } from "~/trpc/react";

const STEPS = [
  { status: "placed", label: "Order sent" },
  { status: "accepted", label: "Restaurant is preparing it" },
  { status: "ready", label: "Ready for pickup" },
  { status: "picked_up", label: "On its way" },
  { status: "delivered", label: "Delivered" },
] as const;

function OrderView({ id }: { id: string }) {
  const trpc = useTRPC();
  const q = useQuery(
    trpc.order.byId.queryOptions(
      { id },
      {
        // Keep the page live until the order is finished.
        refetchInterval: (query) =>
          ["delivered", "rejected", "cancelled"].includes(
            query.state.data?.status ?? "",
          )
            ? false
            : 4000,
        retry: false,
      },
    ),
  );
  const o = q.data;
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

  const stopped = o.status === "rejected" || o.status === "cancelled";
  const reached = STEPS.findIndex((s) => s.status === o.status);
  const stopNote = [...o.events]
    .reverse()
    .find((e) => e.subject === "order" && e.toStatus === o.status)?.note;
  const when = (status: string) =>
    timeOf(
      o.events.find((e) => e.subject === "order" && e.toStatus === status)
        ?.createdAt,
    );

  const headline = stopped
    ? o.status === "rejected"
      ? `${o.restaurant.name} couldn’t take this order`
      : "This order was cancelled"
    : o.status === "delivered"
      ? "Delivered. Enjoy!"
      : o.status === "picked_up"
        ? `${o.delivery?.courierFirstName ?? "Your courier"} is on the way`
        : o.status === "placed"
          ? `Waiting for ${o.restaurant.name} to accept`
          : `${o.restaurant.name} is preparing your order`;

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
      <div className="flex flex-col gap-6">
        <div>
          <p className="text-muted-foreground text-sm">
            Order #{o.number} · {o.restaurant.name}
          </p>
          <h1 className="mt-1 text-3xl font-bold">{headline}</h1>
          {!stopped && o.estimatedReadyAt && reached < 2 ? (
            <p className="text-muted-foreground mt-1">
              Ready for pickup around {timeOf(o.estimatedReadyAt)}.
            </p>
          ) : null}
        </div>

        {stopped ? (
          <Notice tone="red">
            {stopNote ? `Reason: ${stopNote}. ` : ""}
            {o.refunded
              ? `Your payment of ${formatCents(o.totals.totalCents)} was refunded.`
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
                            ? ` · ${o.delivery.courierFirstName} will deliver it${o.delivery.vehicle ? ` by ${VEHICLE_LABEL[o.delivery.vehicle].toLowerCase()}` : ""}`
                            : " · Finding a courier"
                          : ""}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </Card>
        )}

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
          <dl className="mt-4 flex flex-col gap-1 border-t pt-3 text-sm">
            {(
              [
                ["Food", o.totals.subtotalCents],
                ["Delivery", o.totals.deliveryFeeCents],
                ["Service fee", o.totals.serviceFeeCents],
                ["Tip", o.totals.tipCents],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex justify-between">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="tabular-nums">{formatCents(value)}</dd>
              </div>
            ))}
            <div className="flex justify-between pt-1 text-base font-bold">
              <dt>Total</dt>
              <dd className="tabular-nums">
                {formatCents(o.totals.totalCents)}
              </dd>
            </div>
          </dl>
        </Card>

        {o.ledger ? (
          <Card className="bg-accent border-transparent">
            <h2 className="text-lg font-bold">Where your money goes</h2>
            <dl className="mt-3 flex flex-col gap-2 text-sm">
              {(
                [
                  [o.restaurant.name, o.ledger.restaurantCents],
                  ["Your courier (fee and tip)", o.ledger.courierCents],
                  [o.coopName, o.ledger.coopCents],
                  ["Card processing", o.ledger.processorCents],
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
