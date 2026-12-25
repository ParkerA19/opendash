import { Pressable, Text, View } from "react-native";

import { AccountButton } from "./account-switcher";
import { Badge, colors, Muted, Title } from "./ui";

/** The top of every signed-in screen: where you are, and whose account. */
export function Header({
  eyebrow,
  title,
  onBack,
  backLabel = "the last screen",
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
          accessibilityLabel={`Back to ${backLabel.toLowerCase()}`}
          hitSlop={{ left: 12, right: 24 }}
          onPress={onBack}
          className="min-h-11 justify-center self-start active:opacity-70"
        >
          <Text className="text-primary text-base font-semibold">
            ‹ {backLabel}
          </Text>
        </Pressable>
      ) : null}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          marginTop: onBack ? 8 : 0,
        }}
      >
        <View className="flex-1">
          {eyebrow ? <Muted numberOfLines={1}>{eyebrow}</Muted> : null}
          <Title>{title}</Title>
        </View>
        <AccountButton />
      </View>
    </View>
  );
}

/**
 * The bar of sections along the bottom of an experience. A badge shows a
 * count on a tab, and `says` is how a screen reader reads it, such as
 * "2 new orders".
 */
export function Tabs<T extends string>({
  tabs,
  value,
  badge,
  onChange,
}: {
  tabs: readonly (readonly [T, string])[];
  value: T;
  badge?: { tab: T; count: number; says: string };
  onChange: (next: T) => void;
}) {
  return (
    <View
      accessibilityRole="tablist"
      className="border-border flex-row border-t px-3"
    >
      {tabs.map(([key, label]) => {
        const mark = badge?.tab === key && badge.count > 0 ? badge : null;
        return (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityLabel={mark ? `${label}, ${mark.says}` : label}
            accessibilityState={{ selected: value === key }}
            onPress={() => onChange(key)}
            style={{
              flex: 1,
              minHeight: 52,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              paddingVertical: 10,
              // A bar as well as the color, so the open tab always shows.
              borderTopWidth: 3,
              borderTopColor: value === key ? colors.green : "transparent",
            }}
          >
            <Text
              maxFontSizeMultiplier={1.6}
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{
                flexShrink: 1,
                fontSize: 16,
                fontWeight: value === key ? "700" : "500",
                color: value === key ? colors.green : colors.muted,
              }}
            >
              {label}
            </Text>
            {mark ? <Badge count={mark.count} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}
