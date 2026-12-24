import { ORDER_STATUS_LABEL } from "@opendash/validators";

import { isLive } from "./manage-order";
import { Chip } from "./ui";

export function OrderStatusChip({
  status,
}: {
  status: keyof typeof ORDER_STATUS_LABEL;
}) {
  return (
    <Chip
      tone={
        ["rejected", "cancelled", "failed"].includes(status)
          ? "red"
          : isLive(status)
            ? "green"
            : "gray"
      }
    >
      {ORDER_STATUS_LABEL[status]}
    </Chip>
  );
}
