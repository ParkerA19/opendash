"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { cn } from "@opendash/ui";
import { formatCents } from "@opendash/validators";

import { FoodGlyph, foodTint } from "~/components/food-art";
import { usualMinutes } from "~/components/format";
import { Page } from "~/components/header";
import { Waiting } from "~/components/load";
import { Button, Empty, Input, ToggleChip } from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Restaurant = RouterOutputs["restaurant"]["list"][number];

function RestaurantCard({ restaurant: r }: { restaurant: Restaurant }) {
  const off = !r.isOpen || !!r.tooFarFrom;
  return (
    <li
      className={cn(
        "relative flex h-full flex-col overflow-hidden rounded-xl border transition-colors",
        off ? "hover:border-input-border" : "hover:border-primary",
      )}
    >
      <div
        className={cn(
          "relative h-24 overflow-hidden",
          foodTint(r.cuisine, off),
        )}
      >
        <FoodGlyph
          of={r.cuisine}
          name={r.name}
          className="absolute -right-3 -bottom-7 size-32"
        />
        {off ? (
          <span className="bg-foreground text-background absolute top-3 left-4 rounded-full px-3 py-1 text-xs font-semibold">
            {r.tooFarFrom
              ? "Too far"
              : r.unavailable
                ? "Unavailable"
                : "Closed"}
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h2 className="text-xl font-bold">
          {/* The whole card is the link. */}
          <Link
            href={`/r/${r.slug}`}
            className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2"
          >
            {r.name}
          </Link>
        </h2>
        <p className="text-muted-foreground text-sm">{r.cuisine}</p>
        {r.description ? <p className="mt-2 text-sm">{r.description}</p> : null}
        <p className="mt-auto pt-3 text-sm font-semibold">
          {r.tooFarFrom
            ? `Doesn’t deliver to ${r.tooFarFrom}`
            : r.isOpen
              ? `About ${usualMinutes(r.prepMinutes)} min, delivery from ${formatCents(r.deliveryFromCents)}`
              : r.unavailable
                ? "Temporarily unavailable"
                : "Not taking orders right now"}
        </p>
      </div>
    </li>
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
          className="max-w-xl sm:h-11"
        />
        <div
          role="group"
          aria-label="Filter restaurants"
          className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 sm:mx-0 sm:flex-wrap sm:px-1"
        >
          <ToggleChip on={openOnly} onClick={() => setOpenOnly((v) => !v)}>
            Open now
          </ToggleChip>
          {cuisines.map((c) => (
            <ToggleChip
              key={c}
              on={cuisine === c}
              onClick={() => setCuisine(cuisine === c ? null : c)}
            >
              {c}
            </ToggleChip>
          ))}
        </div>
      </div>

      <p role="status" className="sr-only">
        {restaurants.data
          ? `${shown.length} ${shown.length === 1 ? "restaurant" : "restaurants"}`
          : ""}
      </p>
      <div className="mt-6">
        {!restaurants.data ? (
          <Waiting query={restaurants} what="restaurants" />
        ) : all.length === 0 ? (
          <Empty title="No restaurants yet">
            Restaurants are still joining OpenDash. Check back soon.
          </Empty>
        ) : shown.length === 0 ? (
          <Empty title="No restaurant matches">
            <p>Try a different dish or kind of food.</p>
            <Button
              variant="ghost"
              className="mt-4"
              onClick={() => {
                setSearch("");
                setOpenOnly(false);
                setCuisine(null);
              }}
            >
              Show all restaurants
            </Button>
          </Empty>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((r) => (
              <RestaurantCard key={r.id} restaurant={r} />
            ))}
          </ul>
        )}
      </div>
    </Page>
  );
}
