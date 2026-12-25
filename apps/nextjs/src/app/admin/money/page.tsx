"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { formatCents } from "@opendash/validators";

import { AdminPage } from "~/components/admin-page";
import { Waiting } from "~/components/load";
import {
  Button,
  Card,
  Confirm,
  Empty,
  Notice,
  TableBox,
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Money = RouterOutputs["admin"]["money"];

function Owed({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: Money["restaurants"];
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const paid = useMutation(
    trpc.admin.markPaidOut.mutationOptions({
      // Also after an error, which can mean the amount has just changed.
      onSettled: () =>
        queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() }),
      onSuccess: () => setPaying(null),
    }),
  );
  const [paying, setPaying] = useState<Money["restaurants"][number] | null>(
    null,
  );
  // The amount may change while the dialog is open, so it follows the list.
  const row = paying ? (rows.find((r) => r.id === paying.id) ?? paying) : null;
  return (
    <section>
      <h2 className="text-xl font-bold">{title}</h2>
      <div className="mt-3">
        {rows.length === 0 ? (
          <Empty title={empty} />
        ) : (
          <TableBox label={`${title}: what they are owed`}>
            <table className="w-full text-sm">
              <thead className="text-muted-foreground text-left">
                <tr className="border-b">
                  <th scope="col" className="px-4 py-2 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Owed
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Paid out, last 30 days
                  </th>
                  <th scope="col" className="px-4 py-2">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <th
                      scope="row"
                      className="min-w-36 px-4 py-3 text-left font-semibold"
                    >
                      {r.name}
                    </th>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatCents(r.owedCents)}
                    </td>
                    <td className="text-muted-foreground px-4 py-3 text-right tabular-nums">
                      {formatCents(r.paidCents)}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {r.owedCents > 0 ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Mark ${r.name} as paid`}
                          onClick={() => {
                            paid.reset();
                            setPaying(r);
                          }}
                        >
                          Mark paid
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableBox>
        )}
      </div>
      <p role="status" className="mt-2 text-sm empty:hidden">
        {paid.isSuccess
          ? `Recorded. ${formatCents(paid.variables.owedCents)} is marked as paid.`
          : ""}
      </p>
      {row ? (
        <Confirm
          title={`Did you pay ${row.name} ${formatCents(row.owedCents)}?`}
          confirm={`Mark ${formatCents(row.owedCents)} as paid`}
          keep="Not yet"
          danger={false}
          pending={paid.isPending}
          error={paid.error}
          onConfirm={() =>
            paid.mutate({
              type: row.type,
              id: row.id,
              owedCents: row.owedCents,
            })
          }
          onClose={() => setPaying(null)}
        >
          <p>
            This only updates the record. It does not move any money, so pay{" "}
            {row.name} first.
          </p>
        </Confirm>
      ) : null}
    </section>
  );
}

function MoneyView() {
  const trpc = useTRPC();
  const q = useQuery(trpc.admin.money.queryOptions());
  const m = q.data;
  if (!m) {
    return <Waiting query={q} what="the money page" />;
  }
  const share = (cents: number) =>
    m.chargedCents > 0 ? `${Math.round((cents / m.chargedCents) * 100)}%` : "";
  const refunded = m.refunds.restaurantCents + m.refunds.operatorCents;
  const wentWrong = (
    [
      [
        `${m.failed.count} failed ${m.failed.count === 1 ? "delivery" : "deliveries"}`,
        "OpenDash paid the driver for the trip and the restaurant for the food. The customer paid nothing.",
        m.failed.cents,
      ],
      [
        "Refunds OpenDash paid for",
        "Taken from the operator’s share.",
        m.refunds.operatorCents,
      ],
      [
        "Refunds restaurants paid for",
        "For missing or wrong food. Taken from what they are owed.",
        m.refunds.restaurantCents,
      ],
      [
        "Orders restaurants cancelled late",
        "Paid to drivers who had accepted. Taken from what the restaurants are owed.",
        m.cancellationPayCents,
      ],
    ] as const
  ).filter(([, , cents]) => cents > 0);
  const split = [
    ["Restaurants", m.restaurantCents],
    ["Drivers, pay and tips", m.courierCents],
    ["Card company", m.processorCents],
    ["Operator", m.operatorCents],
  ] as const;

  return (
    <div className="flex flex-col gap-8">
      <section>
        <h2 className="text-xl font-bold">Last 30 days</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          {m.orders} delivered {m.orders === 1 ? "order" : "orders"}. Customers
          were charged {formatCents(m.chargedCents)}, and{" "}
          {formatCents(m.notChargedCents)} of quoted delivery prices was never
          charged because drivers earned less than the quote.
          {refunded > 0
            ? ` ${formatCents(refunded)} of refunds has already been taken off what customers were charged.`
            : ""}
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {split.map(([label, cents]) => (
            <Card key={label}>
              <p className="text-muted-foreground text-sm">{label}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums">
                {formatCents(cents)}
              </p>
              <p className="text-muted-foreground text-xs">{share(cents)}</p>
            </Card>
          ))}
        </div>
        {m.operatorCents < 0 ? (
          <div className="mt-4">
            <Notice tone="amber">
              The operator is {formatCents(-m.operatorCents)} out of pocket.
              That happens when OpenDash covers a refund or a failed delivery,
              or when a driver’s hourly minimum came to more than the delivery
              price the customer was quoted.
            </Notice>
          </div>
        ) : null}
        {wentWrong.length > 0 ? (
          <div className="mt-6">
            <h3 className="font-bold">When things went wrong</h3>
            <p className="text-muted-foreground mt-1 text-sm">
              Already counted in the amounts above.
            </p>
            <ul className="mt-3 flex flex-col divide-y rounded-xl border">
              {wentWrong.map(([label, hint, cents]) => (
                <li key={label} className="flex gap-4 px-4 py-3 text-sm">
                  <span className="flex-1">
                    <span className="font-semibold">{label}</span>
                    <span className="text-muted-foreground block text-xs">
                      {hint}
                    </span>
                  </span>
                  <span className="tabular-nums">{formatCents(cents)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
      <Notice tone="amber">
        Test payments are on, so no money has moved. “Mark paid” records a
        payout you made yourself. “Owed” counts every finished order that has
        not been marked paid, however old. An amount below zero comes off the
        next payout.
      </Notice>
      <Owed
        title="Restaurants"
        empty="Nothing owed to restaurants yet"
        rows={m.restaurants}
      />
      <Owed
        title="Drivers"
        empty="Nothing owed to drivers yet"
        rows={m.couriers}
      />
    </div>
  );
}

export default function AdminMoneyPage() {
  return (
    <AdminPage title="Money">
      <MoneyView />
    </AdminPage>
  );
}
