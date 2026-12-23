import type { PressableProps, TextProps, ViewProps } from "react-native";
import { ActivityIndicator, Modal, Pressable, Text, View } from "react-native";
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
          paddingBottom: insets.bottom + 16,
        }}
      >
        {children}
      </View>
    </Modal>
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

export function timeOf(date: Date | null | undefined) {
  if (!date) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
