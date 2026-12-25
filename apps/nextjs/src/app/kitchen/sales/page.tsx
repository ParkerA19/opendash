"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { cn } from "@opendash/ui";
import {
  formatCents,
  ORDER_STATUS_LABEL,
  PROBLEM_KIND_LABEL,
  ratingText,
  THUMB_LABEL,
} from "@opendash/validators";

import { formatDay } from "~/components/format";
import { Gate, Page } from "~/components/header";
import { Waiting } from "~/components/load";
import { ProblemChip, problemItems } from "~/components/order-problems";
import { Card, Empty, ToggleChip } from "~/components/ui";
import { useMyRestaurant } from "~/components/use-restaurant";
import { useTRPC } from "~/trpc/react";

const PERIODS = [
  ["today", "Today"],
  ["week", "7 days"],
  ["month", "30 days"],
] as const;

function Sales({ restaurantId }: { restaurantId: string }) {
  const trpc = useTRPC();
  const q = useQuery(trpc.kitchen.sales.queryOptions({ restaurantId }));
  const [period, setPeriod] = useState<(typeof PERIODS)[number][0]>("week");
  const s = q.data;
  if (!s) {
    return <Waiting query={q} what="your sales" />;
  }
  const t = s[period];
  const peak = Math.max(1, ...s.days.map((d) => d.cents));

  return (
    <>
      <h1 className="text-3xl font-bold">Sales</h1>
      <p className="text-muted-foreground mt-1 text-sm">
        You keep the full menu price. OpenDash takes no share.
      </p>

      <div
        role="group"
        aria-label="Show sales for"
        className="mt-6 flex flex-wrap gap-2"
      >
        {PERIODS.map(([key, label]) => (
          <ToggleChip
            key={key}
            on={period === key}
            onClick={() => setPeriod(key)}
          >
            {label}
          </ToggleChip>
        ))}
      </div>

      <dl className="mt-4 grid gap-4 sm:grid-cols-3">
        {[
          ["Food sales", formatCents(t.cents)],
          ["Orders", String(t.orders)],
          [
            "Average order",
            t.orders ? formatCents(Math.round(t.cents / t.orders)) : "None yet",
          ],
        ].map(([label, value]) => (
          <Card key={label}>
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="mt-1 text-2xl font-bold tabular-nums">{value}</dd>
          </Card>
        ))}
      </dl>

      {t.refundCents > 0 || t.cancelledCents > 0 ? (
        <Card className="mt-4">
          <h2 className="text-lg font-bold">What you keep</h2>
          <dl className="mt-3 flex flex-col gap-1.5 text-sm">
            {(
              [
                ["Food sales", t.cents],
                ["Refunds for missing or wrong food", -t.refundCents],
                ["Paid to drivers for orders you cancelled", -t.cancelledCents],
              ] as [string, number][]
            )
              .filter(([, cents]) => cents !== 0)
              .map(([label, cents]) => (
                <div key={label} className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="tabular-nums">{formatCents(cents)}</dd>
                </div>
              ))}
            <div className="mt-1 flex justify-between gap-3 border-t pt-2 font-bold">
              <dt>Yours</dt>
              <dd className="tabular-nums">{formatCents(t.keptCents)}</dd>
            </div>
          </dl>
        </Card>
      ) : null}

      <Card className="mt-6">
        <h2 className="text-lg font-bold">Last 14 days</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          {s.days.some((d) => d.cents > 0)
            ? `Food sales for each day. The best day was ${formatCents(peak)}.`
            : "No sales in the last 14 days yet."}
        </p>
        <div aria-hidden className="mt-4 flex h-40 items-end gap-1.5">
          {s.days.map((d) => (
            <div
              key={d.day.toISOString()}
              title={`${formatDay(d.day)}: ${formatCents(d.cents)}, ${d.orders} orders`}
              className={cn(
                "flex-1 rounded-t",
                d.cents > 0 ? "bg-primary" : "bg-border",
              )}
              style={{ height: `${Math.max(2, (d.cents / peak) * 100)}%` }}
            />
          ))}
        </div>
        <div
          aria-hidden
          className="text-muted-foreground mt-2 flex justify-between text-xs"
        >
          <span>{s.days[0] ? formatDay(s.days[0].day) : ""}</span>
          <span>Today</span>
        </div>
        <table className="sr-only">
          <caption>Sales for each of the last 14 days</caption>
          <tbody>
            {s.days.map((d) => (
              <tr key={d.day.toISOString()}>
                <th scope="row">{formatDay(d.day)}</th>
                <td>{formatCents(d.cents)}</td>
                <td>{d.orders} orders</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card className="mt-6">
        <h2 className="text-lg font-bold">What customers think of the food</h2>
        <p className="mt-1 font-semibold">{ratingText(s.rating)}</p>
        <p className="text-muted-foreground text-sm">
          From your last 100 delivered orders.
        </p>
        {s.ratingNotes.length > 0 ? (
          <ul className="mt-3 flex flex-col divide-y border-t">
            {s.ratingNotes.map((n) => (
              <li key={n.id} className="py-3 text-sm">
                <p>“{n.note}”</p>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  {n.thumb ? `${THUMB_LABEL[n.thumb]}, order` : "Order"} #
                  {n.orderNumber}, {formatDay(n.at)}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section>
          <h2 className="text-xl font-bold">Top dishes, 30 days</h2>
          <div className="mt-3">
            {s.topDishes.length === 0 ? (
              <Empty title="No sales yet">Your best sellers appear here.</Empty>
            ) : (
              <ul className="flex flex-col divide-y rounded-xl border">
                {s.topDishes.map((d) => (
                  <li key={d.name} className="flex gap-3 px-4 py-3 text-sm">
                    <span className="w-10 font-semibold tabular-nums">
                      {d.quantity} ×
                    </span>
                    <span className="flex-1">{d.name}</span>
                    <span className="tabular-nums">{formatCents(d.cents)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
        <section>
          <h2 className="text-xl font-bold">Past orders</h2>
          <div className="mt-3">
            {s.orders.length === 0 ? (
              <Empty title="No orders yet">
                Orders you accept appear here.
              </Empty>
            ) : (
              <ul className="flex flex-col divide-y rounded-xl border">
                {s.orders.map((o) => (
                  <li key={o.id} className="px-4 py-3 text-sm">
                    <div className="flex gap-3">
                      <span className="w-14 font-semibold">#{o.number}</span>
                      <span className="text-muted-foreground flex-1">
                        {o.placedAt
                          ? `${formatDay(o.placedAt)}, ${o.items} ${o.items === 1 ? "item" : "items"}`
                          : ""}
                        {o.status !== "delivered"
                          ? `, ${ORDER_STATUS_LABEL[o.status].toLowerCase()}`
                          : ""}
                      </span>
                      <span className="tabular-nums">
                        {formatCents(
                          (o.status === "cancelled" ? 0 : o.subtotalCents) -
                            o.refundCents -
                            o.cancelledCents,
                        )}
                      </span>
                    </div>
                    {o.cancelledCents > 0 ? (
                      <p className="text-muted-foreground mt-1 pl-17 text-xs">
                        You cancelled after a driver accepted, so they were paid{" "}
                        {formatCents(o.cancelledCents)}.
                      </p>
                    ) : null}
                    {o.status === "failed" ? (
                      <p className="text-muted-foreground mt-1 pl-17 text-xs">
                        It was picked up but never arrived. You are still paid
                        for the food.
                      </p>
                    ) : null}
                    {o.problems.map((p) => (
                      <div
                        key={p.id}
                        className="bg-muted mt-2 rounded-lg px-3 py-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p>
                            <span className="font-semibold">
                              Customer reported:{" "}
                              {PROBLEM_KIND_LABEL[p.kind].toLowerCase()}
                            </span>
                            {p.items.length > 0 ? `, ${problemItems(p)}` : ""}
                          </p>
                          <ProblemChip problem={p} />
                        </div>
                        {p.note ? <p className="mt-1">“{p.note}”</p> : null}
                        <p className="text-muted-foreground mt-1">
                          {p.status === "open"
                            ? "OpenDash is looking at it. You don’t need to do anything."
                            : o.refundCents > 0
                              ? `${formatCents(o.refundCents)} of refunds on this order came off your sales.`
                              : "This cost you nothing."}
                        </p>
                      </div>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </>
  );
}

function Mine() {
  const restaurant = useMyRestaurant();
  return restaurant ? <Sales restaurantId={restaurant.id} /> : null;
}

export default function KitchenSalesPage() {
  return (
    <Page>
      <Gate need="staff">
        <Mine />
      </Gate>
    </Page>
  );
}
