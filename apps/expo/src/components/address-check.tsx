import { useState } from "react";
import { Text, View } from "react-native";

import type { Lookup, Spot, TypedAddress } from "~/utils/address";
import { lookUp } from "~/utils/address";
import { Button, colors } from "./ui";

type Question = Extract<Lookup, { kind: "different" | "missing" }>;

/**
 * Asks about an address the phone could not place for certain. Colors are
 * set directly because it is also used inside a sheet.
 */
export function AddressQuestion({
  question,
  onUse,
  onKeep,
}: {
  question: Question;
  /** They said yes to the address that was found. */
  onUse: (address: TypedAddress, spot: Spot) => void;
  /** They are sure of what they typed. */
  onKeep: () => void;
}) {
  const found = question.kind === "different" ? question : null;
  return (
    <View
      style={{
        gap: 10,
        padding: 14,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.soft,
      }}
    >
      <View
        accessible
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={{ gap: 4 }}
      >
        <Text style={{ fontSize: 16, fontWeight: "700", color: colors.ink }}>
          {found
            ? "Is this it?"
            : "We couldn’t find that address. Check the street and ZIP."}
        </Text>
        {found ? (
          <Text style={{ fontSize: 16, color: colors.ink }}>
            {`${found.address.line1}, ${found.address.city}, ${found.address.state} ${found.address.postalCode}`}
          </Text>
        ) : null}
      </View>
      {found ? (
        <Button
          label="Yes, use this address"
          onPress={() => onUse(found.address, found.spot)}
        />
      ) : null}
      <Button
        label={found ? "No, keep what I typed" : "It’s right, use it anyway"}
        variant="ghost"
        onPress={onKeep}
      />
    </View>
  );
}

/** Looks an address up when a form is saved, and holds the save to ask. */
export function useAddressCheck() {
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  return {
    busy,
    question,
    clear: () => setQuestion(null),
    /** Calls `save`, with a position if there is one, unless it has to ask. */
    check: async (typed: TypedAddress, save: (spot?: Spot) => void) => {
      setQuestion(null);
      setBusy(true);
      const result = await lookUp(typed);
      setBusy(false);
      if (result.kind === "found") save(result.spot);
      else if (result.kind === "unavailable") save();
      else setQuestion(result);
    },
  };
}
