"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { errorText } from "@opendash/validators";

import { Gate, Page } from "~/components/header";
import { Waiting } from "~/components/load";
import {
  Button,
  Card,
  Confirm,
  Field,
  Input,
  Notice,
  Switch,
  ZipInput,
} from "~/components/ui";
import { useMyRestaurant } from "~/components/use-restaurant";
import { useTRPC } from "~/trpc/react";

type Profile = RouterOutputs["kitchen"]["profile"];

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function Details({ profile }: { profile: Profile }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [f, setF] = useState({
    name: profile.name,
    cuisine: profile.cuisine ?? "",
    description: profile.description ?? "",
    phone: profile.phone ?? "",
    prepMinutes: String(profile.prepMinutes),
    line1: profile.address.line1,
    line2: profile.address.line2 ?? "",
    city: profile.address.city,
    state: profile.address.state,
    postalCode: profile.address.postalCode,
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }));
  const [hours, setHours] = useState<([string, string] | null)[]>(
    profile.hours ?? WEEKDAYS.map(() => ["11:00", "21:00"]),
  );
  const save = useMutation(
    trpc.kitchen.updateProfile.mutationOptions({
      onSuccess: () => queryClient.invalidateQueries(),
    }),
  );

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({
          restaurantId: profile.id,
          name: f.name.trim(),
          cuisine: f.cuisine.trim() || undefined,
          description: f.description.trim() || undefined,
          phone: f.phone.trim() || undefined,
          prepMinutes: Number(f.prepMinutes),
          address: {
            line1: f.line1,
            line2: f.line2.trim() || undefined,
            city: f.city,
            state: f.state,
            postalCode: f.postalCode,
          },
          hours,
        });
      }}
    >
      <Card>
        <h2 className="text-lg font-bold">What customers see</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input
              required
              minLength={2}
              value={f.name}
              onChange={set("name")}
            />
          </Field>
          <Field label="Kind of food" optional>
            <Input value={f.cuisine} onChange={set("cuisine")} />
          </Field>
          <Field
            label="Short description"
            optional
            hint="One or two lines shown on your page."
            className="sm:col-span-2"
          >
            <Input
              maxLength={280}
              value={f.description}
              onChange={set("description")}
            />
          </Field>
          <Field
            label="Phone"
            optional
            hint="Customers see it, for questions about their food."
          >
            <Input type="tel" value={f.phone} onChange={set("phone")} />
          </Field>
          <Field
            label="Usual minutes to prepare an order"
            hint="Between 5 and 120."
          >
            <Input
              required
              type="number"
              min={5}
              max={120}
              value={f.prepMinutes}
              onChange={set("prepMinutes")}
            />
          </Field>
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-bold">Address</h2>
        {profile.address.approximate ? (
          <p className="text-muted-foreground mt-1 text-sm">
            Approximate location: we only know your ZIP code area on the map, so
            delivery distances are a rough guess. Saving this address in the
            phone app finds the exact spot.
          </p>
        ) : null}
        <div className="mt-4 grid gap-4 sm:grid-cols-6">
          <Field label="Street address" className="sm:col-span-4">
            <Input
              required
              minLength={3}
              value={f.line1}
              onChange={set("line1")}
            />
          </Field>
          <Field label="Suite or floor" optional className="sm:col-span-2">
            <Input value={f.line2} onChange={set("line2")} />
          </Field>
          <Field label="City" className="sm:col-span-3">
            <Input
              required
              minLength={2}
              value={f.city}
              onChange={set("city")}
            />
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
        </div>
      </Card>

      <Card>
        <h2 className="text-lg font-bold">Opening hours</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Outside these hours customers see you as closed. The switch on the
          Orders page still pauses orders at any time.
        </p>
        <ul className="mt-4 flex flex-col divide-y">
          {WEEKDAYS.map((day, i) => {
            const h = hours[i] ?? null;
            const setDay = (next: [string, string] | null) =>
              setHours((all) => all.map((x, j) => (j === i ? next : x)));
            return (
              <li
                key={day}
                className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 py-2"
              >
                <span className="w-28 text-sm font-medium max-sm:flex-1">
                  {day}
                </span>
                <Switch
                  label={`Open on ${day}`}
                  checked={!!h}
                  onChange={(on) => setDay(on ? ["11:00", "21:00"] : null)}
                />
                {h ? (
                  <span className="flex items-center gap-2 text-sm max-sm:w-full">
                    <Input
                      type="time"
                      required
                      aria-label={`${day} opens`}
                      className="w-32 max-sm:w-34"
                      value={h[0]}
                      onChange={(e) => setDay([e.target.value, h[1]])}
                    />
                    to
                    <Input
                      type="time"
                      required
                      aria-label={`${day} closes`}
                      className="w-32 max-sm:w-34"
                      value={h[1]}
                      onChange={(e) => setDay([h[0], e.target.value])}
                    />
                  </span>
                ) : (
                  <span className="text-muted-foreground text-sm">Closed</span>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      {save.error ? <Notice tone="red">{errorText(save.error)}</Notice> : null}
      <div className="flex items-center gap-3">
        <Button type="submit" size="lg" disabled={save.isPending}>
          Save restaurant page
        </Button>
        {save.isSuccess ? (
          <span className="text-muted-foreground text-sm" role="status">
            Saved. Customers see the changes straight away.
          </span>
        ) : null}
      </div>
    </form>
  );
}

function Staff({ profile }: { profile: Profile }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: trpc.kitchen.pathKey() });
  const [email, setEmail] = useState("");
  const invite = useMutation(
    trpc.kitchen.inviteStaff.mutationOptions({
      onSuccess: () => {
        setEmail("");
        void refresh();
      },
    }),
  );
  const remove = useMutation(
    trpc.kitchen.removeStaff.mutationOptions({
      onSuccess: async () => {
        await refresh();
        setRemoving(null);
      },
    }),
  );
  const [removing, setRemoving] = useState<Profile["staff"][number] | null>(
    null,
  );
  return (
    <Card>
      <h2 className="text-lg font-bold">Who can sign in</h2>
      <p className="text-muted-foreground mt-1 text-sm">
        Everyone here can take orders and change the menu. Only an owner can
        remove people.
      </p>
      <ul className="mt-3 flex flex-col divide-y">
        {profile.staff.map((s) => (
          <li key={s.userId} className="flex items-center gap-3 py-3 text-sm">
            <div className="flex-1">
              <p className="font-semibold">
                {s.name || s.email}
                {s.isMe ? " (you)" : ""}
              </p>
              <p className="text-muted-foreground">
                {s.role === "owner" ? "Owner, " : ""}
                {s.email}
              </p>
            </div>
            {!s.canRemove ? null : (
              <Button
                variant="danger"
                size="sm"
                aria-label={`Remove ${s.name || s.email}`}
                onClick={() => {
                  remove.reset();
                  setRemoving(s);
                }}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
        {profile.pendingInvites.map((i) => (
          <li key={i.id} className="py-3 text-sm">
            <p>{i.email}</p>
            <p className="text-muted-foreground">
              Invited. They get access the first time they sign in.
            </p>
          </li>
        ))}
      </ul>
      <form
        className="mt-3 flex max-w-md items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          invite.mutate({ restaurantId: profile.id, email: email.trim() });
        }}
      >
        <Field label="Invite someone by email" className="flex-1">
          <Input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Button type="submit" variant="ghost" disabled={invite.isPending}>
          Send invite
        </Button>
      </form>
      <p role="status" className="mt-2 text-sm empty:hidden">
        {invite.isSuccess
          ? `${invite.variables.email} is invited. Tell them to sign in with that address.`
          : ""}
      </p>
      {invite.error ? (
        <div className="mt-3">
          <Notice tone="red">{errorText(invite.error)}</Notice>
        </div>
      ) : null}
      {removing ? (
        <Confirm
          title={`Remove ${removing.name || removing.email}?`}
          confirm="Remove from restaurant"
          keep="Keep them"
          pending={remove.isPending}
          error={remove.error}
          onConfirm={() =>
            remove.mutate({
              restaurantId: profile.id,
              userId: removing.userId,
            })
          }
          onClose={() => setRemoving(null)}
        >
          <p>
            They can no longer see orders or change the menu. You can invite
            them again later.
          </p>
        </Confirm>
      ) : null}
    </Card>
  );
}

function Restaurant({ restaurantId }: { restaurantId: string }) {
  const trpc = useTRPC();
  const profile = useQuery(trpc.kitchen.profile.queryOptions({ restaurantId }));
  if (!profile.data) {
    return <Waiting query={profile} what="your restaurant" />;
  }
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold">Your restaurant</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Delivered by {profile.data.operatorName}.
        </p>
      </div>
      <Details profile={profile.data} />
      <Staff profile={profile.data} />
      <Card>
        <h2 className="text-lg font-bold">Payouts</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Test payments are on, so no money moves yet. Adding a bank account for
          payouts arrives with real payments.
        </p>
      </Card>
    </div>
  );
}

function Mine() {
  const restaurant = useMyRestaurant();
  return restaurant ? <Restaurant restaurantId={restaurant.id} /> : null;
}

export default function KitchenRestaurantPage() {
  return (
    <Page className="max-w-3xl">
      <Gate need="staff">
        <Mine />
      </Gate>
    </Page>
  );
}
