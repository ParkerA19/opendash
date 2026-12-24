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
  VEHICLE_LABEL,
} from "@opendash/validators";

import { AdminTabs } from "~/components/admin-tabs";
import { Gate, Page } from "~/components/header";
import {
  Button,
  Card,
  Chip,
  Field,
  Input,
  inputClass,
  Modal,
  Notice,
  Switch,
  ZipInput,
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Setup = RouterOutputs["admin"]["setup"];
type Vehicle = keyof typeof VEHICLE_LABEL;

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

function AddRestaurant({ onClose }: { onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [f, setF] = useState({
    name: "",
    cuisine: "",
    phone: "",
    line1: "",
    city: "",
    state: "",
    postalCode: "",
    staffEmail: "",
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }));
  const add = useMutation(
    trpc.admin.addRestaurant.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() });
        onClose();
      },
    }),
  );
  return (
    <Modal title="Add a restaurant" onClose={onClose}>
      <form
        className="grid gap-4 sm:grid-cols-6"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate({
            name: f.name,
            cuisine: f.cuisine || undefined,
            phone: f.phone || undefined,
            staffEmail: f.staffEmail,
            address: {
              line1: f.line1,
              city: f.city,
              state: f.state,
              postalCode: f.postalCode,
            },
          });
        }}
      >
        <Field label="Restaurant name" className="sm:col-span-6">
          <Input
            required
            minLength={2}
            autoFocus
            value={f.name}
            onChange={set("name")}
          />
        </Field>
        <Field label="Kind of food" className="sm:col-span-3">
          <Input
            value={f.cuisine}
            onChange={set("cuisine")}
            placeholder="Thai"
          />
        </Field>
        <Field label="Phone" className="sm:col-span-3">
          <Input type="tel" value={f.phone} onChange={set("phone")} />
        </Field>
        <Field label="Street address" className="sm:col-span-6">
          <Input
            required
            minLength={3}
            value={f.line1}
            onChange={set("line1")}
          />
        </Field>
        <Field label="City" className="sm:col-span-3">
          <Input required minLength={2} value={f.city} onChange={set("city")} />
        </Field>
        <Field label="State" className="sm:col-span-1">
          <Input
            required
            minLength={2}
            value={f.state}
            onChange={set("state")}
          />
        </Field>
        <Field label="ZIP" className="sm:col-span-2">
          <ZipInput value={f.postalCode} onChange={set("postalCode")} />
        </Field>
        <Field
          label="Owner or manager’s email"
          hint="They get the restaurant’s screens the first time they sign in with this address."
          className="sm:col-span-6"
        >
          <Input
            required
            type="email"
            value={f.staffEmail}
            onChange={set("staffEmail")}
          />
        </Field>
        {add.error ? (
          <div className="sm:col-span-6">
            <Notice tone="red">{errorText(add.error)}</Notice>
          </div>
        ) : null}
        <div className="flex justify-end gap-2 sm:col-span-6">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={add.isPending}>
            Add restaurant
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function InviteCourier({ onClose }: { onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [vehicle, setVehicle] = useState<Vehicle>("bike");
  const invite = useMutation(
    trpc.admin.inviteCourier.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() });
        onClose();
      },
    }),
  );
  return (
    <Modal title="Invite a driver" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          invite.mutate({ email, vehicle });
        }}
      >
        <Field
          label="Driver’s email"
          hint="They become a driver the first time they sign in to the phone app with this address."
        >
          <Input
            required
            type="email"
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="They deliver by">
          <select
            className={inputClass}
            value={vehicle}
            onChange={(e) => setVehicle(e.target.value as Vehicle)}
          >
            {(Object.keys(VEHICLE_LABEL) as Vehicle[]).map((v) => (
              <option key={v} value={v}>
                {VEHICLE_LABEL[v]}
              </option>
            ))}
          </select>
        </Field>
        {invite.error ? (
          <Notice tone="red">{errorText(invite.error)}</Notice>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={invite.isPending}>
            Invite
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function SetupView() {
  const trpc = useTRPC();
  const q = useQuery(trpc.admin.setup.queryOptions());
  const [dialog, setDialog] = useState<"restaurant" | "courier" | null>(null);
  if (q.isLoading || !q.data) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }
  const { coop, restaurants, couriers, courierInvites } = q.data;

  return (
    <div className="flex flex-col gap-6">
      <Settings coop={coop} />

      <Card>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold">Restaurants</h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDialog("restaurant")}
          >
            Add restaurant
          </Button>
        </div>
        <ul className="mt-3 flex flex-col divide-y">
          {restaurants.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center gap-3 py-3 text-sm"
            >
              <span className="min-w-40 flex-1 font-semibold">{r.name}</span>
              <span className="text-muted-foreground">
                {r.staffEmails.join(", ") ||
                  (r.pendingInvites.length > 0
                    ? `Invited: ${r.pendingInvites.join(", ")}`
                    : "No staff yet")}
              </span>
              {r.isOpen ? <Chip tone="green">Open</Chip> : <Chip>Closed</Chip>}
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold">Drivers</h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDialog("courier")}
          >
            Invite driver
          </Button>
        </div>
        <ul className="mt-3 flex flex-col divide-y">
          {couriers.map((c) => (
            <li
              key={c.userId}
              className="flex flex-wrap items-center gap-3 py-3 text-sm"
            >
              <span className="min-w-40 flex-1 font-semibold">{c.name}</span>
              <span className="text-muted-foreground">
                {VEHICLE_LABEL[c.vehicle]}
              </span>
              {c.activeOrderNumber ? (
                <Chip tone="green">On order #{c.activeOrderNumber}</Chip>
              ) : c.online ? (
                <Chip tone="green">Online</Chip>
              ) : (
                <Chip>Offline</Chip>
              )}
            </li>
          ))}
          {courierInvites.map((i) => (
            <li
              key={i.id}
              className="flex flex-wrap items-center gap-3 py-3 text-sm"
            >
              <span className="min-w-40 flex-1">{i.email}</span>
              <span className="text-muted-foreground">
                {i.vehicle ? VEHICLE_LABEL[i.vehicle] : ""}
              </span>
              <Chip tone="amber">Invited</Chip>
            </li>
          ))}
        </ul>
      </Card>

      {dialog === "restaurant" ? (
        <AddRestaurant onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "courier" ? (
        <InviteCourier onClose={() => setDialog(null)} />
      ) : null}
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
