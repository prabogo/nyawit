"use client";

import {
  Badge as RadixBadge,
  Button as RadixButton,
  Card as RadixCard,
  Spinner as RadixSpinner,
  Table,
  Theme,
} from "@radix-ui/themes";
import type {
  ColumnDef,
  ColumnFiltersState,
  FilterFn,
  PaginationState,
  SortingState,
} from "@tanstack/react-table";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { clsx, type ClassValue } from "clsx";
import Image from "next/image";
import Link from "next/link";
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { twMerge } from "tailwind-merge";

import { MoonIcon, SunIcon } from "./icons";
import type { ThemeName } from "@/lib/theme";


export type { ColumnDef } from "@tanstack/react-table";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export type BadgeVariant = "default" | "success" | "warning" | "error" | "info";

const BADGE_COLORS: Record<BadgeVariant, "gray" | "green" | "amber" | "red" | "blue"> = {
  default: "gray",
  success: "green",
  warning: "amber",
  error: "red",
  info: "blue",
};

export function Badge({
  variant = "default",
  className,
  children,
}: {
  variant?: BadgeVariant;
  className?: string;
  children: ReactNode;
}) {
  return (
    <RadixBadge
      color={BADGE_COLORS[variant]}
      variant="soft"
      radius="full"
      className={cn("font-medium", className)}
    >
      {children}
    </RadixBadge>
  );
}

type ButtonVariant = "default" | "outline" | "ghost" | "danger";
type ButtonSize = "sm" | "md" | "lg";

type ButtonProps = Omit<ComponentPropsWithoutRef<"button">, "color"> & {
  asChild?: boolean;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    asChild,
    variant = "default",
    size = "md",
    loading,
    fullWidth,
    leftIcon,
    rightIcon,
    className,
    children,
    type,
    ...props
  },
  ref,
) {
  const radixVariant =
    variant === "outline" ? "outline" : variant === "ghost" ? "ghost" : "solid";
  const color: "red" | "gray" | undefined =
    variant === "danger" ? "red" : variant === "default" ? undefined : "gray";
  const radixSize = size === "sm" ? "1" : size === "lg" ? "3" : "2";

  if (asChild) {
    return (
      <RadixButton
        ref={ref}
        asChild
        variant={radixVariant}
        color={color}
        size={radixSize}
        loading={loading}
        className={cn(fullWidth && "w-full", className)}
        {...props}
      >
        {children}
      </RadixButton>
    );
  }

  return (
    <RadixButton
      ref={ref}
      variant={radixVariant}
      color={color}
      size={radixSize}
      loading={loading}
      type={type ?? "button"}
      className={cn(fullWidth && "w-full", className)}
      {...props}
    >
      {leftIcon}
      {children}
      {rightIcon}
    </RadixButton>
  );
});

type CardVariant = "default" | "filled" | "elevated";

export function Card({
  variant = "default",
  hoverable = false,
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<"div"> & {
  variant?: CardVariant;
  hoverable?: boolean;
}) {
  return (
    <RadixCard
      variant={variant === "filled" ? "classic" : "surface"}
      className={cn(
        "p-0",
        variant === "elevated" && "shadow-lg",
        hoverable &&
          "transition duration-150 hover:-translate-y-0.5 hover:shadow-md",
        className,
      )}
      {...props}
    >
      {children}
    </RadixCard>
  );
}

export function CardHeader({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<"div">) {
  return (
    <div className={cn("px-5 pt-5", className)} {...props}>
      {children}
    </div>
  );
}

export function CardBody({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<"div">) {
  return (
    <div className={cn("p-5", className)} {...props}>
      {children}
    </div>
  );
}

export function CardTitle({
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<"h3">) {
  return (
    <h3
      className={cn(
        "text-base font-semibold text-neutral-900 dark:text-neutral-50",
        className,
      )}
      {...props}
    >
      {children}
    </h3>
  );
}

type InputSize = "sm" | "md" | "lg";

const INPUT_SCALE: Record<InputSize, string> = {
  sm: "h-8 px-2.5 text-xs",
  md: "h-9 px-3 text-sm",
  lg: "h-11 px-4 text-[15px]",
};

type InputProps = Omit<ComponentPropsWithoutRef<"input">, "size"> & {
  size?: InputSize;
  error?: string;
};

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { size = "md", error, className, ...props },
  ref,
) {
  return (
    <div className="w-full">
      <input
        ref={ref}
        className={cn(
          "w-full rounded-lg border bg-white text-neutral-900 placeholder:text-neutral-400 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-60 read-only:bg-neutral-50 read-only:text-neutral-500 dark:bg-neutral-900 dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:read-only:bg-neutral-800 dark:read-only:text-neutral-400",
          error
            ? "border-error-500 dark:border-error-500"
            : "border-neutral-300 dark:border-neutral-700",
          INPUT_SCALE[size],
          className,
        )}
        {...props}
      />
      {error ? (
        <p className="mt-1 text-xs text-error-600 dark:text-error-400">{error}</p>
      ) : null}
    </div>
  );
});

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  ComponentPropsWithoutRef<"textarea">
>(function Textarea({ className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(
        "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:placeholder:text-neutral-500",
        className,
      )}
      {...props}
    />
  );
});

export function Spinner({
  size = "md",
  className,
}: {
  size?: ButtonSize;
  className?: string;
}) {
  const radixSize = size === "sm" ? "1" : size === "lg" ? "3" : "2";
  return <RadixSpinner size={radixSize} className={className} />;
}

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-50">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 max-w-3xl text-sm text-neutral-500 dark:text-neutral-400">
            {description}
          </p>
        ) : null}
      </div>
      {children}
    </header>
  );
}

type MetricTone = "default" | "primary" | "accent" | "success" | "error" | "warning";

const METRIC_TONES: Record<MetricTone, string> = {
  default:
    "border-neutral-200 bg-white text-neutral-900 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-50",
  primary:
    "border-primary-200 bg-primary-50 text-primary-900 dark:border-primary-900/60 dark:bg-primary-900/30 dark:text-primary-100",
  accent:
    "border-accent-200 bg-accent-50 text-accent-900 dark:border-accent-900/60 dark:bg-accent-900/30 dark:text-accent-100",
  success:
    "border-success-200 bg-success-50 text-success-900 dark:border-success-900/60 dark:bg-success-900/30 dark:text-success-100",
  error:
    "border-error-200 bg-error-50 text-error-900 dark:border-error-900/60 dark:bg-error-900/30 dark:text-error-100",
  warning:
    "border-warning-200 bg-warning-50 text-warning-900 dark:border-warning-900/60 dark:bg-warning-900/30 dark:text-warning-100",
};

export function MetricCard({
  label,
  value,
  tone = "default",
  icon,
}: {
  label: string;
  value: ReactNode;
  tone?: MetricTone;
  icon?: ReactNode;
}) {
  return (
    <div className={cn("rounded-2xl border p-4", METRIC_TONES[tone])}>
      <div className="flex items-start justify-between gap-3">
        <span className="text-xs font-medium uppercase tracking-wide opacity-70">
          {label}
        </span>
        {icon ? <span className="shrink-0 opacity-70">{icon}</span> : null}
      </div>
      <p className="mt-2 text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

export function MetricCardGroup({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-4", className)}>
      {children}
    </div>
  );
}

export type AutocompleteOption = { value: string; label: string };

type AutocompleteSize = "sm" | "md" | "lg";

const AUTOCOMPLETE_SCALE: Record<AutocompleteSize, string> = {
  sm: "h-8 px-2.5 text-xs",
  md: "h-9 px-3 text-sm",
  lg: "h-11 px-3 text-[15px]",
};

const AUTOCOMPLETE_OPTION_SCALE: Record<AutocompleteSize, string> = {
  sm: "px-2.5 py-1 text-xs",
  md: "px-3 py-1.5 text-sm",
  lg: "px-3 py-2 text-sm",
};

export function Autocomplete({
  options,
  value,
  onChange,
  label,
  placeholder,
  filterOption,
  noOptionsMessage = "No options",
  size = "md",
  disabled = false,
  ariaLabel,
}: {
  options: readonly AutocompleteOption[];
  value?: string;
  onChange: (next: string | undefined) => void;
  label?: string;
  placeholder?: string;
  filterOption?: (option: AutocompleteOption, input: string) => boolean;
  noOptionsMessage?: string;
  size?: AutocompleteSize;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const listboxId = useId();
  const selected = options.find((option) => option.value === value);

  const filtered = useMemo(() => {
    if (query.trim() === "") return options;
    const matches =
      filterOption ??
      ((option: AutocompleteOption, input: string) =>
        option.label.toLowerCase().includes(input.toLowerCase()));
    return options.filter((option) => matches(option, query));
  }, [options, query, filterOption]);

  function close() {
    setOpen(false);
    setQuery("");
  }

  return (
    <div data-testid="autocomplete-root" className="relative">
      {label ? (
        <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          {label}
        </label>
      ) : null}
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-label={ariaLabel}
        disabled={disabled}
        autoComplete="off"
        value={open ? query : (selected?.label ?? "")}
        placeholder={placeholder}
        onFocus={() => {
          if (disabled) return;
          setOpen(true);
          setQuery("");
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onBlur={() => window.setTimeout(close, 120)}
        onKeyDown={(event) => {
          if (event.key === "Escape") close();
        }}
        className={cn(
          "w-full rounded-lg border border-neutral-300 bg-white text-neutral-900 placeholder:text-neutral-400 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:placeholder:text-neutral-500",
          AUTOCOMPLETE_SCALE[size],
        )}
      />
      <ul
        id={listboxId}
        role="listbox"
        hidden={!open}
        className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-neutral-200 bg-white py-1 shadow-lg dark:border-neutral-800 dark:bg-neutral-900"
      >
        {filtered.length === 0 ? (
          <li className="px-3 py-2 text-xs text-neutral-500 dark:text-neutral-400">
            {noOptionsMessage}
          </li>
        ) : (
          filtered.map((option) => (
            <li key={option.value}>
              <button
                type="button"
                role="option"
                aria-selected={option.value === value}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange(option.value);
                  close();
                }}
                className={cn(
                  "block w-full text-left",
                  AUTOCOMPLETE_OPTION_SCALE[size],
                  option.value === value
                    ? "bg-primary-50 font-medium text-primary-700 dark:bg-primary-900/30 dark:text-primary-200"
                    : "text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800",
                )}
              >
                {option.label}
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}

export type ColumnFilter =
  | {
      type: "select";
      placeholder?: string;
      options: readonly { value: string; label: string }[];
    }
  | { type: "text"; placeholder?: string }
  | { type: "boolean"; trueLabel?: string; falseLabel?: string }
  | { type: "daterange" };

export type ColumnFilterConfig = {
  columnId: string;
  label: string;
  filter: ColumnFilter;
  defaultValue?: string;
};

export type RowAction = {
  id: string;
  label: string;
  onClick: () => void;
};

type DataTableProps<T> = {
  columns: ColumnDef<T>[];
  data: T[];
  enableSearch?: boolean;
  searchPlaceholder?: string;
  initialPageSize?: number;
  columnFilters?: readonly ColumnFilterConfig[];
  rowActions?: (row: T) => RowAction[];
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
};

type DateRange = { from?: string; to?: string };

function columnIdOf<T>(column: ColumnDef<T>): string | undefined {
  if ("id" in column && typeof column.id === "string") return column.id;
  if ("accessorKey" in column && typeof column.accessorKey === "string") {
    return column.accessorKey;
  }
  return undefined;
}

function makeFilterFn<T>(filter: ColumnFilter): FilterFn<T> {
  if (filter.type === "select" || filter.type === "boolean") {
    return (row, columnId, value) =>
      value === undefined ||
      value === "" ||
      String(row.getValue(columnId)) === String(value);
  }

  if (filter.type === "text") {
    return (row, columnId, value) => {
      const query = String(value ?? "").trim().toLowerCase();
      if (query === "") return true;
      return String(row.getValue(columnId) ?? "")
        .toLowerCase()
        .includes(query);
    };
  }

  return (row, columnId, value) => {
    const range = (value ?? {}) as DateRange;
    if (!range.from && !range.to) return true;
    const day = String(row.getValue(columnId) ?? "").slice(0, 10);
    if (day === "") return false;
    if (range.from && day < range.from) return false;
    if (range.to && day > range.to) return false;
    return true;
  };
}

const FILTER_INPUT_CLASS =
  "h-9 w-full rounded-lg border border-neutral-300 bg-white px-2.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:placeholder:text-neutral-500";

function FilterControl({
  config,
  value,
  onChange,
}: {
  config: ColumnFilterConfig;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { filter, label } = config;

  if (filter.type === "daterange") {
    const range = (value ?? {}) as DateRange;
    return (
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
          {label}
        </span>
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            aria-label={`${label} from`}
            value={range.from ?? ""}
            onChange={(event) => onChange({ ...range, from: event.target.value })}
            className={FILTER_INPUT_CLASS}
          />
          <span aria-hidden="true" className="text-neutral-400">
            –
          </span>
          <input
            type="date"
            aria-label={`${label} to`}
            value={range.to ?? ""}
            onChange={(event) => onChange({ ...range, to: event.target.value })}
            className={FILTER_INPUT_CLASS}
          />
        </div>
      </div>
    );
  }

  const current = typeof value === "string" ? value : "";

  if (filter.type === "text") {
    return (
      <label className="flex min-w-[10rem] flex-col gap-1">
        <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
          {label}
        </span>
        <input
          type="search"
          value={current}
          placeholder={filter.placeholder}
          onChange={(event) => onChange(event.target.value)}
          className={FILTER_INPUT_CLASS}
        />
      </label>
    );
  }

  const options =
    filter.type === "select"
      ? [
          { value: "", label: filter.placeholder ?? "All" },
          ...filter.options,
        ]
      : [
          { value: "", label: "Any" },
          { value: "true", label: filter.trueLabel ?? "Yes" },
          { value: "false", label: filter.falseLabel ?? "No" },
        ];

  return (
    <div className="flex min-w-[10rem] flex-col gap-1">
      <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
        {label}
      </span>
      <Autocomplete
        options={options}
        value={current}
        onChange={(next) => onChange(next ?? "")}
        ariaLabel={label}
        placeholder="Search…"
      />
    </div>
  );
}

function RowActionsMenu({ actions }: { actions: readonly RowAction[] }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(
    null,
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = menuRef.current?.offsetWidth ?? 176;
    const menuHeight =
      menuRef.current?.offsetHeight ?? actions.length * 32 + 8;
    const gap = 4;
    const opensAbove =
      window.innerHeight - rect.bottom < menuHeight + gap &&
      rect.top > menuHeight + gap;
    const left = Math.min(
      Math.max(8, rect.right - menuWidth),
      window.innerWidth - menuWidth - 8,
    );
    const top = opensAbove
      ? rect.top - menuHeight - gap
      : rect.bottom + gap;
    setPosition({ top, left });
  }, [actions.length]);

  useEffect(() => {
    if (!open) return;

    updatePosition();

    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    function handleReflow() {
      updatePosition();
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleReflow);
    window.addEventListener("scroll", handleReflow, true);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleReflow);
      window.removeEventListener("scroll", handleReflow, true);
    };
  }, [open, updatePosition]);

  if (actions.length === 0) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }
          updatePosition();
          setOpen(true);
        }}
        className="cursor-pointer list-none rounded-md px-2 py-1 text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
      >
        <span aria-hidden="true">⋯</span>
        <span className="sr-only">Actions</span>
      </button>
      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              style={{
                position: "fixed",
                top: position.top,
                left: position.left,
              }}
              className="z-50 w-44 rounded-lg border border-neutral-200 bg-white py-1 shadow-lg dark:border-neutral-800 dark:bg-neutral-900"
            >
              {actions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    action.onClick();
                  }}
                  className="block w-full px-3 py-1.5 text-left text-xs text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                >
                  {action.label}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

export function DataTable<T>({
  columns,
  data,
  enableSearch = false,
  searchPlaceholder,
  initialPageSize = 10,
  columnFilters,
  rowActions,
  onRowClick,
  empty,
}: DataTableProps<T>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: initialPageSize,
  });
  const [filters, setFilters] = useState<ColumnFiltersState>(() =>
    (columnFilters ?? []).flatMap((config) =>
      config.defaultValue !== undefined
        ? [{ id: config.columnId, value: config.defaultValue }]
        : [],
    ),
  );

  const tableColumns = useMemo<ColumnDef<T>[]>(() => {
    if (!columnFilters || columnFilters.length === 0) return columns;

    return columns.map((column) => {
      const id = columnIdOf(column);
      const config = columnFilters.find((entry) => entry.columnId === id);
      return config ? { ...column, filterFn: makeFilterFn<T>(config.filter) } : column;
    });
  }, [columns, columnFilters]);

  const table = useReactTable<T>({
    data,
    columns: tableColumns,
    state: { sorting, columnFilters: filters, globalFilter, pagination },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    onPaginationChange: setPagination,
    globalFilterFn: "includesString",
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  function updateFilter(id: string, value: unknown) {
    setFilters((current) => {
      const rest = current.filter((entry) => entry.id !== id);
      const range = value as DateRange | undefined;
      const isEmpty =
        value === undefined ||
        value === "" ||
        (typeof value === "object" &&
          value !== null &&
          !range?.from &&
          !range?.to);
      return isEmpty ? rest : [...rest, { id, value }];
    });
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  }

  const rows = table.getRowModel().rows;
  const filteredCount = table.getFilteredRowModel().rows.length;
  const { pageIndex, pageSize } = table.getState().pagination;
  const firstRow = filteredCount === 0 ? 0 : pageIndex * pageSize + 1;
  const lastRow = Math.min(filteredCount, (pageIndex + 1) * pageSize);
  const columnCount = tableColumns.length + (rowActions ? 1 : 0);
  const hasFilterStrip = enableSearch || (columnFilters?.length ?? 0) > 0;

  return (
    <div className="space-y-3">
      {hasFilterStrip ? (
        <div className="flex flex-wrap items-end gap-3">
          {enableSearch ? (
            <label className="flex min-w-[14rem] flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Search
              </span>
              <input
                type="search"
                value={globalFilter}
                placeholder={searchPlaceholder ?? "Search…"}
                onChange={(event) => {
                  setGlobalFilter(event.target.value);
                  setPagination((current) => ({ ...current, pageIndex: 0 }));
                }}
                className={FILTER_INPUT_CLASS}
              />
            </label>
          ) : null}

          {columnFilters?.map((config) => (
            <FilterControl
              key={config.columnId}
              config={config}
              value={filters.find((entry) => entry.id === config.columnId)?.value}
              onChange={(value) => updateFilter(config.columnId, value)}
            />
          ))}
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-neutral-200 dark:border-neutral-800">
        <Table.Root size="1" variant="ghost">
          <Table.Header>
            {table.getHeaderGroups().map((group) => (
              <Table.Row key={group.id}>
                {group.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  return (
                    <Table.ColumnHeaderCell
                      key={header.id}
                      onClick={
                        canSort ? header.column.getToggleSortingHandler() : undefined
                      }
                      className={cn(
                        "whitespace-nowrap bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:bg-neutral-900 dark:text-neutral-400",
                        canSort && "cursor-pointer select-none",
                      )}
                    >
                      <span className="inline-flex items-center gap-1">
                        {header.isPlaceholder
                          ? null
                          : flexRender(
                              header.column.columnDef.header,
                              header.getContext(),
                            )}
                        {header.column.getIsSorted() === "asc"
                          ? "↑"
                          : header.column.getIsSorted() === "desc"
                            ? "↓"
                            : null}
                      </span>
                    </Table.ColumnHeaderCell>
                  );
                })}
                {rowActions ? (
                  <Table.ColumnHeaderCell className="w-px bg-neutral-50 dark:bg-neutral-900">
                    <span className="sr-only">Actions</span>
                  </Table.ColumnHeaderCell>
                ) : null}
              </Table.Row>
            ))}
          </Table.Header>
          <Table.Body>
            {rows.length === 0 ? (
              <Table.Row>
                <Table.Cell colSpan={columnCount} className="p-0">
                  {empty ?? (
                    <p className="p-8 text-center text-sm text-neutral-500 dark:text-neutral-400">
                      No results.
                    </p>
                  )}
                </Table.Cell>
              </Table.Row>
            ) : (
              rows.map((row) => (
                <Table.Row
                  key={row.id}
                  onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                  className={cn(
                    onRowClick &&
                      "cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/60",
                  )}
                >
                  {row.getVisibleCells().map((cell) => (
                    <Table.Cell
                      key={cell.id}
                      className={cn(
                        "align-top text-sm text-neutral-700 dark:text-neutral-300",
                        cell.column.columnDef.meta?.truncate && "max-w-[24rem]",
                      )}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </Table.Cell>
                  ))}
                  {rowActions ? (
                    <Table.Cell
                      className="whitespace-nowrap align-top"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <RowActionsMenu actions={rowActions(row.original)} />
                    </Table.Cell>
                  ) : null}
                </Table.Row>
              ))
            )}
          </Table.Body>
        </Table.Root>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-500 dark:text-neutral-400">
        <span>
          {filteredCount === 0
            ? "No results"
            : `Showing ${firstRow}–${lastRow} of ${filteredCount}`}
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!table.getCanPreviousPage()}
            onClick={() => table.previousPage()}
          >
            Previous
          </Button>
          <span>
            Page {pageIndex + 1} of {Math.max(1, table.getPageCount())}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!table.getCanNextPage()}
            onClick={() => table.nextPage()}
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}

export type BreadcrumbItem = { label: string; href?: string };

export type UserMenuItem = {
  label: string;
  href?: string;
  danger?: boolean;
  separator?: boolean;
  onClick?: () => void;
};

export type UserData = {
  name: string;
  email?: string;
  menuItems?: UserMenuItem[];
};

export type SidebarNavItemData = {
  id?: string;
  label: string;
  icon?: ReactNode;
  badge?: string | number;
  active?: boolean;
  onClick?: () => void;
  children?: SidebarNavItemData[];
};

export type SidebarSectionData = {
  title?: string;
  items: SidebarNavItemData[];
};

type ContentMaxWidth = "sm" | "md" | "lg" | "xl" | "2xl";

const CONTENT_WIDTHS: Record<ContentMaxWidth, string> = {
  sm: "max-w-3xl",
  md: "max-w-5xl",
  lg: "max-w-6xl",
  xl: "max-w-7xl",
  "2xl": "max-w-[96rem]",
};

function Chevron({ expanded }: { expanded: boolean }) {
  return (
    <svg
      className={cn(
        "h-3.5 w-3.5 shrink-0 text-neutral-400 transition-transform duration-200",
        expanded && "rotate-180",
      )}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
    </svg>
  );
}

function SidebarNavItem({
  item,
  depth = 0,
}: {
  item: SidebarNavItemData;
  depth?: number;
}) {
  const childItems = item.children ?? [];
  const hasChildren = childItems.length > 0;
  const childActive = childItems.some((child) => child.active);
  const [open, setOpen] = useState(false);
  const expanded = open || childActive;
  const groupActive = Boolean(item.active) || childActive;

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          if (hasChildren) {
            setOpen((current) => !current);
            return;
          }
          item.onClick?.();
        }}
        aria-current={item.active ? "page" : undefined}
        aria-expanded={hasChildren ? expanded : undefined}
        className={cn(
          "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors",
          groupActive
            ? "bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-200"
            : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100",
          depth > 0 && "pl-8",
        )}
      >
        {item.icon ? (
          <span className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center">
            {item.icon}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        {item.badge !== undefined ? (
          <span
            className={cn(
              "shrink-0 rounded-full px-1.5 py-px text-[10.5px] font-semibold",
              groupActive
                ? "bg-accent-500 text-white"
                : "border border-neutral-200 bg-neutral-100 text-neutral-600 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
            )}
          >
            {item.badge}
          </span>
        ) : null}
        {hasChildren ? <Chevron expanded={expanded} /> : null}
      </button>

      {hasChildren && expanded ? (
        <ul className="mt-1 space-y-1">
          {childItems.map((child) => (
            <li key={child.id ?? child.label}>
              <SidebarNavItem item={child} depth={depth + 1} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function LayoutHeader({
  breadcrumb,
  user,
  onLogout,
  signOutPending = false,
}: {
  breadcrumb: BreadcrumbItem[];
  user: UserData;
  onLogout?: () => void;
  signOutPending?: boolean;
}) {
  return (
    <header className="col-span-full flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 bg-white px-4 py-3 sm:px-6 dark:border-neutral-800 dark:bg-neutral-900">
      <nav aria-label="Breadcrumb" className="min-w-0">
        <ol className="flex flex-wrap items-center gap-1 text-sm">
          {breadcrumb.map((item, index) => (
            <li
              key={`${item.label}-${index}`}
              className="flex items-center gap-1"
            >
              {index > 0 ? (
                <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-600">
                  /
                </span>
              ) : null}
              {item.href ? (
                <Link
                  href={item.href}
                  className="text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
                >
                  {item.label}
                </Link>
              ) : (
                <span className="font-medium text-neutral-900 dark:text-neutral-100">
                  {item.label}
                </span>
              )}
            </li>
          ))}
        </ol>
      </nav>

      <div className="flex items-center gap-3">
        {user.name ? (
          <div className="text-right">
            <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
              {user.name}
            </p>
            {user.email ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {user.email}
              </p>
            ) : null}
          </div>
        ) : null}
        {user.menuItems?.length ? (
          <nav aria-label="Account" className="flex items-center gap-2">
            {user.menuItems.map((item, index) =>
              item.separator ? (
                <span
                  key={`separator-${index}`}
                  aria-hidden="true"
                  className="h-4 w-px bg-neutral-200 dark:bg-neutral-700"
                />
              ) : item.href ? (
                <Link
                  key={item.label}
                  href={item.href}
                  className={cn(
                    "text-sm hover:underline",
                    item.danger
                      ? "text-error-600 dark:text-error-400"
                      : "text-neutral-600 dark:text-neutral-300",
                  )}
                >
                  {item.label}
                </Link>
              ) : (
                <button
                  key={item.label}
                  type="button"
                  onClick={item.onClick}
                  className={cn(
                    "text-sm hover:underline",
                    item.danger
                      ? "text-error-600 dark:text-error-400"
                      : "text-neutral-600 dark:text-neutral-300",
                  )}
                >
                  {item.label}
                </button>
              ),
            )}
          </nav>
        ) : null}
        <ThemeToggle />
        {onLogout ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onLogout}
            loading={signOutPending}
            disabled={signOutPending}
          >
            {signOutPending ? "Signing out…" : "Sign out"}
          </Button>
        ) : null}
      </div>
    </header>
  );
}

function LayoutSidebar({
  brand,
  sections,
}: {
  brand: { name: string; service?: string; href?: string; iconSrc?: string };
  sections: SidebarSectionData[];
}) {
  const brandText = (
    <span className="min-w-0">
      <span className="block text-sm font-bold tracking-tight text-neutral-900 dark:text-neutral-50">
        {brand.name}
      </span>
      {brand.service ? (
        <span className="block text-xs text-neutral-500 dark:text-neutral-400">
          {brand.service}
        </span>
      ) : null}
    </span>
  );

  return (
    <aside className="col-span-full row-start-2 hidden border-r border-neutral-200 bg-white px-3 py-4 lg:col-span-1 lg:col-start-1 lg:block dark:border-neutral-800 dark:bg-neutral-900">
      <div className="mb-6 flex items-center gap-2 px-2">
        {brand.iconSrc ? (
          <Image
            src={brand.iconSrc}
            alt=""
            width={28}
            height={28}
            className="h-7 w-7 shrink-0"
            unoptimized
          />
        ) : null}
        {brand.href ? (
          <Link href={brand.href} className="min-w-0">
            {brandText}
          </Link>
        ) : (
          brandText
        )}
      </div>

      <nav aria-label="Sections" className="space-y-6">
        {sections.map((section, index) => (
          <div key={section.title ?? index}>
            {section.title ? (
              <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wide text-neutral-400 dark:text-neutral-500">
                {section.title}
              </p>
            ) : null}
            <ul className="space-y-1">
              {section.items.map((item) => (
                <li key={item.id ?? item.label}>
                  <SidebarNavItem item={item} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}

function LayoutContent({
  maxWidth = "xl",
  children,
}: {
  maxWidth?: ContentMaxWidth;
  children: ReactNode;
}) {
  return (
    <main className="col-span-full row-start-2 min-h-0 overflow-y-auto px-4 py-6 sm:px-6 lg:col-span-1 lg:col-start-2">
      <div className={cn("mx-auto w-full", CONTENT_WIDTHS[maxWidth])}>
        {children}
      </div>
    </main>
  );
}

function LayoutFooter({ copyright }: { copyright: string }) {
  return (
    <footer className="layout-footer col-span-full border-t border-neutral-200 bg-white px-4 py-3 text-xs text-neutral-500 sm:px-6 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
      {copyright}
    </footer>
  );
}

function LayoutRoot({ children }: { children: ReactNode }) {
  return (
    <div className="grid h-full min-h-screen grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] lg:grid-cols-[16rem_minmax(0,1fr)]">
      {children}
    </div>
  );
}

export const Layout = Object.assign(LayoutRoot, {
  Header: LayoutHeader,
  Sidebar: LayoutSidebar,
  Content: LayoutContent,
  Footer: LayoutFooter,
});

type ThemeContextValue = {
  theme: ThemeName;
  toggle: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({
  appearance,
  children,
}: {
  appearance: ThemeName;
  children: ReactNode;
}) {
  const [theme, setTheme] = useState<ThemeName>(appearance);

  function apply(next: ThemeName) {
    setTheme(next);
    if (next === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    document.cookie = `theme=${next}; path=/; max-age=31536000; samesite=lax`;
  }

  const value: ThemeContextValue = {
    theme,
    toggle: () => apply(theme === "dark" ? "light" : "dark"),
  };

  return (
    <Theme
      appearance={theme}
      accentColor="indigo"
      grayColor="slate"
      radius="medium"
      scaling="100%"
      hasBackground={false}
    >
      <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
    </Theme>
  );
}

export function ThemeToggle({ className }: { className?: string }) {
  const context = useContext(ThemeContext);
  if (!context) return null;

  const isDark = context.theme === "dark";
  const label = isDark ? "Switch to light mode" : "Switch to dark mode";

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={context.toggle}
      aria-label={label}
      title={label}
      className={className}
    >
      {isDark ? <SunIcon className="h-4 w-4" /> : <MoonIcon className="h-4 w-4" />}
    </Button>
  );
}
