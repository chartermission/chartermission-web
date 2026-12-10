"use client";

import { useId, useState, type ReactNode } from "react";
import { Icon, cn } from "@chartermission/ui";
import { selectClasses } from "@/components/ambassadors/modal";
import { TextField, inputClasses } from "@/components/form-field";
import { useT } from "@/i18n/client";

/*
 * Inputs for the competition configurator. They are controlled by the draft settings; a number
 * field keeps what is typed until it is a number, and hands NaN up meanwhile so the schema
 * check reports it next to the field.
 */

/** One configurator section: title, what it controls, and its fields. */
export function ConfigCard({ id, title, description, children, actions }: { id?: string; title: string; description?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-card border border-line bg-card px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id={id} className="text-h3 text-ink">
            {title}
          </h2>
          {description && <p className="text-sm text-secondary">{description}</p>}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** A switch written as a labelled checkbox with a note (the console's settings style). */
export function Toggle({
  checked,
  onChange,
  label,
  note,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: ReactNode;
  note?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <label className={cn("flex items-start gap-3 rounded-lg border border-line px-3 py-2.5", disabled ? "opacity-60" : "cursor-pointer hover:bg-muted/40", className)}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-primary" />
      <span className="flex flex-col gap-0.5">
        <span className="text-sm font-medium text-ink">{label}</span>
        {note && <span className="text-xs text-secondary">{note}</span>}
      </span>
    </label>
  );
}

const show = (value: number | null) => (value === null || Number.isNaN(value) ? "" : String(value));
const same = (a: number | null, b: number | null) => Object.is(a, b) || (a !== null && b !== null && Number.isNaN(a) && Number.isNaN(b));

function parse(text: string, nullable: boolean): number | null {
  const trimmed = text.trim().replace(",", ".");
  if (trimmed === "") return nullable ? null : NaN;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : NaN;
}

type NumberProps = {
  label: ReactNode;
  value: number | null;
  onChange: (value: number | null) => void;
  /** Blank means null ("no limit"). */
  nullable?: boolean;
  min?: number;
  max?: number;
  step?: number;
  hint?: ReactNode;
  error?: string | null;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  /** Hide the label visually (tables). */
  hideLabel?: boolean;
};

/** A number input. Hands NaN up while the text isn't a number, so validation can say so. */
export function NumberField({ label, value, onChange, nullable = false, min, max, step = 1, hint, error, disabled, placeholder, className, hideLabel }: NumberProps) {
  const [text, setText] = useState(show(value));
  const [seen, setSeen] = useState<number | null>(value);
  // The value changed from outside (reset, discard, sorting): show it.
  if (!same(seen, value)) {
    setSeen(value);
    if (!same(parse(text, nullable), value)) setText(show(value));
  }
  const input = {
    type: "number",
    inputMode: step % 1 === 0 ? ("numeric" as const) : ("decimal" as const),
    min,
    max,
    step,
    disabled,
    placeholder,
    value: text,
    onChange: (e: { target: { value: string } }) => {
      setText(e.target.value);
      const next = parse(e.target.value, nullable);
      setSeen(next);
      onChange(next);
    },
  };
  if (hideLabel) return <BareNumber label={label} error={error} className={className} input={input} />;
  return <TextField label={label} hint={hint} error={error} className={className} {...input} />;
}

function BareNumber({ label, error, className, input }: { label: ReactNode; error?: string | null; className?: string; input: Record<string, unknown> }) {
  const id = useId();
  return (
    <span className={cn("flex flex-col gap-1", className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined} className={inputClasses(!!error, "py-1.5")} {...input} />
      {error && (
        <span id={`${id}-error`} role="alert" className="flex items-center gap-1 text-xs text-error">
          <Icon name="alert" size={12} />
          {error}
        </span>
      )}
    </span>
  );
}

/** A labelled select. Options are English labels; the page translates them. */
export function SelectField<V extends string | number>({
  label,
  value,
  options,
  onChange,
  hint,
  error,
  disabled,
  hideLabel,
  className,
}: {
  label: ReactNode;
  value: V;
  options: readonly { value: V; label: string }[];
  onChange: (value: V) => void;
  hint?: ReactNode;
  error?: string | null;
  disabled?: boolean;
  hideLabel?: boolean;
  className?: string;
}) {
  const t = useT();
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "text-label text-ink"}>
        {label}
      </label>
      <span className="relative">
        <select
          id={id}
          value={String(value)}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            const picked = options.find((o) => String(o.value) === e.target.value);
            if (picked) onChange(picked.value);
          }}
          className={cn(selectClasses(!!error), hideLabel && "py-1.5", "disabled:opacity-60")}
        >
          {!options.some((o) => String(o.value) === String(value)) && <option value={String(value)}>{String(value)}</option>}
          {options.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>
              {t(o.label)}
            </option>
          ))}
        </select>
        <Icon name="chevron-down" size={14} className="pointer-events-none absolute inset-y-0 right-3 my-auto h-fit text-secondary" />
      </span>
      {error ? (
        <p id={`${id}-error`} role="alert" className="flex items-center gap-1.5 text-xs text-error">
          <Icon name="alert" size={14} />
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-secondary">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** A plain text input inside a table row or list (visually unlabelled). */
export function BareText({
  label,
  value,
  onChange,
  error,
  maxLength,
  placeholder,
  disabled,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  maxLength?: number;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <span className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        id={id}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={inputClasses(!!error, "py-1.5")}
      />
      {error && (
        <span id={`${id}-error`} role="alert" className="flex items-center gap-1 text-xs text-error">
          <Icon name="alert" size={12} />
          {error}
        </span>
      )}
    </span>
  );
}

/** A small icon button for list rows (remove, move). */
export function RowButton({ icon, label, onClick, disabled, danger, className }: { icon: "x" | "chevron-down" | "trash"; label: string; onClick: () => void; disabled?: boolean; danger?: boolean; className?: string }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn("rounded-md p-1.5 text-secondary disabled:opacity-30", danger ? "hover:bg-error-light hover:text-error" : "hover:bg-muted hover:text-ink", className)}
    >
      <Icon name={icon} size={16} label={label} />
    </button>
  );
}
