import { REDACTED } from "./redaction";
import { isSecretEnvelope } from "./secret-env";

export type EnvMap = Record<string, string>;

export type EnvByEnvironment = Record<string, EnvMap>;

export type BaseUrlByEnvironment = Record<string, string>;

export type EnvLayers = {
  suite?: EnvMap | null;
  spec?: EnvMap | null;
  flow?: EnvMap | null;
  run?: EnvMap | null;
};

export function mergeEnv(...layers: readonly (EnvMap | null | undefined)[]): EnvMap {
  return Object.assign({}, ...layers.filter(Boolean)) as EnvMap;
}

export function mergeEnvLayers(layers: EnvLayers): EnvMap {
  return mergeEnv(layers.suite, layers.spec, layers.flow, layers.run);
}

function asJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) {
    return fallback;
  }
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

export function parseEnvMap(value: unknown): EnvMap {
  const parsed = asJson<Record<string, unknown>>(value, {});
  const env: EnvMap = {};
  for (const [key, entry] of Object.entries(parsed)) {
    if (entry === null || entry === undefined) continue;
    if (isSecretEnvelope(entry)) {
      env[key] = REDACTED;
      continue;
    }
    env[key] =
      typeof entry === "string"
        ? entry
        : typeof entry === "number" || typeof entry === "boolean"
          ? String(entry)
          : (JSON.stringify(entry) ?? "");
  }
  return env;
}

export function parseEnvByEnvironment(value: unknown): EnvByEnvironment {
  const parsed = asJson<Record<string, unknown>>(value, {});
  const env: EnvByEnvironment = {};
  for (const [key, entry] of Object.entries(parsed)) {
    if (entry === null || entry === undefined || typeof entry !== "object") {
      continue;
    }
    env[key] = parseEnvMap(entry);
  }
  return env;
}

export function envForEnvironment(
  base: EnvMap | null | undefined,
  byEnvironment: EnvByEnvironment | null | undefined,
  environmentKey: string,
): EnvMap {
  return mergeEnv(base, byEnvironment?.[environmentKey]);
}

export function parseBaseUrlByEnvironment(
  value: unknown,
): BaseUrlByEnvironment {
  const parsed = asJson<Record<string, unknown>>(value, {});
  const urls: BaseUrlByEnvironment = {};
  for (const [key, entry] of Object.entries(parsed)) {
    if (typeof entry !== "string") continue;
    const url = entry.trim();
    if (url !== "") {
      urls[key] = url;
    }
  }
  return urls;
}

export function baseUrlForEnvironment(
  base: string | null | undefined,
  byEnvironment: BaseUrlByEnvironment | null | undefined,
  environmentKey: string,
): string | null {
  return byEnvironment?.[environmentKey]?.trim() || base?.trim() || null;
}