"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import {
  cardCostCents,
  computeTotals,
  deliveryPriceCents,
  errorText,
  formatCents,
  formulaPayCents,
} from "@opendash/validators";

import { People } from "~/components/admin-people";
import { AdminTabs } from "~/components/admin-tabs";
import { Gate, Page } from "~/components/header";
import { Button, Card, Field, Input, Notice, Switch } from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Setup = RouterOutputs["admin"]["setup"];

const dollars = (cents: number) => (cents / 100).toFixed(2);
const toCents = (text: string) => Math.round(Number(text) * 100) || 0;
const whole = (text: string) => Math.round(Number(text)) || 0;

/** Pay rates, the fee, and how deliveries are offered. */
function Settings({ coop }: { coop: Setup["coop"] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [f, setF] = useState({
    payPerMinute: dollars(coop.payPerMinuteCents),
    payHandlingMinutes: String(coop.payHandlingMinutes),
    payPerMile: dollars(coop.payPerMileCents),
    minHourly: dollars(coop.minHourlyCents),
    driveAllowanceMinutes: String(coop.driveAllowanceMinutes),
    minutesPerMile: String(coop.minutesPerMile),
    maxDeliveryMiles: String(coop.maxDeliveryMiles),
    servicePercent: String(coop.serviceFeeBps / 100),
    offerSeconds: String(coop.offerSeconds),
    openToAllMinutes: String(coop.openToAllSeconds / 60),
    noDriverMinutes: String(coop.noDriverNoticeSeconds / 60),
    noAnswerMinutes: String(coop.restaurantNoticeSeconds / 60),
    dispatchLeadMinutes: String(coop.dispatchLeadMinutes),
    cancellationPay: dollars(coop.cancellationPayCents),
    contactPhone: coop.contactPhone ?? "",
    contactEmail: coop.contactEmail ?? "",
  });
  const [passFee, setPassFee] = useState(coop.passProcessingFee);
  const [cookAfterMatch, setCookAfterMatch] = useState(coop.cookAfterMatch);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }));
  const save = useMutation(
    trpc.admin.updateSettings.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() }),
    }),
  );

  const rates = {
    payPerMinuteCents: toCents(f.payPerMinute),
    payHandlingMinutes: whole(f.payHandlingMinutes),
    payPerMileCents: toCents(f.payPerMile),
    minHourlyCents: toCents(f.minHourly),
    driveAllowanceMinutes: whole(f.driveAllowanceMinutes),
    minutesPerMile: whole(f.minutesPerMile) || 1,
    fallbackTripTenthMiles: coop.fallbackTripTenthMiles,
  };
  const fees = {
    serviceFeeBps: Math.round(Number(f.servicePercent) * 100) || 0,
    passProcessingFee: passFee,
  };
  // A worked example: $20.00 of food, a 2 mile trip, a $3.00 tip.
  const trip = {
    miles: 2,
    minutes: 2 * rates.minutesPerMile,
    assumed: false,
  };
  const price = deliveryPriceCents(trip, rates);
  const pay = formulaPayCents(trip, rates);
  const atCheckout = computeTotals({
    subtotalCents: 2000,
    deliveryFeeCents: price,
    tipCents: 300,
    fees,
  });
  const atDelivery = computeTotals({
    subtotalCents: 2000,
    deliveryFeeCents: pay,
    tipCents: 300,
    fees,
  });
  const card = cardCostCents(atDelivery.totalCents);
  const operator = atDelivery.totalCents - 2000 - pay - 300 - card;

  const money = (label: string, key: keyof typeof f, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input required inputMode="decimal" value={f[key]} onChange={set(key)} />
    </Field>
  );

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({
          payPerMinuteCents: rates.payPerMinuteCents,
          payHandlingMinutes: rates.payHandlingMinutes,
          payPerMileCents: rates.payPerMileCents,
          minHourlyCents: rates.minHourlyCents,
          driveAllowanceMinutes: rates.driveAllowanceMinutes,
          ...fees,
          minutesPerMile: rates.minutesPerMile,
          maxDeliveryMiles: Number(f.maxDeliveryMiles) || 0,
          offerSeconds: whole(f.offerSeconds),
          openToAllSeconds: Math.round(Number(f.openToAllMinutes) * 60) || 0,
          noDriverNoticeSeconds:
            Math.round(Number(f.noDriverMinutes) * 60) || 0,
          restaurantNoticeSeconds:
            Math.round(Number(f.noAnswerMinutes) * 60) || 0,
          dispatchLeadMinutes: whole(f.dispatchLeadMinutes),
          cookAfterMatch,
          cancellationPayCents: toCents(f.cancellationPay),
          contactPhone: f.contactPhone.trim() || null,
          contactEmail: f.contactEmail.trim() || null,
        });
      }}
    >
      <Card>
        <h2 className="text-lg font-bold">Driver pay and the delivery price</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Pay follows the trip from the restaurant to the customer. The customer
          is quoted a fixed price that covers the hourly minimum, and is charged
          only what the driver ends up earning.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {money("Pay per minute, dollars", "payPerMinute")}
          {money(
            "Minutes added to every trip",
            "payHandlingMinutes",
            "For pickup and the walk to the door.",
          )}
          {money("Pay per mile, dollars", "payPerMile")}
          {money(
            "Minimum per hour, dollars",
            "minHourly",
            "Counted from accepting to drop-off. NYC’s rate is the default.",
          )}
          {money(
            "Minutes allowed to reach the restaurant",
            "driveAllowanceMinutes",
            "Sets how much room the fixed price leaves for the minimum.",
          )}
          {money(
            "Minutes per mile",
            "minutesPerMile",
            "Used to estimate trip time until routes are mapped.",
          )}
          {money(
            "Pay when a restaurant cancels, dollars",
            "cancellationPay",
            "For a driver who had already accepted. It comes off the restaurant’s payout.",
          )}
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-bold">Fees</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {money(
            "OpenDash fee, % of food",
            "servicePercent",
            "0 means the only fee is the card fee.",
          )}
          <div className="flex items-center gap-3 sm:col-span-2">
            <Switch
              label="Add the card processing fee to the order"
              checked={passFee}
              onChange={setPassFee}
            />
            <span className="text-sm">
              Add the card processing fee to the order
              <span className="text-muted-foreground block text-xs">
                Off means the operator pays it.
              </span>
            </span>
          </div>
        </div>
        <div className="bg-muted mt-4 rounded-lg px-4 py-3 text-sm">
          On $20.00 of food with a 2 mile trip and a $3.00 tip, the delivery
          price is <strong>{formatCents(price)}</strong> and the customer sees
          at most <strong>{formatCents(atCheckout.totalCents)}</strong>. If the
          driver earns the usual <strong>{formatCents(pay)}</strong>, the
          customer is charged{" "}
          <strong>{formatCents(atDelivery.totalCents)}</strong>: the restaurant
          gets <strong>$20.00</strong>, the driver{" "}
          <strong>{formatCents(pay + 300)}</strong>, the card company about{" "}
          <strong>{formatCents(card)}</strong>, and the operator{" "}
          <strong>{formatCents(operator)}</strong>.
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-bold">Delivery area</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {money(
            "Farthest delivery, in miles",
            "maxDeliveryMiles",
            "From the restaurant to the customer, by road. Orders to addresses farther away are refused.",
          )}
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-bold">Waiting and offering deliveries</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {money(
            "Minutes a restaurant has to answer",
            "noAnswerMinutes",
            "Then the customer can keep waiting or cancel. After twice this long the order is cancelled and refunded.",
          )}
          {money(
            "Seconds a driver has to answer",
            "offerSeconds",
            "One driver is asked at a time, closest first.",
          )}
          {money("Minutes until every driver can see it", "openToAllMinutes")}
          {money(
            "Minutes without a driver until the customer is told",
            "noDriverMinutes",
            "They can then keep waiting or cancel and pay nothing.",
          )}
          {money(
            "Minutes before the food is ready to start offering",
            "dispatchLeadMinutes",
          )}
          <div className="flex items-center gap-3 sm:col-span-2">
            <Switch
              label="Wait for a driver before cooking"
              checked={cookAfterMatch}
              onChange={setCookAfterMatch}
            />
            <span className="text-sm">
              Wait for a driver before cooking
              <span className="text-muted-foreground block text-xs">
                Off means kitchens start right away and drivers are timed to
                arrive as the food is ready.
              </span>
            </span>
          </div>
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-bold">How to reach you</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Restaurants and drivers see this when you pause them.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Phone">
            <Input
              type="tel"
              maxLength={20}
              value={f.contactPhone}
              onChange={set("contactPhone")}
            />
          </Field>
          <Field label="Email">
            <Input
              type="email"
              value={f.contactEmail}
              onChange={set("contactEmail")}
            />
          </Field>
        </div>
      </Card>

      {save.error ? <Notice tone="red">{errorText(save.error)}</Notice> : null}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          Save settings
        </Button>
        {save.isSuccess ? (
          <span className="text-muted-foreground text-sm" role="status">
            Saved. New orders use these settings.
          </span>
        ) : null}
      </div>
    </form>
  );
}

function SetupView() {
  const trpc = useTRPC();
  const q = useQuery(trpc.admin.setup.queryOptions());
  if (q.isLoading || !q.data) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }
  return (
    <div className="flex flex-col gap-6">
      <People setup={q.data} />
      <h2 className="mt-4 text-2xl font-bold">Prices and rules</h2>
      <Settings coop={q.data.coop} />
    </div>
  );
}

export default function AdminSetupPage() {
  return (
    <Page>
      <Gate need="admin">
        <h1 className="mb-4 text-3xl font-bold">Operator</h1>
        <AdminTabs />
        <SetupView />
      </Gate>
    </Page>
  );
}
