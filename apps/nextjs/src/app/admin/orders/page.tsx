"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import {
  errorText,
  formatCents,
  ORDER_STATUS_LABEL,
} from "@opendash/validators";

import { AdminTabs } from "~/components/admin-tabs";
import { Gate, Page } from "~/components/header";
import { OrderStatusChip } from "~/components/order-status";
import {
  Button,
  dateTimeOf,
  Empty,
  Field,
  Input,
  inputClass,
  Notice,
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Status = keyof typeof ORDER_STATUS_LABEL;
// A checkout that was never paid is not an order.
const STATUSES = (Object.keys(ORDER_STATUS_LABEL) as Status[]).filter(
  (s) => s !== "pending_payment",
);

/** Every order, searched and filtered. The filters live in the address, so
 * going back from an order keeps them. */
function AllOrders() {
  const trpc = useTRPC();
  const router = useRouter();
  const params = useSearchParams();
  const get = (key: string) => params.get(key) ?? "";
  const [search, setSearch] = useState(get("q"));
  const page = Math.max(1, Math.floor(Number(get("page"))) || 1);
  const q = useQuery(
    trpc.admin.orders.queryOptions(
      {
        search: get("q"),
        restaurantId: get("restaurant") || undefined,
        driverId: get("driver") || undefined,
        status: STATUSES.find((s) => s === get("status")),
        from: get("from") || undefined,
        to: get("to") || undefined,
        page,
      },
      { placeholderData: keepPreviousData },
    ),
  );
  const go = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    // Anything but turning the page starts again at the first one.
    next.delete("page");
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    router.replace(`/admin/orders?${next}`, { scroll: false });
  };
  const filtered = ["q", "restaurant", "driver", "status", "from", "to"].some(
    (key) => get(key),
  );
  const pick = (
    key: string,
    label: string,
    any: string,
    options: { id: string; name: string }[],
  ) => (
    <Field label={label}>
      <select
        className={inputClass}
        value={get(key)}
        onChange={(e) => go({ [key]: e.target.value })}
      >
        <option value="">{any}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </Field>
  );
  const data = q.data;

  return (
    <>
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          go({ q: search.trim() });
        }}
      >
        <Field
          label="Find an order"
          className="w-full max-w-md flex-1 basis-64"
        >
          <Input
            type="search"
            placeholder="Order number, customer name or email"
            maxLength={100}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        <Button type="submit">Search</Button>
        {filtered ? (
          <Button
            variant="quiet"
            onClick={() => {
              setSearch("");
              router.replace("/admin/orders", { scroll: false });
            }}
          >
            Clear all
          </Button>
        ) : null}
      </form>
      <div className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {pick(
          "restaurant",
          "Restaurant",
          "Any restaurant",
          data?.restaurants ?? [],
        )}
        {pick("driver", "Driver", "Any driver", data?.drivers ?? [])}
        {pick(
          "status",
          "Status",
          "Any status",
          STATUSES.map((s) => ({ id: s, name: ORDER_STATUS_LABEL[s] })),
        )}
        <Field label="From">
          <Input
            type="date"
            max={get("to") || undefined}
            value={get("from")}
            onChange={(e) => go({ from: e.target.value })}
          />
        </Field>
        <Field label="Until">
          <Input
            type="date"
            min={get("from") || undefined}
            value={get("to")}
            onChange={(e) => go({ to: e.target.value })}
          />
        </Field>
      </div>

      <div className="mt-6">
        {q.error ? (
          <Notice tone="red">{errorText(q.error)}</Notice>
        ) : !data ? (
          <p className="text-muted-foreground text-sm">Loading orders…</p>
        ) : (
          <>
            <p className="text-muted-foreground mb-3 text-sm" role="status">
              {data.total === 1 ? "1 order" : `${data.total} orders`}
              {data.pages > 1 ? `, page ${page} of ${data.pages}` : ""}
            </p>
            {data.orders.length === 0 ? (
              <Empty title={filtered ? "No orders match" : "No orders yet"}>
                {filtered
                  ? "Try fewer filters, or check the number or the spelling."
                  : "Orders appear here the moment a customer pays."}
              </Empty>
            ) : (
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted text-muted-foreground text-xs">
                    <tr>
                      {[
                        "Order",
                        "Placed",
                        "Customer",
                        "Restaurant",
                        "Driver",
                        "Status",
                        "Total",
                      ].map((h) => (
                        <th
                          key={h}
                          scope="col"
                          className="px-4 py-2.5 font-semibold"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.orders.map((o) => (
                      <tr key={o.id}>
                        <td className="px-4 py-3">
                          <Link
                            href={`/admin/orders/${o.id}`}
                            className="text-primary font-semibold underline"
                          >
                            #{o.number}
                          </Link>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {dateTimeOf(o.placedAt)}
                        </td>
                        <td className="px-4 py-3">{o.customerName}</td>
                        <td className="px-4 py-3">{o.restaurantName}</td>
                        <td className="px-4 py-3">
                          {o.driverName ?? (
                            <span className="text-muted-foreground">None</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <OrderStatusChip status={o.status} />
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {formatCents(o.totalCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.pages > 1 ? (
              <nav
                aria-label="Pages of orders"
                className="mt-4 flex items-center justify-between"
              >
                <Button
                  variant="ghost"
                  disabled={page <= 1}
                  onClick={() => go({ page: String(page - 1) })}
                >
                  Newer orders
                </Button>
                <Button
                  variant="ghost"
                  disabled={page >= data.pages}
                  onClick={() => go({ page: String(page + 1) })}
                >
                  Older orders
                </Button>
              </nav>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}

export default function AdminOrdersPage() {
  return (
    <Page>
      <Gate need="admin">
        <h1 className="mb-4 text-3xl font-bold">Operator</h1>
        <AdminTabs />
        <Suspense>
          <AllOrders />
        </Suspense>
      </Gate>
    </Page>
  );
}
