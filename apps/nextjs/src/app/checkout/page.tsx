"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";

import { cn } from "@opendash/ui";
import { computeTotals, formatCents } from "@opendash/validators";

import { useCart } from "~/components/cart";
import { Gate, Page } from "~/components/header";
import { Button, Card, Empty, Field, Input, Notice } from "~/components/ui";
import { useTRPC } from "~/trpc/react";

const TIPS = [0, 200, 300, 500];

function Checkout() {
  const trpc = useTRPC();
  const router = useRouter();
  const { cart, subtotalCents, clear } = useCart();
  const me = useQuery(trpc.me.get.queryOptions());
  const restaurant = useQuery(
    trpc.restaurant.bySlug.queryOptions(
      { slug: cart?.restaurantSlug ?? "" },
      { enabled: !!cart },
    ),
  );

  const [form, setForm] = useState({
    name: "",
    phone: "",
    line1: "",
    line2: "",
    city: "",
    state: "",
    postalCode: "",
    notes: "",
  });
  const [prefilled, setPrefilled] = useState(false);
  if (me.data && !prefilled) {
    setPrefilled(true);
    const d = me.data.lastDropoff;
    setForm((f) => ({
      ...f,
      name: f.name || (me.data?.name ?? ""),
      phone: f.phone || (me.data?.phone ?? ""),
      ...(d && !f.line1
        ? {
            line1: d.line1,
            line2: d.line2 ?? "",
            city: d.city,
            state: d.state,
            postalCode: d.postalCode,
            notes: d.notes ?? "",
          }
        : {}),
    }));
  }
  const [tipCents, setTipCents] = useState(300);
  const set =
    (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));

  const place = useMutation(
    trpc.order.place.mutationOptions({
      onSuccess: (order) => {
        clear();
        router.push(`/orders/${order.id}`);
      },
    }),
  );

  if (!cart) {
    return (
      <Empty title="Your cart is empty">
        <Link href="/" className="text-primary font-medium">
          Browse restaurants
        </Link>
      </Empty>
    );
  }

  const fees = restaurant.data?.fees;
  const totals = fees ? computeTotals({ subtotalCents, tipCents, fees }) : null;

  return (
    <form
      className="grid gap-8 lg:grid-cols-[1fr_360px]"
      onSubmit={(e) => {
        e.preventDefault();
        place.mutate({
          restaurantId: cart.restaurantId,
          lines: cart.lines.map((l) => ({
            menuItemId: l.menuItemId,
            quantity: l.quantity,
            optionIds: l.optionIds,
          })),
          dropoff: {
            line1: form.line1,
            line2: form.line2 || undefined,
            city: form.city,
            state: form.state,
            postalCode: form.postalCode,
            notes: form.notes || undefined,
          },
          tipCents,
          name: form.name,
          phone: form.phone,
        });
      }}
    >
      <div className="flex flex-col gap-6">
        <div>
          <Link
            href={`/r/${cart.restaurantSlug}`}
            className="text-muted-foreground text-sm"
          >
            ← Back to {cart.restaurantName}
          </Link>
          <h1 className="mt-2 text-3xl font-bold">Checkout</h1>
        </div>

        <Card>
          <h2 className="text-lg font-bold">Where should it go?</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-6">
            <Field label="Street address" className="sm:col-span-4">
              <Input
                required
                minLength={3}
                autoComplete="address-line1"
                value={form.line1}
                onChange={set("line1")}
              />
            </Field>
            <Field label="Apt or unit" className="sm:col-span-2">
              <Input
                autoComplete="address-line2"
                value={form.line2}
                onChange={set("line2")}
              />
            </Field>
            <Field label="City" className="sm:col-span-3">
              <Input
                required
                minLength={2}
                autoComplete="address-level2"
                value={form.city}
                onChange={set("city")}
              />
            </Field>
            <Field label="State" className="sm:col-span-1">
              <Input
                required
                minLength={2}
                autoComplete="address-level1"
                value={form.state}
                onChange={set("state")}
              />
            </Field>
            <Field label="ZIP" className="sm:col-span-2">
              <Input
                required
                minLength={3}
                autoComplete="postal-code"
                value={form.postalCode}
                onChange={set("postalCode")}
              />
            </Field>
            <Field
              label="Note for the courier"
              hint="Gate codes, which door, where to leave it."
              className="sm:col-span-6"
            >
              <Input
                maxLength={240}
                value={form.notes}
                onChange={set("notes")}
              />
            </Field>
          </div>
        </Card>

        <Card>
          <h2 className="text-lg font-bold">Who is it for?</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Name">
              <Input
                required
                autoComplete="name"
                value={form.name}
                onChange={set("name")}
              />
            </Field>
            <Field label="Phone" hint="Only your courier sees this.">
              <Input
                required
                minLength={7}
                type="tel"
                autoComplete="tel"
                value={form.phone}
                onChange={set("phone")}
              />
            </Field>
          </div>
        </Card>

        <Card>
          <h2 className="text-lg font-bold">Tip your courier</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            The whole tip goes to the courier, along with the delivery fee.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {TIPS.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={tipCents === t}
                onClick={() => setTipCents(t)}
                className={cn(
                  "h-10 rounded-lg border px-4 text-sm font-semibold",
                  tipCents === t
                    ? "border-primary bg-accent text-accent-foreground"
                    : "hover:bg-muted",
                )}
              >
                {t === 0 ? "No tip" : formatCents(t)}
              </button>
            ))}
          </div>
        </Card>
      </div>

      <aside className="lg:sticky lg:top-20 lg:self-start">
        <Card>
          <h2 className="text-lg font-bold">{cart.restaurantName}</h2>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {cart.lines.map((l) => (
              <li key={l.key} className="flex justify-between gap-3">
                <span>
                  {l.quantity} × {l.name}
                  {l.optionNames.length > 0 ? (
                    <span className="text-muted-foreground block text-xs">
                      {l.optionNames.join(", ")}
                    </span>
                  ) : null}
                </span>
                <span className="tabular-nums">
                  {formatCents(l.unitPriceCents * l.quantity)}
                </span>
              </li>
            ))}
          </ul>
          {totals ? (
            <dl className="mt-4 flex flex-col gap-1 border-t pt-3 text-sm">
              {(
                [
                  ["Food", totals.subtotalCents],
                  ["Delivery", totals.deliveryFeeCents],
                  ["Service fee", totals.serviceFeeCents],
                  ["Tip", totals.tipCents],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex justify-between">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="tabular-nums">{formatCents(value)}</dd>
                </div>
              ))}
              <div className="flex justify-between pt-1 text-base font-bold">
                <dt>Total</dt>
                <dd className="tabular-nums">
                  {formatCents(totals.totalCents)}
                </dd>
              </div>
            </dl>
          ) : null}
          <div className="mt-4 flex flex-col gap-3">
            <Notice tone="amber">
              Test payments are on. No card is charged for this order.
            </Notice>
            {place.error ? (
              <Notice tone="red">{place.error.message}</Notice>
            ) : null}
            <Button
              type="submit"
              size="lg"
              disabled={place.isPending || !totals}
            >
              {place.isPending
                ? "Placing your order…"
                : totals
                  ? `Place order · ${formatCents(totals.totalCents)}`
                  : "Place order"}
            </Button>
          </div>
        </Card>
      </aside>
    </form>
  );
}

export default function CheckoutPage() {
  return (
    <Page>
      <Gate need="signed-in">
        <Checkout />
      </Gate>
    </Page>
  );
}
