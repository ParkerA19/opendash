import type { orderItem, orderProblem } from "@opendash/db/schema";

/** A customer's report with the items it is about written out. */
export function describeProblem(
  p: typeof orderProblem.$inferSelect,
  orderItems: Pick<
    typeof orderItem.$inferSelect,
    "id" | "name" | "unitPriceCents"
  >[],
) {
  const items = p.items.flatMap((pick) => {
    const item = orderItems.find((i) => i.id === pick.orderItemId);
    return item
      ? [
          {
            id: item.id,
            name: item.name,
            quantity: pick.quantity,
            cents: item.unitPriceCents * pick.quantity,
          },
        ]
      : [];
  });
  return {
    id: p.id,
    kind: p.kind,
    items,
    itemsCents: items.reduce((s, i) => s + i.cents, 0),
    note: p.note,
    status: p.status,
    refundCents: p.refundCents,
    reply: p.reply,
    createdAt: p.createdAt,
    resolvedAt: p.resolvedAt,
  };
}
