import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { cn } from "@opendash/ui";
import { errorText } from "@opendash/validators";

const buttonBase =
  "inline-flex items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50";
const buttonVariants = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  ghost:
    "border border-input-border bg-background text-foreground hover:bg-muted",
  danger:
    "border border-destructive/40 bg-background text-destructive hover:bg-destructive/5",
  quiet: "text-primary hover:bg-accent",
  /** Only for the button in a dialog that does the thing for good. */
  destroy: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
};
// At least 44px tall wherever a finger does the pressing.
const buttonSizes = {
  sm: "h-9 px-3 text-sm max-sm:h-11 pointer-coarse:h-11",
  md: "h-10 px-4 text-sm max-sm:h-11 pointer-coarse:h-11",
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
  optional,
  className,
  children,
}: {
  label: string;
  hint?: string;
  optional?: boolean;
  className?: string;
  /** One input, select or textarea. */
  children: React.ReactNode;
}) {
  const hintId = useId();
  return (
    <div className={cn("flex flex-col gap-1.5 text-sm", className)}>
      <label className="flex flex-col gap-1.5">
        <span className="font-medium">
          {label}
          {optional ? (
            <span className="text-muted-foreground font-normal">
              {" "}
              (optional)
            </span>
          ) : null}
        </span>
        {hint && isValidElement<{ "aria-describedby"?: string }>(children)
          ? cloneElement(children, { "aria-describedby": hintId })
          : children}
      </label>
      {hint ? (
        <p id={hintId} className="text-muted-foreground text-xs">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** 16px on phones, because Safari zooms the page into anything smaller. */
export const inputClass =
  "h-11 w-full rounded-lg border border-input-border bg-background px-3 text-base placeholder:text-muted-foreground aria-invalid:border-destructive sm:h-10 sm:text-sm pointer-coarse:h-11 pointer-coarse:text-base";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input {...props} className={cn(inputClass, className)} />;
}

export function Textarea({
  className,
  ...props
}: React.ComponentProps<"textarea">) {
  return (
    <textarea
      rows={3}
      {...props}
      className={cn(
        inputClass,
        "h-auto py-2 sm:h-auto pointer-coarse:h-auto",
        className,
      )}
    />
  );
}

/** A radio or checkbox with its words, where the whole row can be pressed. */
export function ChoiceRow({
  children,
  ...props
}: Omit<React.ComponentProps<"input">, "className">) {
  return (
    <label className="border-input-border has-checked:border-primary has-checked:bg-accent flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-4 py-2.5 text-sm">
      <input {...props} className="accent-primary size-5 shrink-0" />
      <span>{children}</span>
    </label>
  );
}

/** One of a few choices that stays pressed: filters, tips, minutes. */
export function ToggleChip({
  on,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"button">, "type"> & { on: boolean }) {
  return (
    <button
      {...props}
      type="button"
      aria-pressed={on}
      className={cn(
        "inline-flex h-11 items-center justify-center gap-1.5 rounded-full border px-4 text-sm font-semibold whitespace-nowrap transition-colors disabled:opacity-50",
        on
          ? "border-primary bg-accent text-accent-foreground ring-primary ring-1"
          : "border-input-border bg-background hover:bg-muted",
        className,
      )}
    >
      {on ? <Tick /> : null}
      {children}
    </button>
  );
}

export function Tick({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("size-3.5 shrink-0", className)}
    >
      <path d="m3 8.5 3.5 3.5L13 4.5" />
    </svg>
  );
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
        // The invisible edge makes it 44px to press.
        "relative h-7 w-12 shrink-0 rounded-full transition-colors before:absolute before:-inset-x-1 before:-inset-y-2 disabled:opacity-50",
        checked ? "bg-primary" : "bg-input-border",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 size-6 rounded-full bg-white shadow transition-transform",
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

/**
 * A dialog on the browser's own `<dialog>`, which keeps the keyboard inside,
 * makes the page behind it unreachable and closes on Escape. Clicking beside
 * it closes it too, but not once something was filled in.
 *
 * Mark the field to start in with `data-autofocus`.
 */
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const touched = useRef(false);
  const pressedBeside = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // Focus goes back here at the end.
    const opener = document.activeElement;
    if (!el.open) el.showModal();
    (el.querySelector<HTMLElement>("[data-autofocus]") ?? el).focus();
    return () => {
      el.close();
      // What opened it may be gone by now, such as a row that was removed.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
      else document.querySelector<HTMLElement>("main")?.focus();
    };
  }, []);
  return (
    <dialog
      ref={box}
      tabIndex={-1}
      aria-labelledby={heading}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      // Browsers close it themselves when Escape is pressed again.
      onClose={(e) => {
        if (e.currentTarget.isConnected && !e.currentTarget.open) onClose();
      }}
      onChange={() => (touched.current = true)}
      onPointerDown={(e) =>
        (pressedBeside.current = e.target === e.currentTarget)
      }
      onClick={(e) => {
        const at = e.target as HTMLElement;
        // Buttons inside a form, such as "Add a choice", change it as well.
        if (at.closest("form button")) touched.current = true;
        if (at === e.currentTarget && pressedBeside.current && !touched.current)
          onClose();
      }}
      className="bg-background text-foreground mx-auto mt-auto mb-0 max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-2xl p-0 text-left text-base font-normal whitespace-normal outline-none backdrop:bg-black/50 sm:mb-auto sm:max-w-lg sm:rounded-2xl"
    >
      <div className="p-5 sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 id={heading} className="text-xl font-bold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-muted-foreground hover:bg-muted -mt-2 -mr-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-2xl leading-none"
          >
            <span aria-hidden>×</span>
          </button>
        </div>
        {children}
      </div>
    </dialog>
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
          variant={danger ? "destroy" : "primary"}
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

/** A table that is wider than a phone scrolls by itself, also by keyboard. */
export function TableBox({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      // Relative, so hidden labels in the table scroll with it.
      className="relative overflow-x-auto rounded-xl border"
    >
      {children}
    </div>
  );
}
