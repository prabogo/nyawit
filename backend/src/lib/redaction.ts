import type { HttpCall, RunConsoleMessage } from "./suite-model";

export const REDACTED = "[REDACTED]";

const SENSITIVE_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
  "x-csrf-token",
  "x-xsrf-token",
]);

const SENSITIVE_KEY = /(pass(word|wd)?|secret|token|api[_-]?key|apikey|authorization|auth|credential|session|cookie|private[_-]?key|client[_-]?secret)/i;

const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;

export type RedactionResult<T> = {
  value: T;
  count: number;
};

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

function redactHeaders(
  headers: Record<string, string> | null | undefined,
): { value: Record<string, string> | null | undefined; count: number } {
  if (!headers) {
    return { value: headers, count: 0 };
  }

  let count = 0;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (SENSITIVE_HEADERS.has(key.toLowerCase())) {
      out[key] = REDACTED;
      count += 1;
    } else {
      out[key] = redactString(String(value)).value;
      if (out[key] !== value) {
        count += 1;
      }
    }
  }
  return { value: out, count };
}

function redactJsonValue(value: unknown, depth: number): { value: unknown; count: number } {
  if (depth > 12) {
    return { value: REDACTED, count: 1 };
  }
  if (Array.isArray(value)) {
    let count = 0;
    const out = value.map((entry) => {
      const next = redactJsonValue(entry, depth + 1);
      count += next.count;
      return next.value;
    });
    return { value: out, count };
  }
  if (value && typeof value === "object") {
    let count = 0;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (isSensitiveKey(key)) {
        out[key] = REDACTED;
        count += 1;
        continue;
      }
      const next = redactJsonValue(entry, depth + 1);
      out[key] = next.value;
      count += next.count;
    }
    return { value: out, count };
  }
  if (typeof value === "string") {
    return redactString(value);
  }
  return { value, count: 0 };
}

export function redactString(text: string): RedactionResult<string> {
  let count = 0;
  const replaced = text
    .replace(BEARER, () => {
      count += 1;
      return REDACTED;
    })
    .replace(JWT, () => {
      count += 1;
      return REDACTED;
    });
  return { value: replaced, count };
}

function redactBody(body: string | null | undefined): { value: string | null | undefined; count: number } {
  if (body === null || body === undefined) {
    return { value: body, count: 0 };
  }

  const trimmed = body.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const next = redactJsonValue(parsed, 0);
      if (next.count > 0) {
        return { value: JSON.stringify(next.value), count: next.count };
      }
    } catch {
    }
  }

  return redactString(body);
}

export function redactHttpCall(call: HttpCall): RedactionResult<HttpCall> {
  let count = 0;

  const requestHeaders = redactHeaders(call.requestHeaders);
  count += requestHeaders.count;
  const responseHeaders = redactHeaders(call.responseHeaders);
  count += responseHeaders.count;
  const requestBody = redactBody(call.requestBody);
  count += requestBody.count;
  const responseBody = redactBody(call.responseBody);
  count += responseBody.count;
  const error = call.error ? redactString(call.error) : null;
  if (error) count += error.count;

  return {
    value: {
      ...call,
      requestHeaders: requestHeaders.value,
      responseHeaders: responseHeaders.value,
      requestBody: requestBody.value,
      responseBody: responseBody.value,
      ...(call.error !== undefined ? { error: error?.value ?? call.error } : {}),
    },
    count,
  };
}

export function redactHttpCalls(
  calls: readonly HttpCall[],
): RedactionResult<HttpCall[]> {
  let count = 0;
  const value = calls.map((call) => {
    const next = redactHttpCall(call);
    count += next.count;
    return next.value;
  });
  return { value, count };
}

export function redactConsoleMessage(
  message: RunConsoleMessage,
): RedactionResult<RunConsoleMessage> {
  let count = 0;
  const text = redactString(message.text);
  count += text.count;
  const stack = message.stack ? redactString(message.stack) : null;
  if (stack) count += stack.count;
  const location = message.location ? redactString(message.location) : null;
  if (location) count += location.count;

  return {
    value: {
      ...message,
      text: text.value,
      stack: stack ? stack.value : null,
      location: location ? location.value : null,
    },
    count,
  };
}

export function redactConsoleMessages(
  messages: readonly RunConsoleMessage[],
): RedactionResult<RunConsoleMessage[]> {
  let count = 0;
  const value = messages.map((message) => {
    const next = redactConsoleMessage(message);
    count += next.count;
    return next.value;
  });
  return { value, count };
}

export function redactEnv(
  env: Record<string, string>,
): RedactionResult<Record<string, string>> {
  let count = 0;
  const value: Record<string, string> = {};
  for (const [key, entry] of Object.entries(env)) {
    if (isSensitiveKey(key)) {
      value[key] = REDACTED;
      count += 1;
      continue;
    }
    const next = redactString(entry);
    value[key] = next.value;
    count += next.count;
  }
  return { value, count };
}