"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";
import {
  chime,
  turnSoundOff,
  turnSoundOn,
  useNewIds,
  useSoundState,
  useTabTitle,
} from "./alerts";
import { Button } from "./ui";

/** The live orders board, kept up to date even while the tab is hidden. */
export function useKitchenBoard(restaurantId: string) {
  const trpc = useTRPC();
  return useQuery(
    trpc.kitchen.board.queryOptions(
      { restaurantId },
      {
        refetchInterval: 4000,
        refetchIntervalInBackground: true,
        // The next round is the retry. A retry of its own would wait for the
        // tab to be looked at again, and stop the rounds until then.
        retry: false,
      },
    ),
  );
}

function useNewOrders(restaurantId: string) {
  return useKitchenBoard(restaurantId).data?.orders.filter(
    (o) => o.status === "placed",
  );
}

/**
 * Watches for new orders on every restaurant page: the chime, the tab title
 * and a line for screen readers. Lives in the header.
 */
export function NewOrderAlerts({ restaurantId }: { restaurantId: string }) {
  const placed = useNewOrders(restaurantId);
  const waiting = placed?.length ?? 0;
  // Following the sound here lets a click on any page wake it after a reload.
  useSoundState();
  const [said, setSaid] = useState("");
  useNewIds(
    placed?.map((o) => o.id),
    (fresh) => {
      chime();
      setSaid(
        (placed ?? [])
          .filter((o) => fresh.includes(o.id))
          .map((o) => `New order, number ${o.number}, ${o.customerFirstName}.`)
          .join(" "),
      );
    },
  );
  useTabTitle(
    waiting > 0
      ? `(${waiting}) New ${waiting === 1 ? "order" : "orders"}`
      : null,
  );
  return (
    <p aria-live="assertive" className="sr-only">
      {said}
    </p>
  );
}

/** How many orders wait for an answer, shown next to "Orders". */
export function NewOrderCount({ restaurantId }: { restaurantId: string }) {
  const waiting = useNewOrders(restaurantId)?.length ?? 0;
  if (waiting === 0) return null;
  return (
    <span className="bg-destructive ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-bold text-white tabular-nums">
      {waiting}
      <span className="sr-only"> new</span>
    </span>
  );
}

/** Says whether new orders can be heard, and turns the sound on or off. */
export function SoundControl() {
  const sound = useSoundState();
  // Each button has its own key: waking the sound can swap one for another in
  // the middle of a click, and that click must not land on the new one.
  if (sound === "off") {
    return (
      <Button key="off" variant="ghost" onClick={() => void turnSoundOn()}>
        Turn on sound for new orders
      </Button>
    );
  }
  if (sound === "blocked") {
    return (
      <Button
        key="blocked"
        variant="ghost"
        className="bg-warn text-warn-foreground hover:bg-warn"
        onClick={() => void turnSoundOn()}
      >
        Sound is paused. Click to turn it back on
      </Button>
    );
  }
  return (
    <div
      key="on"
      className="border-input-border flex h-11 items-center gap-1 rounded-lg border pl-3"
    >
      <span className="text-sm font-medium">Sound is on</span>
      <Button
        variant="quiet"
        size="sm"
        aria-label="Turn off sound for new orders"
        onClick={turnSoundOff}
      >
        Turn off
      </Button>
    </div>
  );
}
