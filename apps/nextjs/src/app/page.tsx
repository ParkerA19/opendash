"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { cn } from "@opendash/ui";
import { formatCents } from "@opendash/validators";

import { Page } from "~/components/header";
import { Chip, Empty, Input } from "~/components/ui";
import { useTRPC } from "~/trpc/react";

function FilterChip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "h-9 rounded-full border px-4 text-sm font-semibold whitespace-nowrap",
        on
          ? "border-primary bg-accent text-accent-foreground"
          : "hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

export default function HomePage() {
  const trpc = useTRPC();
  const restaurants = useQuery(trpc.restaurant.list.queryOptions());
  const [search, setSearch] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [cuisine, setCuisine] = useState<string | null>(null);

  const all = restaurants.data ?? [];
  const cuisines = [...new Set(all.flatMap((r) => r.cuisine ?? []))].sort();
  const words = search.trim().toLowerCase();
  const shown = all.filter(
    (r) =>
      (!openOnly || r.isOpen) &&
      (!cuisine || r.cuisine === cuisine) &&
      (!words ||
        [r.name, r.cuisine ?? "", r.description ?? "", ...r.dishes].some((t) =>
          t.toLowerCase().includes(words),
        )),
  );

  return (
    <Page>
      <h1 className="text-3xl font-bold sm:text-4xl">
        Dinner, with nothing skimmed off the top
      </h1>
      <p className="text-muted-foreground mt-2 max-w-2xl">
        Restaurants keep the full menu price. Drivers keep everything you pay
        for delivery, plus the whole tip. The only fee is what the card company
        charges.
      </p>

      <div className="mt-8 flex flex-col gap-3">
        <Input
          type="search"
          aria-label="Search restaurants and dishes"
          placeholder="Search restaurants and dishes"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-11 max-w-xl"
        />
        <div className="flex gap-2 overflow-x-auto pb-1">
          <FilterChip on={openOnly} onClick={() => setOpenOnly((v) => !v)}>
            Open now
          </FilterChip>
          {cuisines.map((c) => (
            <FilterChip
              key={c}
              on={cuisine === c}
              onClick={() => setCuisine(cuisine === c ? null : c)}
            >
              {c}
            </FilterChip>
          ))}
        </div>
      </div>

      <div className="mt-6">
        {restaurants.isLoading ? (
          <p className="text-muted-foreground text-sm">Loading restaurants…</p>
        ) : restaurants.error ? (
          <Empty title="Restaurants could not be loaded">
            Check your connection and reload the page.
          </Empty>
        ) : all.length === 0 ? (
          <Empty title="No restaurants yet">
            The operator adds restaurants from the Setup page.
          </Empty>
        ) : shown.length === 0 ? (
          <Empty title="Nothing matches">
            Try a different search, or clear the filters.
          </Empty>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/r/${r.slug}`}
                  className={cn(
                    "block h-full rounded-xl border p-5 transition-colors",
                    r.isOpen && !r.tooFarFrom
                      ? "hover:border-primary"
                      : "bg-muted hover:border-foreground/30",
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="text-lg font-bold">{r.name}</h2>
                    {r.tooFarFrom ? (
                      <Chip tone="amber">Too far</Chip>
                    ) : r.isOpen ? (
                      <Chip tone="green">Open</Chip>
                    ) : r.unavailable ? (
                      <Chip tone="amber">Unavailable</Chip>
                    ) : (
                      <Chip>Closed</Chip>
                    )}
                  </div>
                  <p className="text-muted-foreground mt-1 text-sm">
                    {r.cuisine}
                  </p>
                  {r.description ? (
                    <p className="mt-2 text-sm">{r.description}</p>
                  ) : null}
                  <p className="text-muted-foreground mt-3 text-sm">
                    {r.tooFarFrom
                      ? `Doesn’t deliver to ${r.tooFarFrom}`
                      : r.isOpen
                        ? `About ${r.prepMinutes + 15} min · Delivery from ${formatCents(r.deliveryFromCents)}`
                        : r.unavailable
                          ? "Temporarily unavailable"
                          : "Not taking orders right now"}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Page>
  );
}
