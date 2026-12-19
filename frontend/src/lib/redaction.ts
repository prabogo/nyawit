export const REDACTED = "[REDACTED]";

const SENSITIVE_KEY =
  /(pass(word|wd)?|secret|token|api[_-]?key|apikey|authorization|auth|credential|session|cookie|private[_-]?key|client[_-]?secret)/i;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

export function isMaskedValue(value: string): boolean {
  return value === REDACTED;
}

export function maskEnv(env: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    out[key] = value !== "" && isSensitiveKey(key) ? REDACTED : value;
  }
  return out;
}
