"use client";

import { useMemo, useState } from "react";

import { Autocomplete } from "./ui";
import { filterOptions, type ComboboxOption } from "@/lib/combobox";

export function Combobox({
  name,
  options,
  value: controlledValue,
  defaultValue,
  onChange,
  allowEmpty = false,
  emptyLabel = "None",
  label,
  placeholder,
  searchPlaceholder = "Search…",
  ariaLabel,
  disabled = false,
  required = false,
  size = "md",
  className,
}: {
  name?: string;
  options: readonly ComboboxOption[];
  value?: string;
  defaultValue?: string | null;
  onChange?: (value: string) => void;
  allowEmpty?: boolean;
  emptyLabel?: string;
  label?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  required?: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const [uncontrolled, setUncontrolled] = useState(defaultValue ?? "");
  const value = controlledValue ?? uncontrolled;

  const allOptions = useMemo<ComboboxOption[]>(() => {
    const mapped = options.map((option) => ({ ...option }));
    return allowEmpty ? [{ value: "", label: emptyLabel }, ...mapped] : mapped;
  }, [allowEmpty, emptyLabel, options]);

  function handleChange(next: string | undefined) {
    const resolved = next ?? "";
    if (controlledValue === undefined) {
      setUncontrolled(resolved);
    }
    onChange?.(resolved);
  }

  return (
    <div className={className ?? "mt-1.5"}>
      {name ? (
        <input type="hidden" name={name} value={value} required={required} />
      ) : null}
      <Autocomplete
        options={allOptions}
        value={value}
        onChange={handleChange}
        label={label}
        placeholder={searchPlaceholder}
        ariaLabel={ariaLabel}
        disabled={disabled}
        size={size}
        filterOption={(option, input) =>
          filterOptions(allOptions, input).some((entry) => entry.value === option.value)
        }
        noOptionsMessage={`No option matches “${placeholder ?? searchPlaceholder}”.`}
      />
    </div>
  );
}
