"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import type { Thumb } from "@opendash/validators";
import { cn } from "@opendash/ui";
import { errorText, THUMB_LABEL } from "@opendash/validators";

import { useTRPC } from "~/trpc/react";
import { Button, Card, Input } from "./ui";

type Order = RouterOutputs["order"]["byId"];
type About = "food" | "delivery";

const QUESTION = {
  food: "How was the food?",
  delivery: "How was the delivery?",
} as const;

function Question({
  order,
  about,
  onReport,
}: {
  order: Order;
  about: About;
  onReport: () => void;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const saved = order.rating?.[about] ?? null;
  const savedNote =
    (about === "food" ? order.rating?.foodNote : order.rating?.deliveryNote) ??
    "";
  const [note, setNote] = useState(savedNote);
  const rate = useMutation(
    trpc.order.rate.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({ queryKey: trpc.order.pathKey() }),
    }),
  );
  const chosen = rate.isPending ? rate.variables.thumb : saved;

  return (
    <fieldset>
      <legend className="font-semibold">{QUESTION[about]}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {(["up", "down"] as Thumb[]).map((thumb) => {
          const on = chosen === thumb;
          return (
            <button
              key={thumb}
              type="button"
              aria-pressed={on}
              disabled={rate.isPending}
              onClick={() => rate.mutate({ orderId: order.id, about, thumb })}
              className={cn(
                "flex h-11 items-center gap-2 rounded-lg border-2 px-4 text-sm font-semibold",
                on
                  ? "border-primary bg-accent text-accent-foreground"
                  : "hover:bg-muted",
              )}
            >
              <span aria-hidden>{thumb === "up" ? "👍" : "👎"}</span>
              {THUMB_LABEL[thumb]}
              {on ? <span aria-hidden>✓</span> : null}
            </button>
          );
        })}
      </div>
      {chosen ? (
        <form
          className="mt-3 flex max-w-lg gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            rate.mutate({ orderId: order.id, about, thumb: chosen, note });
          }}
        >
          <Input
            aria-label={`Add a note about the ${about}, optional`}
            placeholder="Add a note (optional)"
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button
            type="submit"
            variant="ghost"
            disabled={rate.isPending || note.trim() === savedNote}
          >
            Save note
          </Button>
        </form>
      ) : null}
      {chosen === "down" && order.canReportProblem ? (
        <p className="mt-2 text-sm">
          Was something wrong with your order?{" "}
          <button
            type="button"
            className="text-primary font-semibold underline"
            onClick={onReport}
          >
            Report a problem
          </button>{" "}
          and OpenDash will look at it.
        </p>
      ) : null}
      <p role="status" className="text-muted-foreground mt-1 text-sm">
        {rate.isSuccess ? "Thanks, saved." : ""}
      </p>
      {rate.error ? (
        <p role="alert" className="text-destructive mt-1 text-sm">
          {errorText(rate.error)}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Two optional questions after delivery. Answers can change for 48 hours. */
export function RateOrder({
  order,
  onReport,
}: {
  order: Order;
  onReport: () => void;
}) {
  if (!order.canRate) {
    const given = (["food", "delivery"] as const).flatMap((about) => {
      const thumb = order.rating?.[about];
      return thumb ? [`${QUESTION[about]} ${THUMB_LABEL[thumb]}.`] : [];
    });
    if (given.length === 0) return null;
    return (
      <Card>
        <h2 className="text-lg font-bold">Your rating</h2>
        <p className="mt-1 text-sm">{given.join(" ")}</p>
      </Card>
    );
  }
  return (
    <Card>
      <h2 className="text-lg font-bold">How did it go?</h2>
      <p className="text-muted-foreground mt-1 text-sm">
        Optional. You can change your answers for 48 hours. The restaurant sees
        what you say about the food, without your name. Drivers only see an
        overall score.
      </p>
      <div className="mt-4 flex flex-col gap-5">
        <Question order={order} about="food" onReport={onReport} />
        <Question order={order} about="delivery" onReport={onReport} />
      </div>
    </Card>
  );
}
