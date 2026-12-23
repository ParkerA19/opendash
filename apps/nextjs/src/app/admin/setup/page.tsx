"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import {
  computeTotals,
  formatCents,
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
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Setup = RouterOutputs["admin"]["setup"];
type Vehicle = keyof typeof VEHICLE_LABEL;

function Fees({ coop }: { coop: Setup["coop"] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [percent, setPercent] = useState(String(coop.serviceFeeBps / 100));
  const [delivery, setDelivery] = useState(
    (coop.deliveryFeeCents / 100).toFixed(2),
  );
  const [paidBy, setPaidBy] = useState(coop.processingPaidBy);
  const save = useMutation(
    trpc.admin.updateFees.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() }),
    }),
  );
  const fees = {
    serviceFeeBps: Math.round(Number(percent) * 100) || 0,
    deliveryFeeCents: Math.round(Number(delivery) * 100) || 0,
  };
  const example = computeTotals({ subtotalCents: 2000, tipCents: 300, fees });
  const card = Math.round(example.totalCents * 0.029) + 30;

  return (
    <Card>
      <h2 className="text-lg font-bold">Fees</h2>
      <form
        className="mt-4 grid gap-4 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ ...fees, processingPaidBy: paidBy });
        }}
      >
        <Field label="Service fee, % of food">
          <Input
            required
            inputMode="decimal"
            value={percent}
            onChange={(e) => setPercent(e.target.value)}
          />
        </Field>
        <Field label="Delivery fee, dollars">
          <Input
            required
            inputMode="decimal"
            value={delivery}
            onChange={(e) => setDelivery(e.target.value)}
          />
        </Field>
        <Field label="Card fees are paid by">
          <select
            className={inputClass}
            value={paidBy}
            onChange={(e) => setPaidBy(e.target.value as typeof paidBy)}
          >
            <option value="coop">The co-op</option>
            <option value="restaurant">The restaurant</option>
          </select>
        </Field>
        <div className="bg-muted rounded-lg px-4 py-3 text-sm sm:col-span-3">
          On a $20.00 order with a $3.00 tip, the customer pays{" "}
          <strong>{formatCents(example.totalCents)}</strong>. The restaurant
          gets{" "}
          <strong>
            {formatCents(2000 - (paidBy === "restaurant" ? card : 0))}
          </strong>
          , the courier gets{" "}
          <strong>{formatCents(example.deliveryFeeCents + 300)}</strong>, the
          card processor about <strong>{formatCents(card)}</strong>, and the
          co-op keeps{" "}
          <strong>
            {formatCents(
              example.serviceFeeCents - (paidBy === "coop" ? card : 0),
            )}
          </strong>
          .
        </div>
        {save.error ? (
          <div className="sm:col-span-3">
            <Notice tone="red">{save.error.message}</Notice>
          </div>
        ) : null}
        <div className="flex items-center gap-3 sm:col-span-3">
          <Button type="submit" disabled={save.isPending}>
            Save fees
          </Button>
          {save.isSuccess ? (
            <span className="text-muted-foreground text-sm" role="status">
              Saved. New orders use these fees.
            </span>
          ) : null}
        </div>
      </form>
    </Card>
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
          <Input
            required
            minLength={3}
            value={f.postalCode}
            onChange={set("postalCode")}
          />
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
            <Notice tone="red">{add.error.message}</Notice>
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
    <Modal title="Invite a courier" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          invite.mutate({ email, vehicle });
        }}
      >
        <Field
          label="Courier’s email"
          hint="They become a courier the first time they sign in to the phone app with this address."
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
          <Notice tone="red">{invite.error.message}</Notice>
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
      <Fees coop={coop} />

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
          <h2 className="text-lg font-bold">Couriers</h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDialog("courier")}
          >
            Invite courier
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
              ) : c.state === "offline" ? (
                <Chip>Offline</Chip>
              ) : (
                <Chip tone="green">Online</Chip>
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
        <h1 className="mb-4 text-3xl font-bold">Co-op</h1>
        <AdminTabs />
        <SetupView />
      </Gate>
    </Page>
  );
}
