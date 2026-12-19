export function stripNullBytes(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.includes("\u0000") ? value.replace(/\u0000/g, "") : value;
}

export function sanitizeJson<T>(value: T): T {
  return sanitizeValue(value) as T;
}

// Bind jsonb values as JSON text and cast with `::text::jsonb`. A plain object
// breaks under `prepare: false` (desktop PGlite), while a plain string is read
// as a JSON string under `prepare: true` (self-hosted Postgres).
export function jsonbParam(value: unknown): string {
  return JSON.stringify(sanitizeJson(value));
}

function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") {
    return stripNullBytes(value);
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[stripNullBytes(key)] = sanitizeValue(entry);
    }
    return out;
  }
  return value;
}
