import { useEffect, useRef, useState } from "react";

import { cn } from "@opendash/ui";
import { errorText } from "@opendash/validators";

const buttonBase =
  "inline-flex items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50";
const buttonVariants = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  ghost: "border bg-background text-foreground hover:bg-muted",
  danger:
    "border border-destructive/40 bg-background text-destructive hover:bg-destructive/5",
  quiet: "text-primary hover:bg-accent",
};
const buttonSizes = {
  sm: "h-8 px-3 text-sm",
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-5 text-base",
};

export function buttonClass(
  variant: keyof typeof buttonVariants = "primary",
  size: keyof typeof buttonSizes = "md",
  className?: string,
) {
  return cn(buttonBase, buttonVariants[variant], buttonSizes[size], className);
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: React.ComponentProps<"button"> & {
  variant?: keyof typeof buttonVariants;
  size?: keyof typeof buttonSizes;
}) {
  return (
    <button
      type="button"
      {...props}
      className={buttonClass(variant, size, className)}
    />
  );
}

const chipTones = {
  green: "bg-accent text-accent-foreground",
  amber: "bg-warn text-warn-foreground",
  gray: "bg-muted text-muted-foreground",
  red: "bg-destructive/10 text-destructive",
};

export function Chip({
  tone = "gray",
  className,
  ...props
}: React.ComponentProps<"span"> & { tone?: keyof typeof chipTones }) {
  return (
    <span
      {...props}
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap",
        chipTones[tone],
        className,
      )}
    />
  );
}

export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      {...props}
      className={cn("bg-card rounded-xl border p-5", className)}
    />
  );
}

export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={cn("flex flex-col gap-1.5 text-sm", className)}>
      <span className="font-medium">{label}</span>
      {children}
      {hint ? (
        <span className="text-muted-foreground text-xs">{hint}</span>
      ) : null}
    </label>
  );
}

export const inputClass =
  "h-10 w-full rounded-lg border bg-background px-3 text-sm placeholder:text-muted-foreground/70";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input {...props} className={cn(inputClass, className)} />;
}

/** A five digit ZIP code, with or without the extra four. */
export function ZipInput(props: React.ComponentProps<"input">) {
  return (
    <Input
      required
      inputMode="numeric"
      autoComplete="postal-code"
      pattern="[0-9]{5}(-[0-9]{4})?"
      title="A ZIP code with 5 numbers"
      maxLength={10}
      {...props}
    />
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50",
        checked ? "bg-primary" : "bg-border",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform",
          checked && "translate-x-5",
        )}
      />
    </button>
  );
}

export function Notice({
  tone = "gray",
  children,
}: {
  tone?: "gray" | "amber" | "red" | "green";
  children: React.ReactNode;
}) {
  return (
    <div
      role={tone === "red" ? "alert" : "status"}
      className={cn("rounded-lg px-4 py-3 text-sm", chipTones[tone])}
    >
      {children}
    </div>
  );
}

export function Empty({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed px-6 py-10 text-center">
      <p className="font-semibold">{title}</p>
      {children ? (
        <div className="text-muted-foreground mx-auto mt-1 max-w-md text-sm">
          {children}
        </div>
      ) : null}
    </div>
  );
}

const FOCUSABLE =
  "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)";

/** A dialog. The keyboard stays inside it, and Escape closes it. */
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  // Read before anything inside takes the focus, to give it back at the end.
  const [opener] = useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );
  useEffect(() => {
    const el = box.current;
    if (el && !el.contains(document.activeElement)) el.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key !== "Tab" || !el) return;
      const all = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = all[0];
      const last = all.at(-1);
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === el)) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [opener]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="bg-background max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl p-6 outline-none sm:rounded-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="text-xl font-bold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-muted-foreground hover:bg-muted -mt-1 -mr-2 rounded-lg px-2 py-1 text-xl leading-none"
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Asks before something that is hard to undo. Both buttons say what they do. */
export function Confirm({
  title,
  confirm,
  keep,
  danger = true,
  pending,
  error,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  confirm: string;
  keep: string;
  danger?: boolean;
  pending?: boolean;
  error?: unknown;
  onConfirm: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="flex flex-col gap-3 text-sm">{children}</div>
      {error ? (
        <div className="mt-4">
          <Notice tone="red">{errorText(error)}</Notice>
        </div>
      ) : null}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {keep}
        </Button>
        <Button
          variant={danger ? "danger" : "primary"}
          disabled={pending}
          onClick={onConfirm}
        >
          {confirm}
        </Button>
      </div>
    </Modal>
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

/** "12 min ago", or the date once it is more than a day. */
export function ago(date: Date) {
  const min = minutesSince(date);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h ago`;
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** "Dec 24, 2026, 6:15 PM" */
export function dateTimeOf(date: Date) {
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function minutesSince(date: Date | null | undefined) {
  if (!date) return 0;
  return Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
}
