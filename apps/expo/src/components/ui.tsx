import type {
  PressableProps,
  RefreshControlProps,
  ScrollViewProps,
  TextProps,
  ViewProps,
} from "react-native";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  BackHandler,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { errorText } from "@opendash/validators";

function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

export const colors = {
  ink: "#14201A",
  muted: "#55635B",
  /** Hairlines between things. Too faint to mark something you can use. */
  line: "#DDE3DD",
  /** The outline of anything a person can press or type in. */
  edge: "#7F8C84",
  soft: "#F3F5F2",
  /** Behind the label of a button that can't be pressed yet. */
  off: "#E3E8E3",
  green: "#0A6B3D",
  tint: "#E6F2EA",
  danger: "#B3261E",
  warn: "#FFF1C7",
  warnInk: "#6B4E00",
};

/** Pressing the back button on Android goes up a level instead of leaving. */
export function useBack(onBack: (() => void) | null) {
  const callback = useRef(onBack);
  useEffect(() => {
    callback.current = onBack;
  });
  const on = onBack !== null;
  useEffect(() => {
    if (!on) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      callback.current?.();
      return true;
    });
    return () => sub.remove();
  }, [on]);
}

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
        borderColor: colors.edge,
      }}
    >
      {children}
    </View>
  );
}

/** Calm background and text pairs. Every pair is easy to read. */
const TILES = [
  ["#FBE9E0", "#8A3B12"],
  ["#E1F0F2", "#125566"],
  ["#FFF1C7", "#6B4E00"],
  ["#F3E6F0", "#7A2E63"],
  ["#E6F2EA", "#0A6B3D"],
  ["#E8EBF5", "#36457F"],
] as const;

/**
 * A colored square with the first letter of a restaurant, standing in for a
 * photo. The same kind of food always gets the same color.
 */
export function Tile({
  name,
  kind,
  side = 60,
}: {
  name: string;
  kind: string | null | undefined;
  side?: number;
}) {
  const sum = [...(kind ?? name)].reduce((n, c) => n + c.charCodeAt(0), 0);
  const [bg, fg] = TILES[sum % TILES.length] ?? TILES[0];
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: side,
        height: side,
        borderRadius: side / 4,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: bg,
      }}
    >
      <Text
        allowFontScaling={false}
        style={{ fontSize: side * 0.46, fontWeight: "800", color: fg }}
      >
        {name.trim().charAt(0).toUpperCase()}
      </Text>
    </View>
  );
}

/** True while something more urgent has the screen, such as an offer. */
export const SheetsCovered = createContext(false);

/** Called when a field gets the keyboard, so the form can scroll to it. */
const FieldFocused = createContext<(() => void) | null>(null);

/**
 * A panel that slides up from the bottom over a dimmed screen. What is in it
 * scrolls, and `footer` stays in reach below. Colors are set directly because
 * theme classes don't reach inside a native modal.
 */
export function Sheet({
  onClose,
  footer,
  children,
}: {
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const covered = useContext(SheetsCovered);
  const scroll = useRef<ScrollView>(null);
  const content = useRef<View>(null);

  // Brings the field being typed in into view, once the sheet has settled.
  const reveal = useCallback(() => {
    setTimeout(() => {
      const field = TextInput.State.currentlyFocusedInput();
      if (!content.current) return;
      (field as typeof field | null)?.measureLayout(content.current, (_x, y) =>
        scroll.current?.scrollTo({ y: Math.max(0, y - 48), animated: true }),
      );
    }, 120);
  }, []);

  // A sheet sits at the bottom of the screen, so it has to lift itself
  // above the keyboard or its fields end up hidden behind it. Only iOS says
  // that the keyboard is about to move; Android says so afterwards.
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(
      ios ? "keyboardWillShow" : "keyboardDidShow",
      (e) => {
        setKeyboard(e.endCoordinates.height);
        reveal();
      },
    );
    const hide = Keyboard.addListener(
      ios ? "keyboardWillHide" : "keyboardDidHide",
      () => setKeyboard(0),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, [reveal]);

  return (
    <Modal
      visible={!covered}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View
        accessibilityViewIsModal
        onAccessibilityEscape={onClose}
        style={{ flex: 1, justifyContent: "flex-end" }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: "rgba(0,0,0,0.45)",
          }}
          onPress={onClose}
        />
        <View
          style={{
            maxHeight: keyboard > 0 ? "94%" : "88%",
            backgroundColor: "#FFFFFF",
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            paddingBottom: keyboard > 0 ? keyboard + 8 : insets.bottom + 12,
          }}
        >
          <FieldFocused.Provider value={reveal}>
            <ScrollView
              ref={scroll}
              keyboardShouldPersistTaps="handled"
              style={{ flexGrow: 0 }}
            >
              <View
                ref={content}
                collapsable={false}
                style={{ gap: 14, padding: 20, paddingBottom: 12 }}
              >
                {children}
              </View>
            </ScrollView>
            {footer ? (
              <View style={{ gap: 8, paddingHorizontal: 20, paddingTop: 8 }}>
                {footer}
              </View>
            ) : null}
          </FieldFocused.Provider>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            style={{
              position: "absolute",
              top: 10,
              right: 12,
              width: 44,
              height: 44,
              borderRadius: 22,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.soft,
            }}
          >
            <Text
              allowFontScaling={false}
              style={{ fontSize: 18, fontWeight: "700", color: colors.ink }}
            >
              ✕
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

/**
 * Asks before something final. Both buttons say what they do, and a failure
 * shows right here.
 */
export function ConfirmSheet({
  title,
  confirm,
  cancel,
  busy,
  error,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  confirm: string;
  cancel: string;
  busy?: boolean;
  error?: unknown;
  onConfirm: () => void;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  return (
    <Sheet
      onClose={onClose}
      footer={
        <>
          <ErrorLine error={error} />
          <Button label={confirm} busy={busy} onPress={onConfirm} />
          <Button
            label={cancel}
            variant="ghost"
            disabled={busy}
            onPress={onClose}
          />
        </>
      }
    >
      <SheetTitle>{title}</SheetTitle>
      {children ? <SheetText>{children}</SheetText> : null}
    </Sheet>
  );
}

/** A full-screen form that keeps the field being typed in above the keyboard. */
export function FormScroll(props: ScrollViewProps) {
  return (
    <ScrollView
      contentContainerStyle={scrollContent}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      {...props}
    />
  );
}

/** Pull down to load again. The spinner stays until the answer is in. */
export function Refresh({
  onRefresh,
  ...props
}: Omit<RefreshControlProps, "refreshing" | "onRefresh"> & {
  onRefresh: () => Promise<unknown>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <RefreshControl
      {...props}
      refreshing={busy}
      onRefresh={() => {
        setBusy(true);
        void onRefresh()
          .catch(() => undefined)
          .finally(() => setBusy(false));
      }}
      tintColor={colors.green}
      colors={[colors.green]}
    />
  );
}

// Text inside a sheet, colored directly for the same reason.

export function SheetTitle({ children }: { children: React.ReactNode }) {
  return (
    <Text
      accessibilityRole="header"
      style={{
        fontSize: 22,
        fontWeight: "700",
        color: colors.ink,
        // Clear of the close button in the corner.
        paddingRight: 44,
      }}
    >
      {children}
    </Text>
  );
}

export function SheetText({ children }: { children: React.ReactNode }) {
  return <Text style={{ fontSize: 16, color: colors.muted }}>{children}</Text>;
}

/** What went wrong, next to what was pressed. Nothing while all is well. */
export function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <Text
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{ color: colors.danger, fontSize: 16, fontWeight: "500" }}
    >
      {typeof error === "string" ? error : errorText(error)}
    </Text>
  );
}

/**
 * The server's reason for saying no, such as another driver being first. What
 * was pressed is often gone by then, so the screen itself has to say it.
 */
export function refusal(error: unknown) {
  const code = (error as { data?: { code?: string } | null } | null)?.data
    ?.code;
  return code && code !== "INTERNAL_SERVER_ERROR" ? errorText(error) : null;
}

/** A message at the top of the screen that stays until it has been read. */
export function TopNotice({
  children,
  onClose,
}: {
  children: string;
  onClose: () => void;
}) {
  return (
    <View
      style={{
        gap: 10,
        marginHorizontal: 20,
        marginBottom: 12,
        padding: 14,
        borderRadius: 14,
        backgroundColor: colors.warn,
      }}
    >
      <Text
        accessibilityRole="alert"
        style={{ fontSize: 16, fontWeight: "500", color: colors.warnInk }}
      >
        {children}
      </Text>
      <Button label="OK" variant="ghost" size="small" onPress={onClose} />
    </View>
  );
}

/** The circle or square in front of a choice, so color is never the only sign. */
function Mark({ on, square }: { on: boolean; square: boolean }) {
  return (
    <View
      style={{
        width: 24,
        height: 24,
        borderRadius: square ? 6 : 12,
        borderWidth: 2,
        borderColor: on ? colors.green : colors.edge,
        backgroundColor: on ? colors.green : "#FFFFFF",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {on ? (
        <Text
          allowFontScaling={false}
          style={{ fontSize: 13, fontWeight: "800", color: "#FFFFFF" }}
        >
          ✓
        </Text>
      ) : null}
    </View>
  );
}

/**
 * One full-width choice in a list. Leave out `selected` when pressing it goes
 * straight to the next step.
 */
export function OptionRow({
  label,
  hint,
  extra,
  selected,
  disabled = false,
  role = "radio",
  onPress,
}: {
  label: string;
  hint?: string;
  /** Shown on the right, such as what it adds to the price. */
  extra?: string;
  selected?: boolean;
  disabled?: boolean;
  role?: "radio" | "checkbox";
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={selected === undefined ? "button" : role}
      accessibilityLabel={[label, extra, hint].filter(Boolean).join(". ")}
      accessibilityState={
        selected === undefined ? { disabled } : { checked: selected, disabled }
      }
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 52,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: 12,
        borderWidth: 1.5,
        borderColor: selected
          ? colors.green
          : disabled
            ? colors.line
            : colors.edge,
        backgroundColor: selected
          ? colors.tint
          : disabled
            ? colors.soft
            : "#FFFFFF",
      }}
    >
      {selected === undefined || disabled ? null : (
        <Mark on={selected} square={role === "checkbox"} />
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 16, fontWeight: "600", color: colors.ink }}>
          {label}
        </Text>
        {hint ? (
          <Text style={{ fontSize: 14, color: colors.muted }}>{hint}</Text>
        ) : null}
      </View>
      {extra ? (
        <Text style={{ fontSize: 16, color: colors.ink }}>{extra}</Text>
      ) : null}
      {selected === undefined ? (
        <Text style={{ fontSize: 20, color: colors.green }}>›</Text>
      ) : null}
    </Pressable>
  );
}

export function Title({
  className,
  ...props
}: TextProps & { className?: string }) {
  return (
    <Text
      accessibilityRole="header"
      {...props}
      className={cx("text-foreground text-3xl font-bold", className)}
    />
  );
}

/** The title of a group of cards on a page. */
export function Heading({ children }: { children: React.ReactNode }) {
  return (
    <Text
      accessibilityRole="header"
      className="text-foreground text-xl font-bold"
    >
      {children}
    </Text>
  );
}

/** The title inside a card. */
export function CardTitle({ children }: { children: React.ReactNode }) {
  return (
    <Text
      accessibilityRole="header"
      className="text-foreground text-lg font-bold"
    >
      {children}
    </Text>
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

const BUTTON_SIZE = {
  large: { minHeight: 64, fontSize: 20 },
  normal: { minHeight: 56, fontSize: 17 },
  small: { minHeight: 48, fontSize: 16 },
};

/**
 * Something to press. It grows with the text size. While it can't be pressed
 * it turns gray and keeps its label readable, because the label often says
 * what is missing.
 */
export function Button({
  label,
  variant = "primary",
  size = "normal",
  flex,
  busy = false,
  badge = 0,
  disabled,
  accessibilityLabel,
  onPressIn,
  onPressOut,
  ...props
}: Omit<PressableProps, "children" | "style" | "className"> & {
  label: string;
  variant?: "primary" | "ghost" | "quiet";
  size?: keyof typeof BUTTON_SIZE;
  flex?: number;
  busy?: boolean;
  /** A count of new messages, in a red dot after the label. */
  badge?: number;
}) {
  const [down, setDown] = useState(false);
  const stopped = disabled ?? false;
  const gray = stopped && !busy;
  const { minHeight, fontSize } = BUTTON_SIZE[size];
  const ink = gray
    ? colors.ink
    : variant === "primary"
      ? "#FFFFFF"
      : variant === "ghost"
        ? colors.ink
        : colors.green;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        (accessibilityLabel ?? label) +
        (badge > 0
          ? `, ${badge} new ${badge === 1 ? "message" : "messages"}`
          : "")
      }
      accessibilityState={{ disabled: stopped || busy, busy }}
      disabled={stopped || busy}
      onPressIn={(e) => {
        setDown(true);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        setDown(false);
        onPressOut?.(e);
      }}
      {...props}
      style={{
        flex,
        minHeight,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        paddingHorizontal: variant === "quiet" ? 8 : 16,
        paddingVertical: 10,
        borderRadius: 14,
        borderWidth: 1.5,
        borderColor: variant === "ghost" && !gray ? colors.edge : "transparent",
        backgroundColor:
          variant === "quiet"
            ? "transparent"
            : gray
              ? colors.off
              : variant === "primary"
                ? colors.green
                : "#FFFFFF",
        opacity: down ? 0.75 : 1,
      }}
    >
      {busy ? <ActivityIndicator color={ink} /> : null}
      <Text
        style={{
          flexShrink: 1,
          fontSize,
          fontWeight: "600",
          textAlign: "center",
          color: ink,
        }}
      >
        {label}
      </Text>
      <Badge count={badge} />
    </Pressable>
  );
}

/** A red count, such as unread messages. Nothing at zero. */
export function Badge({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <View
      style={{
        minWidth: 24,
        height: 24,
        borderRadius: 12,
        paddingHorizontal: 6,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.danger,
      }}
    >
      <Text
        allowFontScaling={false}
        style={{ color: "#FFFFFF", fontSize: 14, fontWeight: "700" }}
      >
        {count > 99 ? "99+" : count}
      </Text>
    </View>
  );
}

/** An on and off switch whose edges can be seen when it is off. */
export function Toggle({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <Switch
      accessibilityLabel={label}
      value={value}
      disabled={disabled}
      onValueChange={onChange}
      trackColor={{ true: colors.green, false: colors.edge }}
      ios_backgroundColor={colors.edge}
      thumbColor="#FFFFFF"
    />
  );
}

/** Minus, a number and plus. `one` is what is counted, for screen readers. */
export function Stepper({
  one,
  value,
  text = String(value),
  min,
  max,
  onChange,
}: {
  one: string;
  value: number;
  text?: string;
  min: number;
  max: number;
  onChange: (next: number) => void;
}) {
  const side = (by: 1 | -1) => {
    const off = by === 1 ? value >= max : value <= min;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          by === 1
            ? `One more ${one}`
            : value === 1 && min === 0
              ? `Remove ${one}`
              : `One fewer ${one}`
        }
        accessibilityState={{ disabled: off }}
        disabled={off}
        onPress={() => onChange(value + by)}
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: off ? colors.soft : colors.tint,
        }}
      >
        <Text
          allowFontScaling={false}
          style={{
            fontSize: 22,
            fontWeight: "700",
            color: off ? colors.muted : colors.green,
          }}
        >
          {by === 1 ? "+" : "−"}
        </Text>
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      {side(-1)}
      <Text
        accessibilityLabel={`${text} ${one}`}
        accessibilityLiveRegion="polite"
        style={{
          minWidth: 24,
          textAlign: "center",
          fontSize: 17,
          fontWeight: "700",
          color: colors.ink,
        }}
      >
        {text}
      </Text>
      {side(1)}
    </View>
  );
}

/** The time now, moving every second unless told otherwise. */
export function useNow(everyMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

export function timeOf(date: Date | null | undefined) {
  if (!date) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** "7:05 to 7:15 PM", saying AM or PM once when both are the same. */
export function timeRange(from: Date, to: Date) {
  const end = timeOf(to);
  const half = /\s?[AP]M$/i.exec(end)?.[0];
  const start = timeOf(from);
  return `${half && start.endsWith(half) ? start.slice(0, -half.length) : start} to ${end}`;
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

interface Loadable {
  data: unknown;
  isError: boolean;
  isFetching: boolean;
  errorUpdateCount: number;
  dataUpdatedAt: number;
  refetch: () => Promise<unknown>;
}

/** Says that loading failed, which is not the same as there being nothing. */
export function LoadError({
  what,
  busy,
  onRetry,
}: {
  /** Follows "We couldn’t load", such as "your orders". */
  what: string;
  busy?: boolean;
  onRetry: () => void;
}) {
  return (
    <View
      style={{
        flexGrow: 1,
        justifyContent: "center",
        gap: 16,
        paddingHorizontal: 24,
        paddingVertical: 24,
      }}
    >
      <View accessible accessibilityRole="alert" style={{ gap: 4 }}>
        <Text
          style={{
            fontSize: 18,
            fontWeight: "700",
            textAlign: "center",
            color: colors.ink,
          }}
        >
          {`We couldn’t load ${what}`}
        </Text>
        <Text
          style={{ fontSize: 16, textAlign: "center", color: colors.muted }}
        >
          Check your connection, then try again.
        </Text>
      </View>
      <Button label="Try again" busy={busy} onPress={onRetry} />
    </View>
  );
}

/**
 * What to show while a query has no data: a spinner, or once it has failed,
 * the reason and a way to try again. It doesn't flip back to the spinner
 * while a screen keeps trying by itself.
 */
export function LoadState({ query, what }: { query: Loadable; what: string }) {
  if (query.errorUpdateCount === 0) return <Spinner />;
  return (
    <LoadError
      what={what}
      busy={query.isFetching}
      onRetry={() => void query.refetch()}
    />
  );
}

/** Over a screen that keeps itself up to date, while it can't. */
export function ConnectionBanner({ query }: { query: Loadable }) {
  if (!query.isError || query.data === undefined) return null;
  return (
    <View
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{
        backgroundColor: colors.warn,
        paddingHorizontal: 20,
        paddingVertical: 10,
        marginBottom: 12,
      }}
    >
      <Text style={{ fontSize: 16, fontWeight: "600", color: colors.warnInk }}>
        {`Can’t connect. Last updated ${timeOf(new Date(query.dataUpdatedAt))}. Retrying.`}
      </Text>
    </View>
  );
}

/** A line that opens to show more, for the reader who wants the detail. */
export function Disclosure({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ minHeight: 44, justifyContent: "center" }}
      >
        <Text style={{ fontSize: 16, fontWeight: "600", color: colors.green }}>
          {`${label} ${open ? "▴" : "▾"}`}
        </Text>
      </Pressable>
      {open ? children : null}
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
    <View accessible className="flex-row justify-between gap-3">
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
  error: problem,
  ref,
  onFocus,
  onBlur,
  ...props
}: Omit<React.ComponentProps<typeof TextInput>, "style"> & {
  label: string;
  flex?: number;
  ref?: React.Ref<TextInput>;
  /** What to change about what was typed. */
  error?: string | null;
}) {
  const reveal = useContext(FieldFocused);
  // Nobody wants to be told off halfway through typing.
  const [typing, setTyping] = useState(false);
  const error = typing ? null : problem;
  return (
    <View style={{ gap: 4, flex }}>
      <Text style={{ fontSize: 14, fontWeight: "600", color: colors.muted }}>
        {label}
      </Text>
      <TextInput
        ref={ref}
        accessibilityLabel={error ? `${label}. ${error}` : label}
        placeholderTextColor={colors.muted}
        textAlignVertical={props.multiline ? "top" : "center"}
        style={{
          minHeight: props.multiline ? 88 : 48,
          borderWidth: error ? 2 : 1,
          borderColor: error ? colors.danger : colors.edge,
          borderRadius: 12,
          paddingHorizontal: 12,
          paddingVertical: 10,
          fontSize: 16,
          color: colors.ink,
          backgroundColor: "#FFFFFF",
        }}
        onFocus={(e) => {
          setTyping(true);
          reveal?.();
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setTyping(false);
          onBlur?.(e);
        }}
        {...props}
      />
      {error ? (
        <Text
          accessibilityLiveRegion="polite"
          style={{ fontSize: 14, fontWeight: "500", color: colors.danger }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}

/** What is wrong with a phone number, or null while it is fine or empty. */
export function phoneProblem(phone: string) {
  const digits = phone.replace(/\D/g, "").length;
  return phone.trim() && digits < 7 ? "Enter a full phone number" : null;
}

interface AddressForm {
  line1: string;
  line2: string;
  city: string;
  state: string;
  postalCode: string;
}

/** Street, unit, city, state and ZIP. "Next" on the keyboard walks through. */
export function AddressFields({
  value,
  onChange,
  unitLabel = "Apt or unit",
  /** The person's own address, so the phone may fill it in. */
  autofill = true,
  next,
}: {
  value: AddressForm;
  onChange: (key: keyof AddressForm) => (text: string) => void;
  unitLabel?: string;
  autofill?: boolean;
  /** The field that follows, if there is one. */
  next?: React.RefObject<TextInput | null>;
}) {
  const unit = useRef<TextInput>(null);
  const city = useRef<TextInput>(null);
  const state = useRef<TextInput>(null);
  const zip = useRef<TextInput>(null);
  const { fontScale } = useWindowDimensions();
  const large = fontScale > 1.3;
  const goesOn = {
    returnKeyType: "next",
    submitBehavior: "submit",
  } as const;
  return (
    <>
      <Field
        label="Street address"
        value={value.line1}
        onChangeText={onChange("line1")}
        autoComplete={autofill ? "address-line1" : "off"}
        textContentType={autofill ? "streetAddressLine1" : "none"}
        autoCapitalize="words"
        {...goesOn}
        onSubmitEditing={() => unit.current?.focus()}
      />
      <Field
        ref={unit}
        label={unitLabel}
        value={value.line2}
        onChangeText={onChange("line2")}
        autoComplete={autofill ? "address-line2" : "off"}
        textContentType={autofill ? "streetAddressLine2" : "none"}
        {...goesOn}
        onSubmitEditing={() => city.current?.focus()}
      />
      <View style={{ flexDirection: large ? "column" : "row", gap: 8 }}>
        <Field
          ref={city}
          label="City"
          flex={large ? undefined : 3}
          value={value.city}
          onChangeText={onChange("city")}
          autoComplete={autofill ? "postal-address-locality" : "off"}
          textContentType={autofill ? "addressCity" : "none"}
          autoCapitalize="words"
          {...goesOn}
          onSubmitEditing={() => state.current?.focus()}
        />
        <Field
          ref={state}
          label="State"
          flex={large ? undefined : 1.4}
          value={value.state}
          onChangeText={onChange("state")}
          autoComplete={autofill ? "postal-address-region" : "off"}
          textContentType={autofill ? "addressState" : "none"}
          autoCapitalize="characters"
          {...goesOn}
          onSubmitEditing={() => zip.current?.focus()}
        />
        <Field
          ref={zip}
          label="ZIP"
          flex={large ? undefined : 2}
          value={value.postalCode}
          onChangeText={onChange("postalCode")}
          keyboardType="numbers-and-punctuation"
          autoComplete={autofill ? "postal-code" : "off"}
          textContentType={autofill ? "postalCode" : "none"}
          {...(next ? goesOn : { returnKeyType: "done" as const })}
          onSubmitEditing={() => next?.current?.focus()}
        />
      </View>
    </>
  );
}

/** A row of choices where one is picked, such as a tip amount. */
export function Choices<T extends string | number>({
  options,
  value,
  onChange,
  label: group,
  wrap = false,
}: {
  options: readonly (readonly [T, string])[];
  value: T | null;
  onChange: (next: T) => void;
  /** What is being chosen, for screen readers. */
  label?: string;
  /** Lets each choice be as wide as its words, over as many lines as needed. */
  wrap?: boolean;
}) {
  // Large text gets room by wrapping instead of being squeezed or cut off.
  const { fontScale } = useWindowDimensions();
  const loose = wrap || fontScale > 1.3;
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={group}
      style={{
        flexDirection: "row",
        gap: 8,
        flexWrap: loose ? "wrap" : "nowrap",
      }}
    >
      {options.map(([key, label]) => {
        const on = value === key;
        return (
          <Pressable
            key={String(key)}
            accessibilityRole="radio"
            accessibilityLabel={[group, label.replace("\n", ", ")]
              .filter(Boolean)
              .join(": ")}
            accessibilityState={{ checked: on, selected: on }}
            onPress={() => onChange(key)}
            style={{
              minHeight: 48,
              flex: loose ? undefined : 1,
              paddingHorizontal: loose ? 16 : 4,
              paddingVertical: 8,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 12,
              borderWidth: 1.5,
              borderColor: on ? colors.green : colors.edge,
              backgroundColor: on ? colors.tint : "#FFFFFF",
            }}
          >
            <Text
              style={{
                fontSize: 15,
                fontWeight: on ? "700" : "500",
                color: colors.ink,
                textAlign: "center",
              }}
            >
              {label}
            </Text>
            {on ? (
              // On the corner, so picking something never moves the words.
              <View
                style={{
                  position: "absolute",
                  top: -7,
                  right: -5,
                  width: 20,
                  height: 20,
                  borderRadius: 10,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.green,
                  borderWidth: 2,
                  borderColor: "#FFFFFF",
                }}
              >
                <Text
                  allowFontScaling={false}
                  style={{ fontSize: 10, fontWeight: "800", color: "#FFFFFF" }}
                >
                  ✓
                </Text>
              </View>
            ) : null}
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
