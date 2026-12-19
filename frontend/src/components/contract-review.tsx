"use client";

import { useMemo, useState } from "react";

import type { Contract, ContractManifest } from "@/lib/contracts-api";

export function ContractReviewPanel({
  contract,
  manifest,
}: {
  contract: Contract;
  manifest: ContractManifest | null;
}) {
  const routes = manifest?.routes ?? [];
  const viewports = manifest?.viewports ?? ["desktop"];
  const states = manifest?.states ?? [];
  const [routePath, setRoutePath] = useState(routes[0]?.path ?? "index.html");
  const [viewport, setViewport] = useState(viewports[0] ?? "desktop");
  const base = contract.mockupUrl ?? "";
  const previewUrl = useMemo(() => {
    if (!base) return "";
    const trimmed = base.endsWith("/") ? base : `${base}/`;
    return `${trimmed}${routePath}`;
  }, [base, routePath]);
  const viewportWidth =
    viewport === "mobile" ? 390 : viewport === "tablet" ? 768 : 1280;

  return (
    <div className="mt-6 rounded-xl border border-neutral-200 bg-white p-3 dark:border-neutral-800 dark:bg-neutral-950/40">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="text-xs text-neutral-500 dark:text-neutral-400" htmlFor="contract-route">
          Route
        </label>
        <select
          id="contract-route"
          className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
          value={routePath}
          onChange={(event) => setRoutePath(event.target.value)}
        >
          {routes.map((route) => (
            <option key={route.path} value={route.path}>
              {route.label ?? route.path}
            </option>
          ))}
        </select>
        <label className="text-xs text-neutral-500 dark:text-neutral-400" htmlFor="contract-viewport">
          Viewport
        </label>
        <select
          id="contract-viewport"
          className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
          value={viewport}
          onChange={(event) => setViewport(event.target.value)}
        >
          {viewports.map((entry) => (
            <option key={entry} value={entry}>
              {entry}
            </option>
          ))}
        </select>
        {states.length > 0 ? (
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            States: {states.join(", ")}
          </span>
        ) : null}
      </div>
      {previewUrl ? (
        <iframe
          key={previewUrl}
          title="Contract mockup"
          src={previewUrl}
          sandbox="allow-scripts"
          className="mx-auto block h-[640px] max-w-full rounded border border-neutral-200 bg-white dark:border-neutral-800"
          style={{ width: viewportWidth }}
        />
      ) : (
        <p className="p-6 text-sm text-neutral-500 dark:text-neutral-400">
          Mockup URL is unavailable for this contract.
        </p>
      )}
    </div>
  );
}
