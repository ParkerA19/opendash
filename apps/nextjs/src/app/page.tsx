"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { cn } from "@opendash/ui";
import { formatCents } from "@opendash/validators";

import { Page } from "~/components/header";
import { Chip, Empty } from "~/components/ui";
import { useTRPC } from "~/trpc/react";

export default function HomePage() {
  const trpc = useTRPC();
  const restaurants = useQuery(trpc.restaurant.list.queryOptions());
  const coopName = restaurants.data?.[0]?.coopName;

  return (
    <Page>
      <h1 className="text-3xl font-bold sm:text-4xl">
        Dinner, delivered by people who own the business
      </h1>
      <p className="text-muted-foreground mt-2 max-w-2xl">
        {coopName ? `${coopName} is a courier-owned co-op. ` : ""}
        Every order shows exactly where your money goes.
      </p>

      <h2 className="mt-10 mb-4 text-xl font-bold">Restaurants</h2>
      {restaurants.isLoading ? (
        <p className="text-muted-foreground text-sm">Loading restaurants…</p>
      ) : restaurants.error ? (
        <Empty title="Restaurants could not be loaded">
          Check your connection and reload the page.
        </Empty>
      ) : restaurants.data?.length === 0 ? (
        <Empty title="No restaurants yet">
          A co-op admin adds restaurants from the Co-op page.
        </Empty>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {restaurants.data?.map((r) => (
            <li key={r.id}>
              <Link
                href={`/r/${r.slug}`}
                className={cn(
                  "block h-full rounded-xl border p-5 transition-colors",
                  r.isOpen
                    ? "hover:border-primary"
                    : "bg-muted hover:border-foreground/30",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-lg font-bold">{r.name}</h3>
                  {r.isOpen ? (
                    <Chip tone="green">Open</Chip>
                  ) : (
                    <Chip>Closed</Chip>
                  )}
                </div>
                <p className="text-muted-foreground mt-1 text-sm">
                  {r.cuisine}
                </p>
                <p className="mt-4 text-sm">
                  {r.isOpen
                    ? `About ${r.prepMinutes + 15} min · ${formatCents(r.deliveryFeeCents)} delivery`
                    : "Not taking orders right now"}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
