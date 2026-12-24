import type { PressableProps, TextProps, ViewProps } from "react-native";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

export const colors = {
  ink: "#14201A",
  muted: "#55635B",
  line: "#DDE3DD",
  soft: "#F3F5F2",
  green: "#0A6B3D",
  tint: "#E6F2EA",
};

/** A full screen that keeps its content clear of the notch and home bar. */
export function Screen({ style, ...props }: ViewProps) {
  const insets = useSafeAreaInsets();
  return (
    <View
      {...props}
      style={[
        {
          flex: 1,
          backgroundColor: "#FFFFFF",
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        },
        style,
      ]}
    />
  );
}

/** A round badge of a fixed size, such as an avatar or a step marker. */
export function Dot({
  side,
  tone,
  children,
}: {
  side: number;
  tone: "solid" | "tint" | "outline";
  children?: React.ReactNode;
}) {
  return (
    <View
      style={{
        width: side,
        height: side,
        borderRadius: side / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor:
          tone === "solid"
            ? colors.green
            : tone === "tint"
              ? colors.tint
              : "transparent",
        borderWidth: tone === "outline" ? 1.5 : 0,
        borderColor: colors.line,
      }}
    >
      {children}
    </View>
  );
}

/**
 * A panel that slides up from the bottom over a dimmed screen. Colors are
 * set directly because theme classes don't reach inside a native modal.
 */
export function Sheet({
  onClose,
  children,
}: {
  onClose: () => void;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  // A sheet sits at the bottom of the screen, so it has to lift itself
  // above the keyboard or its fields end up hidden behind it.
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardWillShow", (e) =>
      setKeyboard(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener("keyboardWillHide", () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        accessibilityLabel="Close"
        style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)" }}
        onPress={onClose}
      />
      <View
        style={{
          maxHeight: "80%",
          backgroundColor: "#FFFFFF",
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
          marginTop: -24,
          paddingBottom: keyboard > 0 ? keyboard + 8 : insets.bottom + 16,
        }}
      >
        {children}
      </View>
    </Modal>
  );
}

// Text inside a sheet, colored directly for the same reason.

export function SheetTitle({ children }: { children: React.ReactNode }) {
  return (
    <Text
      accessibilityRole="header"
      style={{ fontSize: 22, fontWeight: "700", color: colors.ink }}
    >
      {children}
    </Text>
  );
}

export function SheetText({ children }: { children: React.ReactNode }) {
  return <Text style={{ fontSize: 16, color: colors.muted }}>{children}</Text>;
}

export function SheetError({ children }: { children: string }) {
  return (
    <Text accessibilityRole="alert" style={{ color: "#B3261E", fontSize: 16 }}>
      {children}
    </Text>
  );
}

/**
 * One full-width choice in a list. Leave out `selected` when pressing it goes
 * straight to the next step.
 */
export function OptionRow({
  label,
  hint,
  selected,
  role = "radio",
  onPress,
}: {
  label: string;
  hint?: string;
  selected?: boolean;
  role?: "radio" | "checkbox";
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={selected === undefined ? "button" : role}
      accessibilityLabel={hint ? `${label}. ${hint}` : label}
      accessibilityState={
        selected === undefined ? undefined : { checked: selected }
      }
      onPress={onPress}
      style={{
        minHeight: 52,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: selected ? colors.green : colors.line,
        backgroundColor: selected ? colors.tint : "#FFFFFF",
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 16, fontWeight: "600", color: colors.ink }}>
          {label}
        </Text>
        {hint ? (
          <Text style={{ fontSize: 14, color: colors.muted }}>{hint}</Text>
        ) : null}
      </View>
      <Text style={{ fontSize: 18, color: colors.green }}>
        {selected === undefined ? "›" : selected ? "✓" : ""}
      </Text>
    </Pressable>
  );
}

export function Title({
  className,
  ...props
}: TextProps & { className?: string }) {
  return (
    <Text
      {...props}
      className={cx("text-foreground text-3xl font-bold", className)}
    />
  );
}

export function Body({
  className,
  ...props
}: TextProps & { className?: string }) {
  return (
    <Text {...props} className={cx("text-foreground text-base", className)} />
  );
}

export function Muted({
  className,
  ...props
}: TextProps & { className?: string }) {
  return (
    <Text
      {...props}
      className={cx("text-muted-foreground text-sm", className)}
    />
  );
}

export function Card({
  className,
  ...props
}: ViewProps & { className?: string }) {
  return (
    <View
      {...props}
      className={cx(
        "border-border bg-background rounded-2xl border p-4",
        className,
      )}
    />
  );
}

export function Chip({
  tone = "gray",
  children,
}: {
  tone?: "green" | "amber" | "gray";
  children: string;
}) {
  const bg = { green: "bg-accent", amber: "bg-warn", gray: "bg-muted" }[tone];
  const fg = {
    green: "text-accent-foreground",
    amber: "text-warn-foreground",
    gray: "text-muted-foreground",
  }[tone];
  return (
    <View className={cx("self-start rounded-full px-2.5 py-1", bg)}>
      <Text className={cx("text-xs font-semibold", fg)}>{children}</Text>
    </View>
  );
}

export function Button({
  label,
  variant = "primary",
  busy,
  disabled,
  className,
  ...props
}: Omit<PressableProps, "children"> & {
  label: string;
  variant?: "primary" | "ghost" | "quiet";
  busy?: boolean;
  className?: string;
}) {
  const off = (disabled ?? false) || (busy ?? false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: busy ?? false }}
      disabled={off}
      {...props}
      className={cx(
        "h-14 flex-row items-center justify-center gap-2 rounded-xl px-5 active:opacity-80",
        variant === "primary" && "bg-primary",
        variant === "ghost" && "border-border bg-background border",
        off && "opacity-50",
        className,
      )}
    >
      {busy ? (
        <ActivityIndicator
          color={variant === "primary" ? "#fff" : colors.green}
        />
      ) : null}
      <Text
        className={cx(
          "text-base font-semibold",
          variant === "primary" ? "text-primary-foreground" : "",
          variant === "ghost" ? "text-foreground" : "",
          variant === "quiet" ? "text-primary" : "",
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** The time now, moving every second. For countdowns. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function timeOf(date: Date | null | undefined) {
  if (!date) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function dayOf(date: Date | null | undefined) {
  if (!date) return "";
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function Spinner() {
  return (
    <View className="flex-1 items-center justify-center">
      <ActivityIndicator color={colors.green} />
    </View>
  );
}

/** A label on the left and a value on the right, for prices and totals. */
export function Row({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <View className="flex-row justify-between gap-3">
      <Text
        className={
          strong
            ? "text-foreground flex-1 text-lg font-bold"
            : "text-muted-foreground flex-1 text-base"
        }
      >
        {label}
      </Text>
      <Text
        className={
          strong
            ? "text-foreground text-lg font-bold"
            : "text-foreground text-base"
        }
      >
        {value}
      </Text>
    </View>
  );
}

export function Field({
  label,
  flex,
  ...props
}: React.ComponentProps<typeof TextInput> & { label: string; flex?: number }) {
  return (
    <View style={{ gap: 4, flex }}>
      <Muted className="font-semibold">{label}</Muted>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={{
          height: props.multiline ? 88 : 48,
          borderWidth: 1,
          borderColor: colors.line,
          borderRadius: 12,
          paddingHorizontal: 12,
          paddingVertical: props.multiline ? 10 : 0,
          fontSize: 16,
          color: colors.ink,
        }}
        {...props}
      />
    </View>
  );
}

/** A row of choices where one is picked, such as a tip amount. */
export function Choices<T extends string | number>({
  options,
  value,
  onChange,
  wrap,
}: {
  options: readonly (readonly [T, string])[];
  value: T | null;
  onChange: (next: T) => void;
  wrap?: boolean;
}) {
  const tall = options.some(([, label]) => label.includes("\n"));
  return (
    <View
      style={{
        flexDirection: "row",
        gap: 8,
        flexWrap: wrap ? "wrap" : "nowrap",
      }}
    >
      {options.map(([key, label]) => {
        const on = value === key;
        return (
          <Pressable
            key={String(key)}
            accessibilityRole="button"
            accessibilityLabel={label.replace("\n", " ")}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(key)}
            style={{
              height: tall ? 56 : 44,
              flex: wrap ? undefined : 1,
              paddingHorizontal: wrap ? 14 : 4,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 12,
              borderWidth: 1,
              borderColor: on ? colors.green : colors.line,
              backgroundColor: on ? colors.tint : "#FFFFFF",
            }}
          >
            <Text
              numberOfLines={tall ? 2 : 1}
              style={{
                fontSize: 14,
                fontWeight: "600",
                color: colors.ink,
                textAlign: "center",
              }}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A yellow note for something the person should know. */
export function Notice({ children }: { children: React.ReactNode }) {
  return (
    <View className="bg-warn rounded-xl p-3">
      <Text className="text-warn-foreground text-base">{children}</Text>
    </View>
  );
}

export const scrollContent = {
  gap: 16,
  paddingHorizontal: 20,
  paddingBottom: 32,
};
