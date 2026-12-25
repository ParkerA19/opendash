"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { RouterOutputs } from "@opendash/api";
import { errorText, sameLines } from "@opendash/validators";

import { useTRPC } from "~/trpc/react";
import { useCart } from "./cart";
import { Button, Modal, Notice } from "./ui";

type Again = RouterOutputs["order"]["again"];

/**
 * Fills the cart from a past order. It goes straight to the cart when nothing
 * is different, and otherwise says first what is.
 */
export function OrderAgain({
  orderId,
  orderNumber,
  size,
}: {
  orderId: string;
  /** Tells several of these buttons on one page apart for screen readers. */
  orderNumber?: number;
  size?: "sm" | "md";
}) {
  const trpc = useTRPC();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { cart, replace } = useCart();
  const [asking, setAsking] = useState<Again | null>(null);

  /** The cart that would be lost, if it is not this same order already. */
  const losing = (again: Again) =>
    cart && !sameLines(cart.lines, again.lines) ? cart : null;
  const fill = (again: Again) => {
    replace({
      restaurantId: again.restaurant.id,
      restaurantSlug: again.restaurant.slug,
      restaurantName: again.restaurant.name,
      lines: again.lines,
      note: again.note || undefined,
    });
    router.push(`/r/${again.restaurant.slug}#cart`);
  };
  const look = useMutation({
    mutationFn: () =>
      queryClient.fetchQuery({
        ...trpc.order.again.queryOptions({ id: orderId }),
        staleTime: 0,
      }),
    onSuccess: (again) => {
      if (again.notes.length > 0 || again.closedMessage || losing(again)) {
        setAsking(again);
      } else {
        fill(again);
      }
    },
  });

  return (
    <>
      <Button
        variant="ghost"
        size={size}
        disabled={look.isPending}
        aria-label={orderNumber ? `Order #${orderNumber} again` : undefined}
        onClick={() => look.mutate()}
      >
        Order again
      </Button>
      {look.error ? (
        <Modal title="We couldn’t do that" onClose={() => look.reset()}>
          <Notice tone="red">{errorText(look.error)}</Notice>
          <div className="mt-6 flex justify-end">
            <Button onClick={() => look.reset()}>OK</Button>
          </div>
        </Modal>
      ) : null}
      {asking ? (
        <AskFirst
          again={asking}
          losing={losing(asking)?.restaurantName ?? null}
          onFill={() => fill(asking)}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </>
  );
}

function AskFirst({
  again,
  losing,
  onFill,
  onClose,
}: {
  again: Again;
  /** The restaurant whose items are in the cart now and would be replaced. */
  losing: string | null;
  onFill: () => void;
  onClose: () => void;
}) {
  const empty = again.lines.length === 0;
  return (
    <Modal
      title={
        empty
          ? "Nothing from this order is available"
          : `Order again from ${again.restaurant.name}`
      }
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 text-sm">
        {again.closedMessage ? (
          <Notice tone="amber">
            {again.closedMessage}
            {empty
              ? ""
              : " We’ll fill your cart, and it stays there until then."}
          </Notice>
        ) : null}
        {again.notes.length > 0 ? (
          <div>
            {empty ? null : (
              <p className="font-semibold">Not quite the same as last time:</p>
            )}
            <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
              {again.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {losing && !empty ? (
          <p>
            Your cart has items from <strong>{losing}</strong>. They are removed
            if you continue.
          </p>
        ) : null}
      </div>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        {empty ? (
          <Button onClick={onClose}>OK</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              {losing ? "Keep my current cart" : "Not now"}
            </Button>
            <Button onClick={onFill}>
              {losing ? "Replace my cart" : "Go to cart"}
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}
