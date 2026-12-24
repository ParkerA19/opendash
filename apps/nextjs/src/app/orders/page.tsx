"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { formatCents, ORDER_STATUS_LABEL } from "@opendash/validators";

import { Gate, Page } from "~/components/header";
import { OrderAgain } from "~/components/order-again";
import { Chip, Empty } from "~/components/ui";
import { useTRPC } from "~/trpc/react";

function Orders() {
  const trpc = useTRPC();
  const orders = useQuery(trpc.order.mine.queryOptions());
  return (
    <>
      <h1 className="text-3xl font-bold">Your orders</h1>
      <div className="mt-6">
        {orders.isLoading ? (
          <p className="text-muted-foreground text-sm">Loading…</p>
        ) : orders.data?.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {orders.data.map((o) => (
              <li
                key={o.id}
                className="flex flex-wrap items-center justify-end"
              >
                <Link
                  href={`/orders/${o.id}`}
                  className="hover:bg-muted flex w-full items-center gap-4 px-5 py-4 sm:w-auto sm:flex-1"
                >
                  <div className="flex-1">
                    <p className="font-semibold">{o.restaurantName}</p>
                    <p className="text-muted-foreground text-sm">
                      Order #{o.number}
                      {o.placedAt
                        ? ` · ${o.placedAt.toLocaleDateString([], { month: "short", day: "numeric" })}`
                        : ""}
                    </p>
                  </div>
                  <Chip
                    tone={
                      o.status === "delivered"
                        ? "gray"
                        : ["rejected", "cancelled", "failed"].includes(o.status)
                          ? "red"
                          : "green"
                    }
                  >
                    {o.status === "placed"
                      ? "Sent to restaurant"
                      : ORDER_STATUS_LABEL[o.status]}
                  </Chip>
                  <span className="w-16 text-right tabular-nums">
                    {formatCents(o.totalCents)}
                  </span>
                </Link>
                {o.canOrderAgain ? (
                  <div className="px-5 pb-4 sm:py-4 sm:pl-0">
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
            <Link href="/" className="text-primary font-medium">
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
