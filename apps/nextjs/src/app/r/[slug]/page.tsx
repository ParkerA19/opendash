"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { cn } from "@opendash/ui";
import { formatCents, localWeekday, MAX_QUANTITY } from "@opendash/validators";

import { useCart } from "~/components/cart";
import { FoodGlyph, foodTint } from "~/components/food-art";
import { formatTime, usualMinutes } from "~/components/format";
import { Page } from "~/components/header";
import { Waiting } from "~/components/load";
import {
  Button,
  buttonClass,
  Chip,
  Confirm,
  Empty,
  Field,
  Modal,
  Notice,
  Textarea,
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

function todayHours(hours: NonNullable<Restaurant["hours"]>) {
  const h = hours[localWeekday()];
  return h
    ? `Open today ${formatTime(h[0])} to ${formatTime(h[1])}`
    : "Closed today";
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
                <span className="text-muted-foreground text-sm font-normal">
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
                        "flex min-h-12 items-center gap-3 border-b py-2.5 last:border-b-0",
                        full ? "text-muted-foreground" : "cursor-pointer",
                      )}
                    >
                      <input
                        type={single ? "radio" : "checkbox"}
                        name={g.id}
                        checked={checked}
                        disabled={full}
                        className="accent-primary size-5"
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
                        <Chip tone="amber">Sold out</Chip>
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

const stepClass =
  "border-input-border hover:bg-muted size-11 rounded-lg border text-lg disabled:cursor-not-allowed disabled:opacity-40 lg:size-9 pointer-coarse:size-11";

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
              ? `Your cart has items from ${cart.restaurantName}. You can order from one restaurant at a time.`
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
                    <div className="mt-2 flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={
                          l.quantity === 1
                            ? `Remove ${l.name}`
                            : `One fewer ${l.name}`
                        }
                        className={stepClass}
                        onClick={() => setQuantity(l.key, l.quantity - 1)}
                      >
                        −
                      </button>
                      <span
                        role="status"
                        className="w-8 text-center text-base font-semibold tabular-nums"
                      >
                        {l.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`One more ${l.name}`}
                        disabled={l.quantity >= MAX_QUANTITY}
                        className={stepClass}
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
            <Field
              label="Note for the kitchen"
              optional
              className="border-t pt-3"
            >
              <Textarea
                rows={2}
                maxLength={240}
                placeholder="Allergies, no onions, extra napkins"
                value={mine.note ?? ""}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
            <dl className="mt-3 flex justify-between border-t pt-3 font-semibold">
              <dt>Food</dt>
              <dd className="tabular-nums">{formatCents(subtotalCents)}</dd>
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

/** On a phone the cart is below the whole menu, so this leads there. */
function CartBar() {
  const { count, subtotalCents } = useCart();
  const [cartInView, setCartInView] = useState(false);
  useEffect(() => {
    const cart = document.getElementById("cart");
    if (!cart) return;
    const watch = new IntersectionObserver(([entry]) =>
      setCartInView(entry?.isIntersecting ?? false),
    );
    watch.observe(cart);
    return () => watch.disconnect();
  }, []);
  if (cartInView) return null;
  return (
    <div className="bg-background fixed inset-x-0 bottom-0 z-30 border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
      <a
        href="#cart"
        className={buttonClass("primary", "lg", "w-full justify-between")}
      >
        <span>View cart</span>
        <span className="font-medium tabular-nums">
          {count} {count === 1 ? "item" : "items"}, {formatCents(subtotalCents)}
        </span>
      </a>
    </div>
  );
}

function StatusChip({ restaurant: r }: { restaurant: Restaurant }) {
  return r.isOpen ? (
    <Chip className="bg-background text-primary">Open</Chip>
  ) : (
    <Chip className="bg-foreground text-background">
      {r.unavailable ? "Temporarily unavailable" : "Closed"}
    </Chip>
  );
}

/** The same facts as the card that led here, and where to find the place. */
function RestaurantHead({ restaurant: r }: { restaurant: Restaurant }) {
  const trpc = useTRPC();
  const list = useQuery(trpc.restaurant.list.queryOptions());
  const card = list.data?.find((x) => x.id === r.id);
  return (
    <>
      <div
        className={cn(
          "relative overflow-hidden rounded-2xl p-5 sm:p-6",
          foodTint(r.cuisine, !r.isOpen),
        )}
      >
        <FoodGlyph
          of={r.cuisine}
          name={r.name}
          className="absolute -right-6 -bottom-10 size-44 opacity-60 sm:right-2 sm:size-52 sm:opacity-100"
        />
        <div className="text-foreground relative sm:max-w-[65%]">
          <StatusChip restaurant={r} />
          <h1 className="mt-2 text-3xl font-bold sm:text-4xl">{r.name}</h1>
          <p className="mt-1">{r.cuisine}</p>
          <p className="mt-4 font-semibold">
            {r.isOpen
              ? `About ${usualMinutes(r.prepMinutes)} min`
              : "Not taking orders right now"}
          </p>
          {r.isOpen && card ? (
            <p className="font-semibold">
              Delivery from {formatCents(card.deliveryFromCents)}
            </p>
          ) : null}
        </div>
      </div>
      {r.description ? <p className="mt-4">{r.description}</p> : null}
      <p className="text-muted-foreground mt-2 text-sm">
        {r.line1}, {r.city}
        {r.phone ? (
          <>
            {". Phone "}
            <a href={`tel:${r.phone}`} className="underline">
              {r.phone}
            </a>
          </>
        ) : null}
      </p>
      {r.hours ? (
        <details className="mt-2 text-sm">
          <summary className="text-primary cursor-pointer py-1 font-medium">
            {todayHours(r.hours)}
          </summary>
          <dl className="mt-2 grid max-w-xs grid-cols-2 gap-y-1">
            {DAYS.map((day, i) => {
              const h = r.hours?.[i];
              return (
                <div key={day} className="contents">
                  <dt className="text-muted-foreground">{day}</dt>
                  <dd>
                    {h
                      ? `${formatTime(h[0])} to ${formatTime(h[1])}`
                      : "Closed"}
                  </dd>
                </div>
              );
            })}
          </dl>
        </details>
      ) : null}
      {!r.isOpen || card?.tooFarFrom ? (
        <div className="mt-4">
          <Notice tone="amber">
            {r.isOpen
              ? `${r.name} doesn’t deliver to ${card?.tooFarFrom}. You can still order to an address closer by.`
              : `${r.closedMessage ?? ""} You can still look at the menu.`}
          </Notice>
        </div>
      ) : null}
    </>
  );
}

function Dish({
  item,
  restaurant: r,
  inCart,
  onPick,
}: {
  item: Item;
  restaurant: Restaurant;
  inCart: number;
  onPick: () => void;
}) {
  const choose = item.optionGroups.length > 0;
  return (
    <li className="flex gap-4 rounded-xl border p-4">
      <span
        className={cn(
          "flex size-16 shrink-0 items-center justify-center rounded-lg",
          foodTint(r.cuisine, !item.isAvailable),
        )}
      >
        <FoodGlyph of={item.name} className="size-10" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <h3 className="leading-snug font-semibold">{item.name}</h3>
        {item.description ? (
          <p className="text-muted-foreground mt-0.5 text-sm">
            {item.description}
          </p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3">
          <span className="font-display text-lg font-bold tabular-nums">
            {formatCents(item.priceCents)}
          </span>
          {!item.isAvailable ? (
            <Chip tone="amber">Sold out</Chip>
          ) : r.isOpen ? (
            <span className="flex items-center gap-2">
              {inCart > 0 ? <Chip tone="green">{inCart} in cart</Chip> : null}
              <Button
                variant="ghost"
                size="sm"
                aria-label={
                  choose
                    ? `Choose options for ${item.name}`
                    : `Add ${item.name}`
                }
                onClick={onPick}
              >
                {choose ? "Choose" : "Add"}
              </Button>
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export default function RestaurantPage(props: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(props.params);
  const trpc = useTRPC();
  const q = useQuery(
    trpc.restaurant.bySlug.queryOptions(
      { slug },
      { retry: (count, e) => e.data?.code !== "NOT_FOUND" && count < 3 },
    ),
  );
  const { cart, add } = useCart();
  const [picking, setPicking] = useState<Item | null>(null);
  /** A dish that would replace a cart from somewhere else. */
  const [asking, setAsking] = useState<Item | null>(null);
  const [said, setSaid] = useState("");
  const r = q.data;
  const mine = r && cart?.restaurantId === r.id ? cart : null;
  const inCart = (item: Item) =>
    (mine?.lines ?? [])
      .filter((l) => l.menuItemId === item.id)
      .reduce((sum, l) => sum + l.quantity, 0);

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
    setSaid(`Added ${item.name}. ${inCart(item) + 1} in your cart.`);
    setPicking(null);
  }
  const start = (item: Item) =>
    item.optionGroups.length > 0 ? setPicking(item) : addItem(item, []);

  if (!r) {
    return (
      <Page>
        {q.error?.data?.code === "NOT_FOUND" ? (
          <Empty title="We couldn’t find that restaurant">
            <p>It may have left OpenDash, or the link is wrong.</p>
            <Link href="/" className={buttonClass("primary", "md", "mt-4")}>
              See all restaurants
            </Link>
          </Empty>
        ) : (
          <Waiting query={q} what="the menu" />
        )}
      </Page>
    );
  }
  return (
    <Page className={mine ? "pb-28 lg:pb-8" : undefined}>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div>
          <Link
            href="/"
            className="text-muted-foreground inline-flex min-h-11 items-center text-sm"
          >
            ← All restaurants
          </Link>
          <RestaurantHead restaurant={r} />
          {r.categories.length === 0 ? (
            <div className="mt-8">
              <Empty title="The menu is empty right now">
                Check back later, or pick another restaurant.
              </Empty>
            </div>
          ) : null}
          {r.categories.map((c) => (
            <section key={c.id} className="mt-8">
              <h2 className="text-xl font-bold">{c.name}</h2>
              <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                {c.items.map((item) => (
                  <Dish
                    key={item.id}
                    item={item}
                    restaurant={r}
                    inCart={inCart(item)}
                    onPick={() =>
                      cart && !mine ? setAsking(item) : start(item)
                    }
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
        <CartPanel restaurant={r} />
      </div>
      {mine ? <CartBar /> : null}
      {asking && cart ? (
        <Confirm
          title="Start a new cart?"
          confirm="Start a new cart"
          keep={`Keep my ${cart.restaurantName} cart`}
          danger={false}
          onConfirm={() => {
            setAsking(null);
            start(asking);
          }}
          onClose={() => setAsking(null)}
        >
          <p>
            Your cart has food from {cart.restaurantName}, and an order can only
            come from one restaurant. Adding {asking.name} from {r.name} empties
            it.
          </p>
        </Confirm>
      ) : null}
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
