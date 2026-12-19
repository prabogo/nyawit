import type { ReactNode } from "react";

import { Input, Textarea } from "./ui";
import { Combobox } from "./combobox";
import { SubmitButton } from "./submit-button";


export function ErrorBanner({ message }: { message: string | null | undefined }) {
  if (!message) {
    return null;
  }
  return (
    <p
      role="alert"
      className="mt-6 rounded-lg border border-error-200 bg-error-50 p-4 text-sm text-error-700 dark:border-error-900/60 dark:bg-error-900/20 dark:text-error-300"
    >
      {message}
    </p>
  );
}


const NOTICE_TONES = {
  warning:
    "border-warning-200 bg-warning-50 text-warning-700 dark:border-warning-900/60 dark:bg-warning-900/20 dark:text-warning-300",
  success:
    "border-success-200 bg-success-50 text-success-700 dark:border-success-900/60 dark:bg-success-900/20 dark:text-success-300",
} as const;

export function Notice({
  tone = "warning",
  className = "",
  children,
}: {
  tone?: keyof typeof NOTICE_TONES;
  className?: string;
  children: ReactNode;
}) {
  return (
    <p className={`rounded-lg border p-3 text-sm ${NOTICE_TONES[tone]} ${className}`}>
      {children}
    </p>
  );
}

export function Field({
  label,
  hint,
  children,
  size = "sm",
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  size?: "sm" | "md";
}) {
  return (
    <div className="block">
      <span
        className={
          size === "md"
            ? "text-sm font-semibold text-neutral-700 dark:text-neutral-200"
            : "text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400"
        }
      >
        {label}
      </span>
      {children}
      {hint ? (
        <span
          className={`mt-1.5 block ${
            size === "md"
              ? "text-sm text-neutral-500 dark:text-neutral-400"
              : "text-xs text-neutral-500 dark:text-neutral-400"
          }`}
        >
          {hint}
        </span>
      ) : null}
    </div>
  );
}

export function TextInput(props: {
  name: string;
  defaultValue?: string | null;
  placeholder?: string;
  required?: boolean;
  type?: string;
  min?: number;
  max?: number;
  step?: number;
  size?: "sm" | "md" | "lg";
}) {
  return (
    <Input
      className="mt-1.5"
      name={props.name}
      type={props.type ?? "text"}
      size={props.size}
      defaultValue={props.defaultValue ?? ""}
      placeholder={props.placeholder}
      required={props.required}
      min={props.min}
      max={props.max}
      step={props.step}
    />
  );
}

export function TextArea(props: {
  name: string;
  defaultValue?: string | null;
  placeholder?: string;
  rows?: number;
  mono?: boolean;
  size?: "md" | "lg";
}) {
  const scale = props.mono
    ? props.size === "lg"
      ? "font-mono text-sm"
      : "font-mono text-xs"
    : props.size === "lg"
      ? "text-base"
      : "";

  return (
    <Textarea
      className={`mt-1.5 ${scale}`}
      name={props.name}
      rows={props.rows ?? 4}
      defaultValue={props.defaultValue ?? ""}
      placeholder={props.placeholder}
    />
  );
}

export function SelectInput(props: {
  name: string;
  options: readonly { value: string; label: string }[];
  defaultValue?: string | null;
  allowEmpty?: boolean;
  emptyLabel?: string;
  label?: string;
  searchPlaceholder?: string;
}) {
  const fallback = props.allowEmpty ? "" : (props.options[0]?.value ?? "");

  return (
    <Combobox
      name={props.name}
      options={props.options}
      defaultValue={props.defaultValue ?? fallback}
      allowEmpty={props.allowEmpty}
      emptyLabel={props.emptyLabel}
      label={props.label}
      searchPlaceholder={props.searchPlaceholder}
    />
  );
}

export function DangerButton({
  action,
  name,
  value,
  label,
  title,
  hiddenFields,
}: {
  action: (formData: FormData) => Promise<void>;
  name: string;
  value: string;
  label: string;
  title: string;
  hiddenFields?: Record<string, string>;
}) {
  return (
    <form action={action}>
      <input type="hidden" name={name} value={value} />
      {Object.entries(hiddenFields ?? {}).map(([field, fieldValue]) => (
        <input key={field} type="hidden" name={field} value={fieldValue} />
      ))}
      <SubmitButton variant="danger" title={title}>
        {label}
      </SubmitButton>
    </form>
  );
}
