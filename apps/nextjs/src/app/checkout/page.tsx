"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { cn } from "@opendash/ui";
import {
  computeTotals,
  errorText,
  formatCents,
  parseTip,
  TIP_PERCENTS,
  tipForPercent,
} from "@opendash/validators";

import { useCart } from "~/components/cart";
import { Gate, Page } from "~/components/header";
import {
  Button,
  buttonClass,
  Card,
  Empty,
  Field,
  Input,
  Notice,
  ToggleChip,
  ZipInput,
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Tip = (typeof TIP_PERCENTS)[number] | "other";

function Checkout() {
  const trpc = useTRPC();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { cart, subtotalCents, clear, reprice, checkoutKey } = useCart();
  const me = useQuery(trpc.me.get.queryOptions());
  const saved = useQuery(
    trpc.me.addresses.queryOptions(undefined, { enabled: !!me.data }),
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
  const [tip, setTip] = useState<Tip>(15);
  const [otherTip, setOtherTip] = useState("");
  // Null until a typed tip makes sense, so it never quietly becomes $0.
  const typedTip = tip === "other" ? parseTip(otherTip) : null;
  const tipCents =
    tip === "other"
      ? (typedTip?.cents ?? null)
      : tipForPercent(subtotalCents, tip);
  // Half a ZIP code would only bring back an error while they are typing.
  const addressReady =
    form.line1.trim().length >= 3 && form.postalCode.trim().length >= 5;
  const quote = useQuery(
    trpc.order.quote.queryOptions(
      {
        restaurantId: cart?.restaurantId ?? "",
        dropoff: addressReady
          ? { line1: form.line1.trim(), postalCode: form.postalCode.trim() }
          : undefined,
      },
      {
        enabled: !!cart,
        placeholderData: (prev) => prev,
        // Notices when the restaurant closes while this page is open.
        refetchInterval: 30_000,
      },
    ),
  );
  // The old address's price stays on screen while the new one loads, but
  // nobody can order at it.
  const repricing = quote.isPlaceholderData;
  const set =
    (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));

  const place = useMutation(
    trpc.order.place.mutationOptions({
      onSuccess: (order) => {
        clear();
        void queryClient.invalidateQueries({
          queryKey: trpc.restaurant.list.queryKey(),
        });
        router.push(`/orders/${order.id}`);
      },
      // The button stays busy until this is done, so the next press is at the
      // new total.
      onError: async (error) => {
        if (error.data?.priceChanged && cart) {
          const [menu] = await Promise.all([
            queryClient
              .fetchQuery({
                ...trpc.restaurant.bySlug.queryOptions({
                  slug: cart.restaurantSlug,
                }),
                staleTime: 0,
              })
              .catch(() => null),
            quote.refetch(),
          ]);
          if (menu) reprice(menu.categories.flatMap((c) => c.items));
        } else {
          await quote.refetch();
        }
      },
    }),
  );

  if (!cart) {
    return (
      <>
        <h1 className="mb-6 text-3xl font-bold">Checkout</h1>
        <Empty title="Your cart is empty">
          <p>Add something from a restaurant to order it here.</p>
          <Link href="/" className={buttonClass("primary", "md", "mt-4")}>
            Browse restaurants
          </Link>
        </Empty>
      </>
    );
  }

  const q = quote.data;
  const totals =
    q && tipCents != null
      ? computeTotals({
          subtotalCents,
          deliveryFeeCents: q.deliveryFeeCents,
          tipCents,
          fees: q.fees,
        })
      : null;
  const closed = q?.closedMessage ?? null;
  const undeliverable = addressReady ? (q?.addressMessage ?? null) : null;
  const backCents = q ? q.deliveryFeeCents - q.driverPayCents : 0;

  return (
    <form
      className="grid gap-8 lg:grid-cols-[1fr_360px]"
      onSubmit={(e) => {
        e.preventDefault();
        if (!totals || tipCents == null || repricing || closed || undeliverable)
          return;
        place.mutate({
          expectedTotalCents: totals.totalCents,
          idempotencyKey: checkoutKey(),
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
          note: cart.note?.trim() ? cart.note.trim() : undefined,
          name: form.name,
          phone: form.phone,
        });
      }}
    >
      <div className="flex flex-col gap-6">
        <div>
          <Link
            href={`/r/${cart.restaurantSlug}`}
            className="text-muted-foreground inline-flex min-h-11 items-center text-sm"
          >
            ← Back to {cart.restaurantName}
          </Link>
          <h1 className="mt-1 text-3xl font-bold">Checkout</h1>
        </div>
        {closed ? (
          <Notice tone="amber">
            {closed} Your cart is saved, so you can come back and order then.
          </Notice>
        ) : null}

        <Card>
          <h2 className="text-lg font-bold">Where should it go?</h2>
          {saved.data && saved.data.length > 0 ? (
            <div
              role="group"
              aria-label="Your saved addresses"
              className="mt-3 flex flex-wrap gap-2"
            >
              {saved.data.map((a) => {
                const on =
                  a.line1 === form.line1 && a.postalCode === form.postalCode;
                return (
                  <ToggleChip
                    key={a.id}
                    on={on}
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        line1: a.line1,
                        line2: a.line2 ?? "",
                        city: a.city,
                        state: a.state,
                        postalCode: a.postalCode,
                        notes: a.notes ?? "",
                      }))
                    }
                  >
                    {a.label ?? a.line1}
                  </ToggleChip>
                );
              })}
            </div>
          ) : null}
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
            <Field label="Apt or unit" optional className="sm:col-span-2">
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
              <ZipInput value={form.postalCode} onChange={set("postalCode")} />
            </Field>
            <Field
              label="Note for the driver"
              optional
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
          {undeliverable ? (
            <div className="mt-4">
              <Notice tone="red">{undeliverable}</Notice>
            </div>
          ) : null}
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
            <Field label="Phone" hint="So your driver can reach you.">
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
          <h2 className="text-lg font-bold">Tip your driver</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            The whole tip goes to your driver, who sees it before accepting.
          </p>
          <div
            role="group"
            aria-label="Tip"
            className="mt-4 grid grid-cols-4 gap-2 sm:flex"
          >
            {([...TIP_PERCENTS, "other"] as Tip[]).map((t) => (
              <ToggleChip
                key={t}
                on={tip === t}
                className="h-14 rounded-lg px-2 leading-tight sm:min-w-24 sm:px-4"
                onClick={() => setTip(t)}
              >
                {t === "other" ? (
                  "Other"
                ) : (
                  <span>
                    {t}%
                    <span className="block text-xs font-normal">
                      {formatCents(tipForPercent(subtotalCents, t))}
                    </span>
                  </span>
                )}
              </ToggleChip>
            ))}
          </div>
          {tip === "other" ? (
            <div className="mt-4">
              <Field label="Tip in dollars" className="max-w-40">
                <Input
                  autoFocus
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-invalid={!!otherTip && !!typedTip?.error}
                  aria-describedby="tip-help"
                  value={otherTip}
                  onChange={(e) => setOtherTip(e.target.value)}
                />
              </Field>
              <p
                id="tip-help"
                aria-live="polite"
                className={cn(
                  "mt-1.5 text-xs",
                  otherTip ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {typedTip?.error}
              </p>
            </div>
          ) : null}
        </Card>
      </div>

      <aside className="lg:sticky lg:top-20 lg:self-start">
        <Card>
          <h2 className="text-lg font-bold">
            Your order from {cart.restaurantName}
          </h2>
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
          {cart.note?.trim() ? (
            <p className="text-muted-foreground mt-3 text-sm">
              Note for the kitchen: {cart.note}
            </p>
          ) : null}
          {totals && q && !undeliverable ? (
            <>
              <dl className="mt-4 flex flex-col gap-1 border-t pt-3 text-sm">
                {(
                  [
                    ["Food", totals.subtotalCents],
                    [
                      `Delivery, ${q.trip.assumed ? "about " : ""}${q.trip.miles} mi`,
                      totals.deliveryFeeCents,
                    ],
                    ["Tip", totals.tipCents],
                    ...(totals.serviceFeeCents > 0
                      ? ([["OpenDash fee", totals.serviceFeeCents]] as const)
                      : []),
                    ...(totals.processingFeeCents > 0
                      ? ([
                          ["Card processing fee", totals.processingFeeCents],
                        ] as const)
                      : []),
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="flex justify-between">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="tabular-nums">{formatCents(value)}</dd>
                  </div>
                ))}
                <div className="mt-1 flex justify-between border-t pt-2 text-base font-bold">
                  <dt>Most you’ll pay</dt>
                  <dd className="tabular-nums">
                    {formatCents(totals.totalCents)}
                  </dd>
                </div>
              </dl>
              <p className="mt-2 text-sm">
                You’re charged when the food arrives, and never more than this.
              </p>
              <details className="mt-2 text-sm">
                <summary className="text-primary cursor-pointer py-1 font-medium">
                  How this works
                </summary>
                <div className="text-muted-foreground mt-1 flex flex-col gap-2">
                  <p>
                    The delivery price is set now, with room for a slow trip.
                    When the food arrives, delivery costs exactly what your
                    driver earned.
                    {backCents > 0
                      ? ` Usually that is about ${formatCents(backCents)} less.`
                      : ""}
                  </p>
                  <p>
                    {totals.serviceFeeCents > 0
                      ? "The OpenDash fee pays for running the service."
                      : "OpenDash keeps nothing."}
                    {totals.processingFeeCents > 0
                      ? " The card processing fee goes to the card company."
                      : ""}
                  </p>
                </div>
              </details>
            </>
          ) : (
            <p role="status" className="mt-4 border-t pt-3 text-sm">
              {undeliverable
                ? "Change the address to see your total."
                : q
                  ? "Enter a tip to see your total."
                  : quote.error || quote.fetchStatus === "paused"
                    ? "We couldn’t work out the delivery price, so you can’t order yet."
                    : "Working out the delivery price…"}
            </p>
          )}
          {(quote.error ?? quote.fetchStatus === "paused") && !q ? (
            <Button
              variant="ghost"
              className="mt-3 w-full"
              disabled={quote.fetchStatus === "fetching"}
              onClick={() => void quote.refetch()}
            >
              Try again
            </Button>
          ) : null}
          <div className="mt-4 flex flex-col gap-3">
            <Notice tone="amber">
              Test payments are on. No card is charged for this order.
            </Notice>
            {place.error ? (
              <Notice tone="red">
                {errorText(place.error)}
                {place.error.data?.priceChanged && totals
                  ? ` The most you’ll pay is now ${formatCents(totals.totalCents)}. Press the button again if that’s fine.`
                  : ""}
              </Notice>
            ) : null}
            <Button
              type="submit"
              size="lg"
              disabled={
                place.isPending ||
                !totals ||
                repricing ||
                !!closed ||
                !!undeliverable
              }
            >
              {place.isPending
                ? "Placing your order…"
                : closed
                  ? "Closed right now"
                  : repricing
                    ? "Updating the price…"
                    : undeliverable
                      ? "Can’t deliver to this address"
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
