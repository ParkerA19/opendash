"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { cn } from "@opendash/ui";
import { formatCents, localWeekday, MAX_QUANTITY } from "@opendash/validators";

import { useCart } from "~/components/cart";
import { Page } from "~/components/header";
import {
  Button,
  buttonClass,
  Chip,
  Empty,
  Modal,
  Notice,
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Restaurant = RouterOutputs["restaurant"]["bySlug"];
type Item = Restaurant["categories"][number]["items"][number];

const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** "21:30" as "9:30 pm". */
function clock(time: string) {
  const [h = 0, m = 0] = time.split(":").map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

function todayHours(hours: NonNullable<Restaurant["hours"]>) {
  const h = hours[localWeekday()];
  return h ? `Open today ${clock(h[0])} to ${clock(h[1])}` : "Closed today";
}

function OptionPicker({
  item,
  onAdd,
  onClose,
}: {
  item: Item;
  onAdd: (optionIds: string[]) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const all = item.optionGroups.flatMap((g) => g.options);
  const chosenIds = Object.values(picked).flat();
  const price =
    item.priceCents +
    all
      .filter((o) => chosenIds.includes(o.id))
      .reduce((sum, o) => sum + o.extraCents, 0);
  const missing = item.optionGroups.find(
    (g) => (picked[g.id]?.length ?? 0) < g.minChoices,
  );

  return (
    <Modal title={item.name} onClose={onClose}>
      <div className="flex flex-col gap-6">
        {item.optionGroups.map((g) => {
          const single = g.maxChoices === 1;
          const mine = picked[g.id] ?? [];
          return (
            <fieldset key={g.id}>
              <legend className="flex w-full items-center justify-between font-semibold">
                {g.name}
                <span className="text-muted-foreground text-xs font-normal">
                  {g.minChoices > 0
                    ? single
                      ? "Choose 1"
                      : `Choose ${g.minChoices} to ${g.maxChoices}`
                    : `Optional, up to ${g.maxChoices}`}
                </span>
              </legend>
              <div className="mt-2 flex flex-col">
                {g.options.map((o) => {
                  const checked = mine.includes(o.id);
                  const soldOut = !o.isAvailable;
                  const full =
                    soldOut ||
                    (!single && !checked && mine.length >= g.maxChoices);
                  return (
                    <label
                      key={o.id}
                      className={cn(
                        "flex items-center gap-3 border-b py-2.5 text-sm last:border-b-0",
                        full && "opacity-50",
                      )}
                    >
                      <input
                        type={single ? "radio" : "checkbox"}
                        name={g.id}
                        checked={checked}
                        disabled={full}
                        className="accent-primary size-4"
                        onChange={() =>
                          setPicked((p) => ({
                            ...p,
                            [g.id]: single
                              ? [o.id]
                              : checked
                                ? mine.filter((id) => id !== o.id)
                                : [...mine, o.id],
                          }))
                        }
                      />
                      <span className="flex-1">{o.name}</span>
                      {soldOut ? (
                        <span className="font-semibold">Sold out</span>
                      ) : o.extraCents !== 0 ? (
                        <span className="text-muted-foreground">
                          {o.extraCents > 0 ? "+" : "−"}
                          {formatCents(Math.abs(o.extraCents))}
                        </span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
        <Button size="lg" disabled={!!missing} onClick={() => onAdd(chosenIds)}>
          {missing
            ? `Choose your ${missing.name.toLowerCase()}`
            : `Add to cart · ${formatCents(price)}`}
        </Button>
      </div>
    </Modal>
  );
}

function CartPanel({ restaurant }: { restaurant: Restaurant }) {
  const { cart, setQuantity, setNote, subtotalCents } = useCart();
  const mine = cart?.restaurantId === restaurant.id ? cart : null;
  const panel = useRef<HTMLElement>(null);
  // "Order again" leads straight to the cart, which on a phone is far down.
  useEffect(() => {
    if (window.location.hash === "#cart") panel.current?.scrollIntoView();
  }, []);

  return (
    <aside
      ref={panel}
      id="cart"
      className="scroll-mt-20 lg:sticky lg:top-20 lg:self-start"
    >
      <div className="rounded-xl border p-5">
        <h2 className="text-lg font-bold">Your cart</h2>
        {!mine ? (
          <p className="text-muted-foreground mt-2 text-sm">
            {cart
              ? `Your cart has items from ${cart.restaurantName}. Adding something here starts a new cart.`
              : "Add something from the menu to start an order."}
          </p>
        ) : (
          <>
            <ul className="mt-3 flex flex-col divide-y">
              {mine.lines.map((l) => (
                <li key={l.key} className="flex items-start gap-3 py-3 text-sm">
                  <div className="flex-1">
                    <p className="font-medium">{l.name}</p>
                    {l.optionNames.length > 0 ? (
                      <p className="text-muted-foreground text-xs">
                        {l.optionNames.join(", ")}
                      </p>
                    ) : null}
                    <div className="mt-1.5 flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={`One fewer ${l.name}`}
                        className="hover:bg-muted size-7 rounded-md border"
                        onClick={() => setQuantity(l.key, l.quantity - 1)}
                      >
                        −
                      </button>
                      <span className="w-4 text-center tabular-nums">
                        {l.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`One more ${l.name}`}
                        disabled={l.quantity >= MAX_QUANTITY}
                        className="hover:bg-muted size-7 rounded-md border disabled:cursor-not-allowed disabled:opacity-40"
                        onClick={() => setQuantity(l.key, l.quantity + 1)}
                      >
                        +
                      </button>
                    </div>
                    {l.quantity >= MAX_QUANTITY ? (
                      <p className="text-muted-foreground mt-1 text-xs">
                        {MAX_QUANTITY} is the most of one dish per order.
                      </p>
                    ) : null}
                  </div>
                  <span className="tabular-nums">
                    {formatCents(l.unitPriceCents * l.quantity)}
                  </span>
                </li>
              ))}
            </ul>
            <label className="mt-2 flex flex-col gap-1.5 border-t pt-3 text-sm">
              <span className="font-medium">Note for the kitchen</span>
              <textarea
                rows={2}
                maxLength={240}
                placeholder="Allergies, no onions, extra napkins"
                value={mine.note ?? ""}
                onChange={(e) => setNote(e.target.value)}
                className="bg-background placeholder:text-muted-foreground/70 rounded-lg border px-3 py-2 text-sm"
              />
            </label>
            <dl className="mt-3 flex flex-col gap-1 border-t pt-3 text-sm">
              <Row label="Food" value={subtotalCents} bold />
            </dl>
            <p className="text-muted-foreground mt-1 text-xs">
              Delivery, tip and the card fee are shown at checkout.
            </p>
            <Link
              href="/checkout"
              className={buttonClass("primary", "lg", "mt-4 w-full")}
            >
              Go to checkout
            </Link>
          </>
        )}
      </div>
    </aside>
  );
}

function Row({
  label,
  value,
  bold,
}: {
  label: string;
  value: number;
  bold?: boolean;
}) {
  return (
    <div className={cn("flex justify-between", bold && "pt-1 font-semibold")}>
      <dt className={bold ? undefined : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums">{formatCents(value)}</dd>
    </div>
  );
}

export default function RestaurantPage(props: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(props.params);
  const trpc = useTRPC();
  const q = useQuery(trpc.restaurant.bySlug.queryOptions({ slug }));
  const { add } = useCart();
  const [picking, setPicking] = useState<Item | null>(null);
  const r = q.data;

  function addItem(item: Item, optionIds: string[]) {
    if (!r) return;
    const options = item.optionGroups
      .flatMap((g) => g.options)
      .filter((o) => optionIds.includes(o.id));
    add(
      { id: r.id, slug: r.slug, name: r.name },
      {
        menuItemId: item.id,
        name: item.name,
        unitPriceCents:
          item.priceCents + options.reduce((s, o) => s + o.extraCents, 0),
        optionIds: options.map((o) => o.id),
        optionNames: options.map((o) => o.name),
      },
    );
    setPicking(null);
  }

  return (
    <Page>
      {q.isLoading ? (
        <p className="text-muted-foreground text-sm">Loading menu…</p>
      ) : !r ? (
        <Empty title="We couldn’t find that restaurant">
          <Link href="/" className="text-primary font-medium">
            See all restaurants
          </Link>
        </Empty>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1fr_340px]">
          <div>
            <Link href="/" className="text-muted-foreground text-sm">
              ← All restaurants
            </Link>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <h1 className="text-3xl font-bold">{r.name}</h1>
              {r.isOpen ? (
                <Chip tone="green">Open</Chip>
              ) : r.unavailable ? (
                <Chip tone="amber">Temporarily unavailable</Chip>
              ) : (
                <Chip>Closed</Chip>
              )}
            </div>
            <p className="text-muted-foreground mt-1 text-sm">
              {r.cuisine} · {r.line1}, {r.city}
              {r.phone ? ` · ${r.phone}` : ""}
            </p>
            {r.description ? <p className="mt-3">{r.description}</p> : null}
            {r.hours ? (
              <details className="mt-3 text-sm">
                <summary className="text-primary cursor-pointer font-medium">
                  {todayHours(r.hours)}
                </summary>
                <dl className="mt-2 grid max-w-xs grid-cols-2 gap-y-1">
                  {DAYS.map((day, i) => {
                    const h = r.hours?.[i];
                    return (
                      <div key={day} className="contents">
                        <dt className="text-muted-foreground">{day}</dt>
                        <dd>
                          {h ? `${clock(h[0])} to ${clock(h[1])}` : "Closed"}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </details>
            ) : null}
            {!r.isOpen ? (
              <div className="mt-4">
                <Notice tone="amber">
                  {r.closedMessage} You can still look at the menu.
                </Notice>
              </div>
            ) : null}

            {r.categories.map((c) => (
              <section key={c.id} className="mt-8">
                <h2 className="text-xl font-bold">{c.name}</h2>
                <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                  {c.items.map((item) => (
                    <li
                      key={item.id}
                      className={cn(
                        "flex flex-col rounded-xl border p-4",
                        !item.isAvailable && "bg-muted",
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="font-semibold">{item.name}</h3>
                        <span className="tabular-nums">
                          {formatCents(item.priceCents)}
                        </span>
                      </div>
                      {item.description ? (
                        <p className="text-muted-foreground mt-1 text-sm">
                          {item.description}
                        </p>
                      ) : null}
                      <div className="mt-auto pt-3">
                        {!item.isAvailable ? (
                          <Chip tone="amber">Sold out</Chip>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={!r.isOpen}
                            onClick={() =>
                              item.optionGroups.length > 0
                                ? setPicking(item)
                                : addItem(item, [])
                            }
                          >
                            {item.optionGroups.length > 0
                              ? "Choose options"
                              : "Add"}
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <CartPanel restaurant={r} />
        </div>
      )}
      {picking ? (
        <OptionPicker
          item={picking}
          onClose={() => setPicking(null)}
          onAdd={(ids) => addItem(picking, ids)}
        />
      ) : null}
    </Page>
  );
}
