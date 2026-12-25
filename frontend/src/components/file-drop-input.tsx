"use client";

import { useId, useRef, useState } from "react";

import { formatBytes } from "@/lib/format";
import { UploadIcon } from "./icons";

export function FileDropInput({
  name,
  required,
  accept,
}: {
  name: string;
  required?: boolean;
  accept?: string;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  function selectFile(file: File | null) {
    setSelected(file);
    const input = inputRef.current;
    if (!input) return;
    const transfer = new DataTransfer();
    if (file) transfer.items.add(file);
    input.files = transfer.files;
  }

  return (
    <div>
      <label
        htmlFor={inputId}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          selectFile(event.dataTransfer.files?.[0] ?? null);
        }}
        className={[
          "group flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-9 text-center transition-all duration-150",
          dragging
            ? "border-primary-500 bg-primary-50 ring-4 ring-primary-500/10 dark:border-primary-400 dark:bg-primary-900/30"
            : "border-neutral-300 bg-neutral-50/60 hover:border-primary-400 hover:bg-primary-50/60 dark:border-neutral-700 dark:bg-neutral-900/40 dark:hover:border-primary-500 dark:hover:bg-primary-900/20",
        ].join(" ")}
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-primary-600 shadow-sm ring-1 ring-neutral-200 transition-transform duration-150 group-hover:-translate-y-0.5 dark:bg-neutral-800 dark:text-primary-400 dark:ring-neutral-700">
          <UploadIcon className="h-5 w-5" />
        </span>
        {selected ? (
          <span className="min-w-0 max-w-full">
            <span className="block truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              {selected.name}
            </span>
            <span className="mt-0.5 block text-xs text-neutral-500 dark:text-neutral-400">
              {formatBytes(selected.size)} · Click or drop to replace
            </span>
          </span>
        ) : (
          <span className="min-w-0">
            <span className="block text-sm font-medium text-neutral-900 dark:text-neutral-100">
              Drag and drop a file here, or{" "}
              <span className="text-primary-600 underline underline-offset-2 dark:text-primary-400">
                browse
              </span>
            </span>
            <span className="mt-0.5 block text-xs text-neutral-500 dark:text-neutral-400">
              Any file type
            </span>
          </span>
        )}
      </label>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        name={name}
        required={required}
        accept={accept}
        onChange={(event) => setSelected(event.target.files?.[0] ?? null)}
        className="sr-only"
      />
    </div>
  );
}