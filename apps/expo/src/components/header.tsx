import { Pressable, Text, View } from "react-native";

import { AccountButton } from "./account-switcher";
import { Muted, Title } from "./ui";

/** The top of every signed-in screen: where you are, and whose account. */
export function Header({
  eyebrow,
  title,
  onBack,
  backLabel = "Back",
}: {
  eyebrow?: string;
  title: string;
  onBack?: () => void;
  backLabel?: string;
}) {
  return (
    <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 }}>
      {onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={backLabel}
          hitSlop={12}
          onPress={onBack}
          className="mb-2 self-start active:opacity-70"
        >
          <Text className="text-primary text-base font-semibold">
            ‹ {backLabel}
          </Text>
        </Pressable>
      ) : null}
      <View className="flex-row items-center gap-3">
        <View className="flex-1">
          {eyebrow ? <Muted numberOfLines={1}>{eyebrow}</Muted> : null}
          <Title numberOfLines={2}>{title}</Title>
        </View>
        <AccountButton />
      </View>
    </View>
  );
}

/** The bar of sections along the bottom of an experience. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly (readonly [T, string])[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <View
      accessibilityRole="tablist"
      className="border-border flex-row border-t px-5 pt-2"
    >
      {tabs.map(([key, label]) => (
        <Pressable
          key={key}
          accessibilityRole="tab"
          accessibilityLabel={label}
          accessibilityState={{ selected: value === key }}
          onPress={() => onChange(key)}
          className="h-12 flex-1 items-center justify-center"
        >
          <Text
            className={
              value === key
                ? "text-primary text-base font-bold"
                : "text-muted-foreground text-base font-medium"
            }
          >
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
