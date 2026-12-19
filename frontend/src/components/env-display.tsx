import { dynamicValuesIn } from "@/lib/dynamic-values";
import { isMaskedValue, isSensitiveKey, REDACTED } from "@/lib/redaction";


function EnvValue({ value, secret }: { value: string; secret: boolean }) {
  const tokens = dynamicValuesIn(value)
    .map((hit) => hit.token_)
    .filter((token) => token !== null);

  if (value === "") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-warning-100 px-2 py-0.5 text-[11px] font-medium text-warning-700 dark:bg-warning-900/30 dark:text-warning-300">
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 rounded-full bg-warning-500 dark:bg-warning-400"
        />
        blank
      </span>
    );
  }

  if (secret) {
    return (
      <span className="block">
        <code className="break-all font-mono text-xs text-neutral-800 dark:text-neutral-200">
          {REDACTED}
        </code>
        <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-secondary-100 px-2 py-0.5 text-[11px] font-medium text-secondary-700 dark:bg-secondary-900/30 dark:text-secondary-300">
          Secret · encrypted at rest
        </span>
      </span>
    );
  }

  if (isMaskedValue(value)) {
    return (
      <span className="block">
        <code className="break-all font-mono text-xs text-neutral-800 dark:text-neutral-200">
          {REDACTED}
        </code>
      </span>
    );
  }

  return (
    <span className="block">
      <code className="break-all font-mono text-xs text-neutral-800 dark:text-neutral-200">
        {value}
      </code>
      {tokens.length > 0 ? (
        <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-primary-100 px-2 py-0.5 text-[11px] font-medium text-primary-700 dark:bg-primary-900/30 dark:text-primary-300">
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full bg-primary-500 dark:bg-primary-400"
          />
          New on every run:{" "}
          {[...new Set(tokens.map((token) => token.description))].join(" · ")}
        </span>
      ) : null}
    </span>
  );
}

export function EnvTable({
  env,
  className,
}: {
  env: Record<string, string>;
  className?: string;
}) {
  const entries = Object.entries(env).sort(([a], [b]) => a.localeCompare(b));

  if (entries.length === 0) {
    return null;
  }

  return (
    <div
      className={`overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm dark:border-neutral-800 dark:bg-neutral-900 ${
        className ?? ""
      }`}
    >
      <div className="hidden grid-cols-[minmax(8rem,16rem)_1fr] gap-3 border-b border-neutral-200 bg-neutral-50/80 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-500 sm:grid dark:border-neutral-800 dark:bg-neutral-800/40 dark:text-neutral-400">
        <span>Key</span>
        <span>Value</span>
      </div>
      <dl className="divide-y divide-neutral-100 dark:divide-neutral-800/60">
        {entries.map(([key, value]) => (
          <div
            key={key}
            className="grid gap-1 px-4 py-2.5 transition-colors hover:bg-neutral-50/70 sm:grid-cols-[minmax(8rem,16rem)_1fr] sm:gap-3 dark:hover:bg-neutral-800/40"
          >
            <dt className="flex items-start">
              <code className="rounded-md bg-neutral-100 px-2 py-0.5 font-mono text-[11px] font-medium text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">
                {key}
              </code>
            </dt>
            <dd className="min-w-0">
              <EnvValue value={value} secret={isSensitiveKey(key)} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function envKeySummary(env: Record<string, string>): string {
  return Object.keys(env).sort().join(", ");
}