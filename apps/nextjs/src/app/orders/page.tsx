"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { formatCents, ORDER_STATUS_LABEL } from "@opendash/validators";

import { formatDay } from "~/components/format";
import { Gate, Page } from "~/components/header";
import { Waiting } from "~/components/load";
import { OrderAgain } from "~/components/order-again";
import { buttonClass, Chip, Empty } from "~/components/ui";
import { useTRPC } from "~/trpc/react";

/** Some states read differently to the person waiting for the food. */
const STATUS: Partial<Record<string, string>> = {
  placed: "Sent to restaurant",
  ready: "Food is ready",
};

function Orders() {
  const trpc = useTRPC();
  const orders = useQuery(trpc.order.mine.queryOptions());
  return (
    <>
      <h1 className="text-3xl font-bold">Your orders</h1>
      <div className="mt-6">
        {!orders.data ? (
          <Waiting query={orders} what="your orders" />
        ) : orders.data.length > 0 ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {orders.data.map((o) => (
              <li
                key={o.id}
                className="flex flex-wrap items-center justify-end"
              >
                <Link
                  href={`/orders/${o.id}`}
                  className="hover:bg-muted flex w-full items-center gap-3 px-4 py-4 sm:w-auto sm:flex-1 sm:gap-4 sm:px-5"
                >
                  <div className="flex flex-1 flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <div>
                      <p className="font-semibold">{o.restaurantName}</p>
                      <p className="text-muted-foreground text-sm">
                        Order #{o.number}
                        {o.placedAt ? `, ${formatDay(o.placedAt)}` : ""}
                      </p>
                    </div>
                    <Chip
                      tone={
                        o.status === "delivered"
                          ? "gray"
                          : ["rejected", "cancelled", "failed"].includes(
                                o.status,
                              )
                            ? "red"
                            : "green"
                      }
                    >
                      {STATUS[o.status] ?? ORDER_STATUS_LABEL[o.status]}
                    </Chip>
                  </div>
                  <span className="w-16 text-right tabular-nums">
                    {formatCents(o.totalCents)}
                  </span>
                </Link>
                {o.canOrderAgain ? (
                  <div className="px-4 pb-4 sm:py-4 sm:pr-5 sm:pl-0">
                    <OrderAgain
                      orderId={o.id}
                      orderNumber={o.number}
                      size="sm"
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="You haven’t ordered yet">
            <p>Your orders show up here, so you can follow or repeat them.</p>
            <Link href="/" className={buttonClass("primary", "md", "mt-4")}>
              Browse restaurants
            </Link>
          </Empty>
        )}
      </div>
    </>
  );
}

export default function OrdersPage() {
  return (
    <Page className="max-w-3xl">
      <Gate need="signed-in">
        <Orders />
      </Gate>
    </Page>
  );
}
