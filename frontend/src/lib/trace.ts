import { inflateRawSync } from "node:zlib";

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_EVENTS = 500;
const MAX_DETAIL = 4_000;

export type TraceEventKind = "action" | "console" | "error" | "network" | "log";

export type TraceEvent = {
  kind: TraceEventKind;
  title: string;
  detail: string | null;
  level: string | null;
  at: number | null;
  durationMs: number | null;
};

export type TraceView = {
  browserName: string | null;
  files: string[];
  events: TraceEvent[];
  consoleCount: number;
  errorCount: number;
  networkCount: number;
};

type Unknown = Record<string, unknown>;

function isObject(value: unknown): value is Unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readZip(data: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  if (data.byteLength < 22) {
    return files;
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const earliest = Math.max(0, data.byteLength - 65_557);
  let eocd = -1;
  for (let offset = data.byteLength - 22; offset >= earliest; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      eocd = offset;
      break;
    }
  }
  if (eocd === -1) {
    return files;
  }

  const entries = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();

  for (let index = 0; index < entries; index += 1) {
    if (cursor + 46 > data.byteLength || view.getUint32(cursor, true) !== CENTRAL_SIGNATURE) {
      break;
    }

    const compression = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const nameStart = cursor + 46;
    const name = decoder.decode(data.subarray(nameStart, nameStart + nameLength));

    if (localOffset + 30 <= data.byteLength && view.getUint32(localOffset, true) === LOCAL_SIGNATURE) {
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const raw = data.subarray(dataStart, dataStart + compressedSize);
      try {
        if (compression === 0) {
          files.set(name, raw);
        } else if (compression === 8) {
          files.set(name, new Uint8Array(inflateRawSync(raw)));
        }
      } catch {
        // A corrupt entry should not hide the rest of the trace.
      }
    }

    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return files;
}

function decode(value: Uint8Array | undefined): string {
  return value ? new TextDecoder().decode(value) : "";
}

function jsonLines(text: string): Unknown[] {
  const out: Unknown[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const value = JSON.parse(trimmed) as unknown;
      if (isObject(value)) {
        out.push(value);
      }
    } catch {
      // Ignore a partial or non-JSON line.
    }
  }
  return out;
}

function stringOf(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function detailOf(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  try {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    if (typeof text !== "string" || text.length === 0) {
      return null;
    }
    return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL)}…` : text;
  } catch {
    return String(value);
  }
}

function actionTitle(entry: Unknown): string {
  const callClass = stringOf(entry.class) ?? stringOf(entry.apiName);
  const method = stringOf(entry.method) ?? stringOf(entry.title) ?? "action";
  return callClass ? `${callClass}.${method}` : method;
}

function networkEvent(entry: Unknown): TraceEvent | null {
  if (entry.type !== "resource-snapshot" || !isObject(entry.snapshot)) {
    return null;
  }
  const snapshot = entry.snapshot;
  const request = isObject(snapshot.request) ? snapshot.request : null;
  const response = isObject(snapshot.response) ? snapshot.response : null;
  if (!request) return null;

  const status = numberValue(response?.status);
  const failure = stringOf(snapshot.failureText);
  if (!failure && (status === null || status < 400)) {
    return null;
  }

  const method = stringOf(request.method) ?? "GET";
  const url = stringOf(request.url) ?? "";
  return {
    kind: "network",
    title: `${method} ${url}`,
    detail: failure ?? (status === null ? null : `HTTP ${status}`),
    level: "error",
    at: numberValue(snapshot.startTime) ?? numberValue(entry.time),
    durationMs: numberValue(snapshot.time) ?? null,
  };
}

function viewFromEntries(entries: readonly Unknown[], files: string[]): TraceView {
  const events: TraceEvent[] = [];
  const started = new Map<string, { title: string; detail: string | null; startedAt: number | null }>();
  let browserName: string | null = null;
  let consoleCount = 0;
  let errorCount = 0;
  let networkCount = 0;

  const push = (event: TraceEvent) => {
    if (events.length >= MAX_EVENTS) return;
    events.push(event);
  };

  for (const entry of entries) {
    if (entry.type === "context-options") {
      browserName = stringOf(entry.browserName) ?? browserName;
      continue;
    }

    if (entry.type === "before") {
      const callId = stringOf(entry.callId);
      if (!callId) continue;
      started.set(callId, {
        title: actionTitle(entry),
        detail: detailOf(entry.params),
        startedAt: numberValue(entry.startTime),
      });
      continue;
    }

    if (entry.type === "after") {
      const callId = stringOf(entry.callId);
      const pending = callId ? started.get(callId) : null;
      if (callId) started.delete(callId);
      if (!pending) continue;
      const error = isObject(entry.error) ? entry.error : null;
      const endedAt = numberValue(entry.endTime);
      if (error) {
        errorCount += 1;
        push({
          kind: "error",
          title: pending.title,
          detail: stringOf(error.message) ?? detailOf(error) ?? pending.detail,
          level: "error",
          at: pending.startedAt,
          durationMs: endedAt !== null && pending.startedAt !== null ? endedAt - pending.startedAt : null,
        });
      } else {
        push({
          kind: "action",
          title: pending.title,
          detail: pending.detail,
          level: null,
          at: pending.startedAt,
          durationMs: endedAt !== null && pending.startedAt !== null ? endedAt - pending.startedAt : null,
        });
      }
      continue;
    }

    if (entry.type === "console") {
      consoleCount += 1;
      const level = stringOf(entry.messageType) ?? "log";
      if (level === "error") errorCount += 1;
      push({
        kind: "console",
        title: level,
        detail: stringOf(entry.text) ?? detailOf(entry.args),
        level,
        at: numberValue(entry.time),
        durationMs: null,
      });
      continue;
    }

    if (entry.type === "log") {
      const message = stringOf(entry.message) ?? detailOf(entry);
      if (message) {
        push({
          kind: "log",
          title: "log",
          detail: message,
          level: "info",
          at: numberValue(entry.time),
          durationMs: null,
        });
      }
      continue;
    }

    const network = networkEvent(entry);
    if (network) {
      networkCount += 1;
      if (network.level === "error") errorCount += 1;
      push(network);
    }
  }

  return {
    browserName,
    files,
    events,
    consoleCount,
    errorCount,
    networkCount,
  };
}

export function parseTraceZip(data: Uint8Array): TraceView {
  const files = readZip(data);
  const names = [...files.keys()].sort();
  const traceName =
    names.find((name) => name === "trace.trace") ??
    names.find((name) => name.endsWith(".trace")) ??
    names.find((name) => name.endsWith(".network"));
  const networkName = names.find((name) => name === "trace.network") ?? names.find((name) => name.endsWith(".network"));

  const entries = [
    ...jsonLines(decode(traceName ? files.get(traceName) : undefined)),
    ...(networkName && networkName !== traceName
      ? jsonLines(decode(files.get(networkName)))
      : []),
  ];

  return viewFromEntries(entries, names);
}
