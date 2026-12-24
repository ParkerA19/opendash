import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useMutation } from "@tanstack/react-query";

import { errorText, sameLines } from "@opendash/validators";

import type { RouterOutputs } from "~/utils/api";
import { queryClient, trpc } from "~/utils/api";
import { useCart } from "~/utils/cart";
import { Button, colors, Sheet, SheetText, SheetTitle } from "./ui";

type Again = RouterOutputs["order"]["again"];

/**
 * Fills the cart from a past order. It goes straight to the cart when nothing
 * is different, and otherwise says first what is.
 */
export function OrderAgain({
  orderId,
  orderNumber,
  cartOwner,
  onCart,
}: {
  orderId: string;
  orderNumber: number;
  cartOwner: string;
  onCart: () => void;
}) {
  const { cart, replace } = useCart(cartOwner);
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
      note: again.note,
    });
    onCart();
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
  const empty = asking?.lines.length === 0;
  const lost = asking ? losing(asking) : null;

  return (
    <>
      <Button
        label="Order again"
        accessibilityLabel={`Order number ${orderNumber} again`}
        variant="ghost"
        className="h-12"
        busy={look.isPending}
        onPress={() => look.mutate()}
      />
      {look.error ? (
        <Sheet onClose={() => look.reset()}>
          <View style={{ gap: 14, padding: 20 }}>
            <SheetTitle>We couldn’t do that</SheetTitle>
            <SheetText>{errorText(look.error)}</SheetText>
            <Button label="OK" onPress={() => look.reset()} />
          </View>
        </Sheet>
      ) : null}
      {asking ? (
        <Sheet onClose={() => setAsking(null)}>
          <ScrollView contentContainerStyle={{ gap: 14, padding: 20 }}>
            <SheetTitle>
              {empty
                ? "Nothing from this order is available"
                : `Order again from ${asking.restaurant.name}`}
            </SheetTitle>
            {asking.closedMessage ? (
              <Text
                style={{ fontSize: 16, fontWeight: "600", color: colors.ink }}
              >
                {`${asking.closedMessage}${empty ? "" : " You can fill your cart now and order then. It empties if you close the app."}`}
              </Text>
            ) : null}
            {asking.notes.length > 0 && !empty ? (
              <SheetText>Not quite the same as last time:</SheetText>
            ) : null}
            {asking.notes.map((n) => (
              <Text key={n} style={{ fontSize: 16, color: colors.ink }}>
                {`• ${n}`}
              </Text>
            ))}
            {lost && !empty ? (
              <SheetText>
                {`Your cart has items from ${lost.restaurantName}. They are removed if you continue.`}
              </SheetText>
            ) : null}
            {empty ? (
              <Button label="OK" onPress={() => setAsking(null)} />
            ) : (
              <>
                <Button
                  label={lost ? "Replace my cart" : "Go to cart"}
                  onPress={() => fill(asking)}
                />
                <Button
                  label={lost ? "Keep my current cart" : "Not now"}
                  variant="quiet"
                  className="h-12"
                  onPress={() => setAsking(null)}
                />
              </>
            )}
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
