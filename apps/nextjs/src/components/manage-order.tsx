"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { errorText, formatCents } from "@opendash/validators";

import { useTRPC } from "~/trpc/react";
import { TripMap } from "./trip-map";
import { Button, Confirm, Field, Input, inputClass, Modal, Notice } from "./ui";

type Row = RouterOutputs["admin"]["overview"]["orders"][number];

/** Whether an order is still under way and can be managed. */
export function isLive(status: string) {
  return ["placed", "accepted", "ready", "picked_up"].includes(status);
}

/** What the operator can do about an order that is still under way. */
export function ManageOrder({
  order,
  onClose,
}: {
  order: Row;
  onClose: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const setup = useQuery(trpc.admin.setup.queryOptions());
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: trpc.admin.pathKey() });
    onClose();
  };
  const assign = useMutation(
    trpc.admin.assignCourier.mutationOptions({ onSuccess: done }),
  );
  const cancel = useMutation(
    trpc.admin.cancelOrder.mutationOptions({ onSuccess: done }),
  );
  const [courier, setCourier] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const free =
    setup.data?.couriers.filter((c) => !c.activeOrderNumber && !c.suspended) ??
    [];
  const canAssign =
    order.delivery &&
    (order.delivery.status === "open" || order.delivery.status === "claimed");
  const delivered = useMutation(
    trpc.admin.markDelivered.mutationOptions({ onSuccess: done }),
  );
  const fail = useMutation(
    trpc.admin.failDelivery.mutationOptions({ onSuccess: done }),
  );
  const pickedUp = order.status === "picked_up";
  const driver = order.delivery?.courierName ?? "The driver";
  const stopError = cancel.error ?? fail.error;
  const stops = [
    { ...order.pickup, letter: "R" },
    { ...order.dropoff, letter: "H" },
  ].flatMap(({ lat, lng, letter }) =>
    lat != null && lng != null ? [{ lat, lng, letter }] : [],
  );

  if (confirming) {
    return (
      <Confirm
        title={`Mark order #${order.number} as delivered?`}
        confirm="Mark delivered"
        keep="Not yet"
        danger={false}
        pending={delivered.isPending}
        error={delivered.error}
        onConfirm={() => delivered.mutate({ orderId: order.id })}
        onClose={() => setConfirming(false)}
      >
        <p>
          {order.customerName}’s card is charged and {driver} is paid. This
          can’t be undone.
        </p>
      </Confirm>
    );
  }

  return (
    <Modal title={`Order #${order.number}`} onClose={onClose}>
      <div className="flex flex-col gap-6">
        <p className="text-muted-foreground text-sm">
          {order.restaurantName} to {order.customerName},{" "}
          {formatCents(order.totalCents)}
        </p>
        {stops.length === 2 ? (
          <TripMap
            stops={stops}
            label={`Map with ${order.restaurantName}, marked R, and ${order.customerName}’s address, marked H.`}
            approximate={order.pickup.approximate || order.dropoff.approximate}
          />
        ) : null}

        {canAssign && order.delivery ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (order.delivery) {
                assign.mutate({
                  deliveryId: order.delivery.id,
                  courierUserId: courier,
                });
              }
            }}
          >
            <Field
              label={
                order.delivery.courierName
                  ? "Give to another driver"
                  : "Assign a driver"
              }
              hint="Only drivers who are not on a delivery are listed."
            >
              <select
                required
                className={inputClass}
                value={courier}
                onChange={(e) => setCourier(e.target.value)}
              >
                <option value="">Choose a driver</option>
                {free.map((c) => (
                  <option key={c.userId} value={c.userId}>
                    {c.name} ({c.online ? "online" : "offline"})
                  </option>
                ))}
              </select>
            </Field>
            {setup.isError ? (
              <Notice tone="red">
                The list of drivers couldn’t be loaded. {errorText(setup.error)}
              </Notice>
            ) : setup.data && free.length === 0 ? (
              <p className="text-sm">No driver is free right now.</p>
            ) : null}
            {assign.error ? (
              <Notice tone="red">{errorText(assign.error)}</Notice>
            ) : null}
            <Button type="submit" disabled={assign.isPending || !courier}>
              Assign driver
            </Button>
          </form>
        ) : null}

        {pickedUp ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm">
              {driver} has the food
              {order.delivery?.courierPhone
                ? `. Their number is ${order.delivery.courierPhone}`
                : ""}
              . If it arrived but they couldn’t mark it, do it for them. The
              customer is then charged and {driver} is paid as usual.
            </p>
            <Button
              disabled={delivered.isPending}
              onClick={() => setConfirming(true)}
            >
              Mark delivered
            </Button>
          </div>
        ) : null}

        <form
          className="flex flex-col gap-3 border-t pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (pickedUp) fail.mutate({ orderId: order.id, reason });
            else cancel.mutate({ orderId: order.id, reason });
          }}
        >
          <Field
            label={
              pickedUp
                ? "The food won’t arrive? Say why"
                : "Cancel this order? Say why"
            }
            hint={
              pickedUp
                ? "The customer is refunded in full and sees this reason. OpenDash still pays the driver for the trip and the restaurant for the food."
                : "The customer is refunded in full and sees this reason."
            }
          >
            <Input
              required
              minLength={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          {stopError ? (
            <Notice tone="red">{errorText(stopError)}</Notice>
          ) : null}
          <Button
            type="submit"
            variant="danger"
            disabled={cancel.isPending || fail.isPending}
          >
            {pickedUp ? "Mark as not delivered" : "Cancel order"} and refund{" "}
            {formatCents(order.totalCents)}
          </Button>
        </form>
      </div>
    </Modal>
  );
}
