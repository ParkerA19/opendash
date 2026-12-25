"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { errorText, ratingText, VEHICLE_LABEL } from "@opendash/validators";

import { useTRPC } from "~/trpc/react";
import { ago } from "./format";
import {
  Button,
  Card,
  Chip,
  Confirm,
  Field,
  Input,
  inputClass,
  Modal,
  Notice,
  ZipInput,
} from "./ui";

type Setup = RouterOutputs["admin"]["setup"];
type Vehicle = keyof typeof VEHICLE_LABEL;
type Invite = Setup["operatorInvites"][number];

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
            data-autofocus
            value={f.name}
            onChange={set("name")}
          />
        </Field>
        <Field label="Kind of food" optional className="sm:col-span-3">
          <Input
            value={f.cuisine}
            onChange={set("cuisine")}
            placeholder="Thai"
          />
        </Field>
        <Field label="Phone" optional className="sm:col-span-3">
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
            data-autofocus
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

function InviteOperator({ onClose }: { onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const invite = useMutation(
    trpc.admin.inviteOperator.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() });
        onClose();
      },
    }),
  );
  return (
    <Modal title="Add an operator" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          invite.mutate({ email });
        }}
      >
        <p className="text-sm">
          An operator can do everything you can: manage orders, refunds, money,
          restaurants and drivers.
        </p>
        <Field
          label="Their email"
          hint="No email is sent. Tell them to sign in on this website with this address."
        >
          <Input
            required
            type="email"
            data-autofocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        {invite.error ? (
          <Notice tone="red">{errorText(invite.error)}</Notice>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={invite.isPending}>
            Add operator
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** An invite nobody has used yet, with what can be done about it. */
function InviteRow({
  invite,
  detail,
  onRevoke,
}: {
  invite: Invite;
  detail?: string;
  onRevoke: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const renew = useMutation(
    trpc.admin.renewInvite.mutationOptions({
      onSettled: () =>
        queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() }),
    }),
  );
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm">
      <div className="min-w-48 flex-1">
        <p className="font-medium">{invite.email}</p>
        <p className="text-muted-foreground">
          {[detail, `Invited ${ago(invite.sentAt)}`].filter(Boolean).join(", ")}
        </p>
        <p role="status">
          {renew.isSuccess
            ? "Invite is active. Tell them to sign in with this email."
            : ""}
        </p>
        {renew.error ? (
          <p role="alert" className="text-destructive">
            {errorText(renew.error)}
          </p>
        ) : null}
      </div>
      <Chip tone="amber">Hasn’t signed in yet</Chip>
      <Button
        variant="ghost"
        size="sm"
        disabled={renew.isPending}
        aria-label={`Renew the invite for ${invite.email}`}
        onClick={() => renew.mutate({ inviteId: invite.id })}
      >
        Renew invite
      </Button>
      <Button
        variant="danger"
        size="sm"
        aria-label={`Take back the invite for ${invite.email}`}
        onClick={onRevoke}
      >
        Take back
      </Button>
    </div>
  );
}

type Asking =
  | { kind: "suspend"; driver: Setup["couriers"][number] }
  | { kind: "reinstate"; driver: Setup["couriers"][number] }
  | {
      kind: "pause" | "unpause" | "remove";
      restaurant: Setup["restaurants"][number];
    }
  | { kind: "revoke"; invite: Invite }
  | { kind: "operator"; operator: Setup["operators"][number] };

/** Asks once more before a change that affects someone's work. */
function Ask({ asking, onClose }: { asking: Asking; onClose: () => void }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() });
  const options = {
    onSuccess: async () => {
      await refresh();
      onClose();
    },
    // The row may have changed underneath, so show how it stands now.
    onError: () => void refresh(),
  };
  const suspend = useMutation(
    trpc.admin.setDriverSuspended.mutationOptions(options),
  );
  const pause = useMutation(
    trpc.admin.setRestaurantPaused.mutationOptions(options),
  );
  const remove = useMutation(
    trpc.admin.removeRestaurant.mutationOptions(options),
  );
  const revoke = useMutation(trpc.admin.revokeInvite.mutationOptions(options));
  const removeOperator = useMutation(
    trpc.admin.removeOperator.mutationOptions(options),
  );
  const all = [suspend, pause, remove, revoke, removeOperator];
  const shared = {
    pending: all.some((m) => m.isPending),
    error: all.find((m) => m.error)?.error,
    onClose,
  };

  if (asking.kind === "suspend" || asking.kind === "reinstate") {
    const { userId, name, activeOrderNumber } = asking.driver;
    const suspended = asking.kind === "suspend";
    return (
      <Confirm
        {...shared}
        title={suspended ? `Suspend ${name}?` : `Reinstate ${name}?`}
        confirm={suspended ? `Suspend ${name}` : `Reinstate ${name}`}
        keep={suspended ? `Keep ${name} active` : `Keep ${name} suspended`}
        danger={suspended}
        onConfirm={() => suspend.mutate({ userId, suspended })}
      >
        {suspended ? (
          <>
            <p>
              They go offline now, get no more deliveries, and can’t go online
              again until you reinstate them. The app tells them their account
              is paused.
            </p>
            <p>
              {activeOrderNumber
                ? `They can still finish order #${activeOrderNumber}, which they are on now. `
                : ""}
              They keep everything they earned and can still see it.
            </p>
          </>
        ) : (
          <p>They can go online and get deliveries again.</p>
        )}
      </Confirm>
    );
  }
  if (asking.kind === "revoke") {
    return (
      <Confirm
        {...shared}
        title="Take back this invite?"
        confirm="Take back invite"
        keep="Keep invite"
        onConfirm={() => revoke.mutate({ inviteId: asking.invite.id })}
      >
        <p>
          {asking.invite.email} can still sign in, but only as a customer. You
          can invite them again later.
        </p>
      </Confirm>
    );
  }
  if (asking.kind === "operator") {
    const { userId, name } = asking.operator;
    return (
      <Confirm
        {...shared}
        title={`Remove ${name} as an operator?`}
        confirm={`Remove ${name}`}
        keep={`Keep ${name}`}
        onConfirm={() => removeOperator.mutate({ userId })}
      >
        <p>
          They lose these operator pages right away. Their account stays, and
          you can add them again later.
        </p>
      </Confirm>
    );
  }
  const { id: restaurantId, name, openOrders } = asking.restaurant;
  if (asking.kind === "remove") {
    return (
      <Confirm
        {...shared}
        title={`Remove ${name}?`}
        confirm={`Remove ${name}`}
        keep={`Keep ${name}`}
        onConfirm={() => remove.mutate({ restaurantId })}
      >
        <p>
          Customers no longer see it, and its staff lose their restaurant
          screens. This can’t be undone here.
        </p>
        <p>
          Past orders and money records stay, including anything you still owe
          them.
        </p>
      </Confirm>
    );
  }
  const paused = asking.kind === "pause";
  return (
    <Confirm
      {...shared}
      title={paused ? `Pause ${name}?` : `Unpause ${name}?`}
      confirm={paused ? `Pause ${name}` : `Unpause ${name}`}
      keep={paused ? "Keep taking orders" : "Keep it paused"}
      danger={paused}
      onConfirm={() => pause.mutate({ restaurantId, paused })}
    >
      {paused ? (
        <p>
          Customers see “Temporarily unavailable” and can’t order. The
          restaurant is told that OpenDash paused it.
          {openOrders > 0
            ? ` Its ${openOrders === 1 ? "open order carries" : `${openOrders} open orders carry`} on as usual.`
            : ""}
        </p>
      ) : (
        <p>
          Customers can order again whenever the restaurant is open and taking
          orders.
        </p>
      )}
    </Confirm>
  );
}

function SectionHead({
  title,
  action,
  onAction,
}: {
  title: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-lg font-bold">{title}</h2>
      <Button variant="ghost" size="sm" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}

const rowClass = "flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm";

/** Restaurants, drivers and operators, with everything done to them. */
export function People({ setup }: { setup: Setup }) {
  const [dialog, setDialog] = useState<
    "restaurant" | "courier" | "operator" | null
  >(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const close = () => setDialog(null);

  return (
    <>
      <Card>
        <SectionHead
          title="Restaurants"
          action="Add restaurant"
          onAction={() => setDialog("restaurant")}
        />
        <ul className="mt-3 flex flex-col divide-y">
          {setup.restaurants.length === 0 ? (
            <li className="text-muted-foreground py-3 text-sm">
              No restaurants yet.
            </li>
          ) : null}
          {setup.restaurants.map((r) => (
            <li key={r.id}>
              <div className={rowClass}>
                <div className="min-w-48 flex-1">
                  <p className="font-semibold">{r.name}</p>
                  <p className="text-muted-foreground">
                    {r.staffEmails.join(", ") || "No staff yet"}
                  </p>
                  <p className="text-muted-foreground">
                    Food: {ratingText(r.rating)}
                    {r.openOrders > 0
                      ? `. ${r.openOrders} open ${r.openOrders === 1 ? "order" : "orders"}`
                      : ""}
                  </p>
                </div>
                {r.paused ? (
                  <Chip tone="amber">Paused by you</Chip>
                ) : r.isOpen ? (
                  <Chip tone="green">Open</Chip>
                ) : (
                  <Chip>Closed</Chip>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`${r.paused ? "Unpause" : "Pause"} ${r.name}`}
                  onClick={() =>
                    setAsking({
                      kind: r.paused ? "unpause" : "pause",
                      restaurant: r,
                    })
                  }
                >
                  {r.paused ? "Unpause" : "Pause"}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  aria-label={`Remove ${r.name}`}
                  onClick={() => setAsking({ kind: "remove", restaurant: r })}
                >
                  Remove
                </Button>
              </div>
              {r.pendingInvites.length > 0 ? (
                <div className="ml-4 border-l pl-4">
                  {r.pendingInvites.map((i) => (
                    <InviteRow
                      key={i.id}
                      invite={i}
                      onRevoke={() => setAsking({ kind: "revoke", invite: i })}
                    />
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <SectionHead
          title="Drivers"
          action="Invite driver"
          onAction={() => setDialog("courier")}
        />
        <ul className="mt-3 flex flex-col divide-y">
          {setup.couriers.length + setup.courierInvites.length === 0 ? (
            <li className="text-muted-foreground py-3 text-sm">
              No drivers yet.
            </li>
          ) : null}
          {setup.couriers.map((c) => (
            <li key={c.userId} className={rowClass}>
              <div className="min-w-48 flex-1">
                <p className="font-semibold">{c.name}</p>
                <p className="text-muted-foreground">
                  {VEHICLE_LABEL[c.vehicle]},{" "}
                  {c.delivered === 1
                    ? "1 delivery completed."
                    : `${c.delivered} deliveries completed.`}{" "}
                  {c.lastSeenAt
                    ? `Last seen ${ago(c.lastSeenAt)}`
                    : "Never been online"}
                </p>
                <p className="text-muted-foreground">
                  Delivery: {ratingText(c.rating)}
                </p>
              </div>
              {c.activeOrderNumber && c.activeOrderId ? (
                <Link
                  href={`/admin/orders/${c.activeOrderId}`}
                  className="font-semibold underline"
                >
                  On order #{c.activeOrderNumber}
                </Link>
              ) : null}
              {c.suspended ? (
                <Chip tone="red">Suspended</Chip>
              ) : c.activeOrderNumber ? (
                <Chip tone="green">Delivering</Chip>
              ) : c.online ? (
                <Chip tone="green">Online</Chip>
              ) : (
                <Chip>Offline</Chip>
              )}
              <Button
                variant={c.suspended ? "ghost" : "danger"}
                size="sm"
                aria-label={`${c.suspended ? "Reinstate" : "Suspend"} ${c.name}`}
                onClick={() =>
                  setAsking({
                    kind: c.suspended ? "reinstate" : "suspend",
                    driver: c,
                  })
                }
              >
                {c.suspended ? "Reinstate" : "Suspend"}
              </Button>
            </li>
          ))}
          {setup.courierInvites.map((i) => (
            <li key={i.id}>
              <InviteRow
                invite={i}
                detail={i.vehicle ? VEHICLE_LABEL[i.vehicle] : undefined}
                onRevoke={() => setAsking({ kind: "revoke", invite: i })}
              />
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <SectionHead
          title="Operators"
          action="Add operator"
          onAction={() => setDialog("operator")}
        />
        <ul className="mt-3 flex flex-col divide-y">
          {setup.operators.map((o) => (
            <li key={o.userId} className={rowClass}>
              <div className="min-w-48 flex-1">
                <p className="font-semibold">{o.name}</p>
                <p className="text-muted-foreground">{o.email}</p>
              </div>
              {o.isMe ? (
                <Chip>You</Chip>
              ) : (
                <Button
                  variant="danger"
                  size="sm"
                  aria-label={`Remove ${o.name}`}
                  onClick={() => setAsking({ kind: "operator", operator: o })}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
          {setup.operatorInvites.map((i) => (
            <li key={i.id}>
              <InviteRow
                invite={i}
                onRevoke={() => setAsking({ kind: "revoke", invite: i })}
              />
            </li>
          ))}
        </ul>
      </Card>

      {dialog === "restaurant" ? <AddRestaurant onClose={close} /> : null}
      {dialog === "courier" ? <InviteCourier onClose={close} /> : null}
      {dialog === "operator" ? <InviteOperator onClose={close} /> : null}
      {asking ? <Ask asking={asking} onClose={() => setAsking(null)} /> : null}
    </>
  );
}
