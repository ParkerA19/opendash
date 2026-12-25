"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { errorText } from "@opendash/validators";

import { setExperience } from "~/components/experience";
import { Gate, Page } from "~/components/header";
import { Waiting } from "~/components/load";
import {
  Button,
  Card,
  Confirm,
  Field,
  Input,
  Modal,
  Notice,
  ZipInput,
} from "~/components/ui";
import { useTRPC } from "~/trpc/react";

type Me = NonNullable<RouterOutputs["me"]["get"]>;
type Address = RouterOutputs["me"]["addresses"][number];

function Profile({ me }: { me: Me }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [name, setName] = useState(me.name);
  const [phone, setPhone] = useState(me.phone ?? "");
  const save = useMutation(
    trpc.me.updateProfile.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: trpc.me.pathKey() }),
    }),
  );
  return (
    <Card>
      <h2 className="text-lg font-bold">Your details</h2>
      <form
        className="mt-4 grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ name, phone: phone.trim() || undefined });
        }}
      >
        <Field label="Name">
          <Input
            required
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Phone" optional hint="So your driver can reach you.">
          <Input
            type="tel"
            minLength={7}
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <p className="text-muted-foreground text-sm sm:col-span-2">
          You sign in as {me.email}.
        </p>
        {save.error ? (
          <div className="sm:col-span-2">
            <Notice tone="red">{errorText(save.error)}</Notice>
          </div>
        ) : null}
        <div className="flex items-center gap-3 sm:col-span-2">
          <Button type="submit" disabled={save.isPending}>
            Save details
          </Button>
          {save.isSuccess ? (
            <span className="text-muted-foreground text-sm" role="status">
              Saved.
            </span>
          ) : null}
        </div>
      </form>
    </Card>
  );
}

function AddressForm({
  address,
  onDone,
}: {
  address: Address | null;
  onDone: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [f, setF] = useState({
    label: address?.label ?? "",
    line1: address?.line1 ?? "",
    line2: address?.line2 ?? "",
    city: address?.city ?? "",
    state: address?.state ?? "",
    postalCode: address?.postalCode ?? "",
    notes: address?.notes ?? "",
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }));
  const save = useMutation(
    trpc.me.saveAddress.mutationOptions({
      onSuccess: async () => {
        // Which restaurants are close enough may have changed.
        void queryClient.invalidateQueries({
          queryKey: trpc.restaurant.list.queryKey(),
        });
        await queryClient.invalidateQueries({ queryKey: trpc.me.pathKey() });
        onDone();
      },
    }),
  );
  return (
    <Modal title={address ? "Edit address" : "Add an address"} onClose={onDone}>
      <form
        className="grid gap-4 sm:grid-cols-6"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            id: address?.id,
            label: f.label.trim() || undefined,
            line1: f.line1,
            line2: f.line2.trim() || undefined,
            city: f.city,
            state: f.state,
            postalCode: f.postalCode,
            notes: f.notes.trim() || undefined,
          });
        }}
      >
        <Field label="Name for this address" optional className="sm:col-span-6">
          <Input
            maxLength={30}
            placeholder="Home"
            data-autofocus
            value={f.label}
            onChange={set("label")}
          />
        </Field>
        <Field label="Street address" className="sm:col-span-4">
          <Input
            required
            minLength={3}
            autoComplete="address-line1"
            value={f.line1}
            onChange={set("line1")}
          />
        </Field>
        <Field label="Apt or unit" optional className="sm:col-span-2">
          <Input
            autoComplete="address-line2"
            value={f.line2}
            onChange={set("line2")}
          />
        </Field>
        <Field label="City" className="sm:col-span-3">
          <Input
            required
            minLength={2}
            autoComplete="address-level2"
            value={f.city}
            onChange={set("city")}
          />
        </Field>
        <Field label="State" className="sm:col-span-1">
          <Input
            required
            minLength={2}
            autoComplete="address-level1"
            value={f.state}
            onChange={set("state")}
          />
        </Field>
        <Field label="ZIP" className="sm:col-span-2">
          <ZipInput value={f.postalCode} onChange={set("postalCode")} />
        </Field>
        <Field label="Note for the driver" optional className="sm:col-span-6">
          <Input maxLength={240} value={f.notes} onChange={set("notes")} />
        </Field>
        {save.error ? (
          <div className="sm:col-span-6">
            <Notice tone="red">{errorText(save.error)}</Notice>
          </div>
        ) : null}
        <div className="flex justify-end gap-2 sm:col-span-6">
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Save address
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Addresses() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const list = useQuery(trpc.me.addresses.queryOptions());
  const remove = useMutation(
    trpc.me.deleteAddress.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: trpc.me.pathKey() });
        setRemoving(null);
      },
    }),
  );
  const [removing, setRemoving] = useState<Address | null>(null);
  const [editing, setEditing] = useState<Address | "new" | null>(null);
  return (
    <Card>
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Saved addresses</h2>
        <Button variant="ghost" size="sm" onClick={() => setEditing("new")}>
          Add address
        </Button>
      </div>
      {!list.data ? (
        <div className="mt-3">
          <Waiting query={list} what="your addresses" />
        </div>
      ) : list.data.length === 0 ? (
        <p className="text-muted-foreground mt-3 text-sm">
          Addresses you deliver to are saved here for next time.
        </p>
      ) : (
        <ul className="mt-2 flex flex-col divide-y">
          {list.data.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center justify-end gap-x-1 py-3 text-sm"
            >
              <div className="min-w-56 flex-1">
                <p className="font-semibold">{a.label ?? a.line1}</p>
                <p className="text-muted-foreground">
                  {[a.line1, a.line2, a.city, `${a.state} ${a.postalCode}`]
                    .filter(Boolean)
                    .join(", ")}
                </p>
                {a.approximate ? (
                  <p className="text-muted-foreground text-xs">
                    Approximate location, from the ZIP code
                  </p>
                ) : null}
              </div>
              <div className="flex gap-1">
                <Button
                  variant="quiet"
                  size="sm"
                  aria-label={`Edit ${a.label ?? a.line1}`}
                  onClick={() => setEditing(a)}
                >
                  Edit
                </Button>
                <Button
                  variant="quiet"
                  size="sm"
                  aria-label={`Remove ${a.label ?? a.line1}`}
                  onClick={() => {
                    remove.reset();
                    setRemoving(a);
                  }}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <AddressForm
          address={editing === "new" ? null : editing}
          onDone={() => setEditing(null)}
        />
      ) : null}
      {removing ? (
        <Confirm
          title={`Remove ${removing.label ?? removing.line1}?`}
          confirm="Remove address"
          keep="Keep address"
          pending={remove.isPending}
          error={remove.error}
          onConfirm={() => remove.mutate({ id: removing.id })}
          onClose={() => setRemoving(null)}
        >
          <p>
            Checkout won’t offer it any more. Past orders are not affected, and
            you can add it again later.
          </p>
        </Confirm>
      ) : null}
    </Card>
  );
}

function DeleteAccount() {
  const trpc = useTRPC();
  const router = useRouter();
  const queryClient = useQueryClient();
  const remove = useMutation(
    trpc.me.deleteAccount.mutationOptions({
      onSuccess: async () => {
        setExperience(null);
        await queryClient.invalidateQueries();
        router.push("/");
      },
    }),
  );
  const [asking, setAsking] = useState(false);
  return (
    <Card>
      <h2 className="text-lg font-bold">Delete your account</h2>
      <p className="text-muted-foreground mt-1 text-sm">
        Your name, email, phone and saved addresses are removed. Past orders
        stay in the restaurant’s and driver’s records without your details. This
        cannot be undone.
      </p>
      <Button
        variant="danger"
        className="mt-4"
        onClick={() => {
          remove.reset();
          setAsking(true);
        }}
      >
        Delete account
      </Button>
      {asking ? (
        <Confirm
          title="Delete your account for good?"
          confirm="Delete my account"
          keep="Keep my account"
          pending={remove.isPending}
          error={remove.error}
          onConfirm={() => remove.mutate()}
          onClose={() => setAsking(false)}
        >
          <p>
            Your details and saved addresses are removed and you are signed out.
            This can’t be undone.
          </p>
        </Confirm>
      ) : null}
    </Card>
  );
}

function Account() {
  const trpc = useTRPC();
  const me = useQuery(trpc.me.get.queryOptions());
  if (!me.data) return null;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-bold">Your account</h1>
      <Profile me={me.data} />
      <Addresses />
      <Card>
        <h2 className="text-lg font-bold">Payment</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Test payments are on, so no card is needed yet. Saved cards arrive
          with real payments.
        </p>
      </Card>
      <DeleteAccount />
    </div>
  );
}

export default function AccountPage() {
  return (
    <Page className="max-w-3xl">
      <Gate need="signed-in">
        <Account />
      </Gate>
    </Page>
  );
}
