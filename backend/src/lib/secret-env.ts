import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import { spawn } from "node:child_process";

import type { Database } from "../db/client";
import { isSensitiveKey, REDACTED } from "./redaction";

export type SecretEnvelope = {
  secret: true;
  alg: "aes-256-gcm";
  kid: string;
  iv: string;
  tag: string;
  data: string;
};

export type StoredEnv = Record<string, string | SecretEnvelope>;
export type StoredEnvByEnvironment = Record<string, StoredEnv>;

export type SecretKeyScope = "suite" | "flow";

export type SecretProviderKind = "local" | "age";

export type SecretsConfig = {
  provider: SecretProviderKind;
  keyId: string;
  masterKey?: string | null;
  ageRecipient?: string | null;
  ageIdentityFile?: string | null;
};

type StoredKeyRow = {
  node_id: string;
  provider: string;
  kek_id: string;
  wrapped_dek: string;
};

type DekMaterial = {
  keyId: string;
  nodeId: string;
  key: Buffer;
};

const EPHEMERAL_WARNING =
  "SECRETS_MASTER_KEY is unset; using an ephemeral key (encrypted values will not decrypt after a restart)";

function decodeKey(value: string): Buffer {
  const trimmed = value.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const normalised = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const decoded = Buffer.from(normalised, "base64");
  if (decoded.length !== 32) {
    throw new Error("SECRETS_MASTER_KEY must be 32 bytes (base64 or 64-char hex)");
  }
  return decoded;
}

function localWrap(masterKey: Buffer, dek: Buffer, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(dek), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    "local",
    "1",
    iv.toString("base64"),
    tag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(":");
}

function localUnwrap(masterKey: Buffer, wrapped: string, context: string): Buffer {
  const [kind, version, ivText, tagText, dataText] = wrapped.split(":");
  if (kind !== "local" || version !== "1" || !ivText || !tagText || !dataText) {
    throw new Error("Unsupported wrapped key format");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    masterKey,
    Buffer.from(ivText, "base64"),
  );
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(Buffer.from(tagText, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataText, "base64")),
    decipher.final(),
  ]);
}

function runCommand(
  command: string,
  args: readonly string[],
  input: Buffer | string,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(Buffer.concat(stdout));
        return;
      }
      reject(
        new Error(
          `${command} failed (${code ?? "unknown"}): ${Buffer.concat(stderr).toString("utf8").trim()}`,
        ),
      );
    });
    child.stdin.end(input);
  });
}

async function ageWrap(recipient: string, dek: Buffer): Promise<string> {
  const output = await runCommand("age", ["--armor", "-r", recipient], dek);
  return output.toString("utf8").trim();
}

async function ageUnwrap(identityFile: string, wrapped: string): Promise<Buffer> {
  return runCommand("age", ["--decrypt", "-i", identityFile], wrapped);
}

function envelopeContext(scope: SecretKeyScope, scopeId: string): string {
  return `nyawit:dek:v1:${scope}:${scopeId}`;
}

function valueContext(scope: SecretKeyScope, scopeId: string, key: string): string {
  return `nyawit:env:v1:${scope}:${scopeId}:${key}`;
}

export function isSecretEnvelope(value: unknown): value is SecretEnvelope {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Partial<SecretEnvelope>;
  return (
    candidate.secret === true &&
    candidate.alg === "aes-256-gcm" &&
    typeof candidate.kid === "string" &&
    typeof candidate.iv === "string" &&
    typeof candidate.tag === "string" &&
    typeof candidate.data === "string"
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value === null || value === undefined) {
    return {};
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value) ?? "";
}

export function parseStoredEnv(value: unknown): StoredEnv {
  const parsed = asRecord(value);
  const out: StoredEnv = {};
  for (const [key, entry] of Object.entries(parsed)) {
    if (isSecretEnvelope(entry)) {
      out[key] = entry;
    } else {
      out[key] = displayValue(entry);
    }
  }
  return out;
}

export function parseStoredEnvByEnvironment(value: unknown): StoredEnvByEnvironment {
  const parsed = asRecord(value);
  const out: StoredEnvByEnvironment = {};
  for (const [environment, entry] of Object.entries(parsed)) {
    if (entry === null || entry === undefined || typeof entry !== "object") {
      continue;
    }
    out[environment] = parseStoredEnv(entry);
  }
  return out;
}

export function maskStoredEnv(value: unknown): Record<string, string> {
  const stored = parseStoredEnv(value);
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(stored)) {
    if (isSecretEnvelope(entry)) {
      out[key] = REDACTED;
      continue;
    }
    if (entry !== "" && isSensitiveKey(key)) {
      out[key] = REDACTED;
      continue;
    }
    out[key] = entry;
  }
  return out;
}

export function maskStoredEnvByEnvironment(
  value: unknown,
): Record<string, Record<string, string>> {
  const stored = parseStoredEnvByEnvironment(value);
  const out: Record<string, Record<string, string>> = {};
  for (const [environment, env] of Object.entries(stored)) {
    out[environment] = maskStoredEnv(env);
  }
  return out;
}

export function maskEnv(env: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    out[key] =
      value !== "" && isSensitiveKey(key) ? REDACTED : value;
  }
  return out;
}

export function maskEnvByEnvironment(
  env: Record<string, Record<string, string>> | undefined,
): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [environment, map] of Object.entries(env ?? {})) {
    out[environment] = maskEnv(map);
  }
  return out;
}

export type SecretService = {
  readonly keyId: string;
  readonly provider: SecretProviderKind;
  ensureKey(db: Database, scope: SecretKeyScope, scopeId: string): Promise<DekMaterial>;
  sealEnv(
    db: Database,
    scope: SecretKeyScope,
    scopeId: string,
    env: Record<string, string>,
    options?: {
      previous?: unknown;
      previousScopeId?: string | null;
    },
  ): Promise<StoredEnv>;
  sealEnvByEnvironment(
    db: Database,
    scope: SecretKeyScope,
    scopeId: string,
    byEnvironment: Record<string, Record<string, string>>,
    options?: {
      previous?: unknown;
      previousScopeId?: string | null;
    },
  ): Promise<StoredEnvByEnvironment>;
  openEnv(
    db: Database,
    scope: SecretKeyScope,
    scopeId: string,
    raw: unknown,
  ): Promise<Record<string, string>>;
  openEnvByEnvironment(
    db: Database,
    scope: SecretKeyScope,
    scopeId: string,
    raw: unknown,
  ): Promise<Record<string, Record<string, string>>>;
};

export function createSecretService(config: SecretsConfig): SecretService {
  const keyId = config.keyId || "default";
  let masterKey: Buffer | null = null;
  if (config.provider === "local") {
    if (config.masterKey && config.masterKey.trim() !== "") {
      masterKey = decodeKey(config.masterKey);
    } else {
      masterKey = randomBytes(32);
      console.warn(
        JSON.stringify({
          level: "warn",
          message: EPHEMERAL_WARNING,
          timestamp: new Date().toISOString(),
        }),
      );
    }
  }

  const cache = new Map<string, DekMaterial>();

  function resolveWrapProvider(provider: string): string {
    if (provider === "local") {
      if (!masterKey) {
        throw new Error("No local master key configured for secret decryption");
      }
      return "local";
    }
    if (provider === "age") {
      if (!config.ageIdentityFile) {
        throw new Error("SECRETS_AGE_IDENTITY_FILE is required to unwrap age keys");
      }
      return "age";
    }
    throw new Error(`Unsupported secret key provider: ${provider}`);
  }

  async function wrap(scope: SecretKeyScope, scopeId: string, dek: Buffer): Promise<{ provider: string; kekId: string; wrapped: string }> {
    const context = envelopeContext(scope, scopeId);
    if (config.provider === "local") {
      return {
        provider: "local",
        kekId: keyId,
        wrapped: localWrap(masterKey!, dek, context),
      };
    }
    if (!config.ageRecipient) {
      throw new Error("SECRETS_AGE_RECIPIENT is required for the age provider");
    }
    return {
      provider: "age",
      kekId: keyId,
      wrapped: await ageWrap(config.ageRecipient, dek),
    };
  }

  async function unwrap(
    scope: SecretKeyScope,
    scopeId: string,
    row: StoredKeyRow,
  ): Promise<Buffer> {
    const provider = resolveWrapProvider(row.provider);
    if (provider === "local") {
      return localUnwrap(masterKey!, row.wrapped_dek, envelopeContext(scope, scopeId));
    }
    return ageUnwrap(
      config.ageIdentityFile!,
      row.wrapped_dek,
    );
  }

  async function readKeyRow(
    db: Database,
    scope: SecretKeyScope,
    scopeId: string,
  ): Promise<StoredKeyRow | null> {
    const rows = await db<StoredKeyRow[]>`
      SELECT node_id, provider, kek_id, wrapped_dek
      FROM ${db("secret_keys")}
      WHERE scope = ${scope} AND scope_id = ${scopeId}
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  async function ensureKey(
    db: Database,
    scope: SecretKeyScope,
    scopeId: string,
  ): Promise<DekMaterial> {
    const cacheKey = `${scope}:${scopeId}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      return cached;
    }

    let row = await readKeyRow(db, scope, scopeId);
    let key: Buffer | null = null;

    if (!row) {
      const dek = randomBytes(32);
      const wrapped = await wrap(scope, scopeId, dek);
      const nodeId = `sdek_${crypto.randomUUID()}`;
      const inserted = await db<StoredKeyRow[]>`
        INSERT INTO ${db("secret_keys")} (
          node_id, scope, scope_id, provider, kek_id, wrapped_dek
        )
        VALUES (
          ${nodeId},
          ${scope},
          ${scopeId},
          ${wrapped.provider},
          ${wrapped.kekId},
          ${wrapped.wrapped}
        )
        ON CONFLICT (scope, scope_id) DO NOTHING
        RETURNING node_id, provider, kek_id, wrapped_dek
      `;
      if (inserted[0]) {
        row = inserted[0];
        key = dek;
      } else {
        row = await readKeyRow(db, scope, scopeId);
      }
    }

    if (!row) {
      throw new Error("Failed to create a suite encryption key");
    }
    if (!key) {
      key = await unwrap(scope, scopeId, row);
    }

    const material: DekMaterial = {
      keyId: row.kek_id,
      nodeId: row.node_id,
      key,
    };
    cache.set(cacheKey, material);
    return material;
  }

  function encryptValue(
    dek: DekMaterial,
    scope: SecretKeyScope,
    scopeId: string,
    key: string,
    plaintext: string,
  ): SecretEnvelope {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", dek.key, iv);
    cipher.setAAD(Buffer.from(valueContext(scope, scopeId, key), "utf8"));
    const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      secret: true,
      alg: "aes-256-gcm",
      kid: dek.nodeId,
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      data: data.toString("base64"),
    };
  }

  function decryptValue(
    dek: DekMaterial,
    scope: SecretKeyScope,
    scopeId: string,
    key: string,
    envelope: SecretEnvelope,
  ): string {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      dek.key,
      Buffer.from(envelope.iv, "base64"),
    );
    decipher.setAAD(Buffer.from(valueContext(scope, scopeId, key), "utf8"));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(envelope.data, "base64")),
      decipher.final(),
    ]).toString("utf8");
  }

  async function sealEnvMap(
    db: Database,
    scope: SecretKeyScope,
    scopeId: string,
    env: Record<string, string>,
    options: {
      previous?: unknown;
      previousScopeId?: string | null;
    } = {},
  ): Promise<StoredEnv> {
    const previous = parseStoredEnv(options.previous);
    const previousScopeId = options.previousScopeId ?? scopeId;
    const out: StoredEnv = {};
    let dek: DekMaterial | null = null;

    async function material(): Promise<DekMaterial> {
      if (!dek) {
        dek = await ensureKey(db, scope, scopeId);
      }
      return dek;
    }

    for (const [key, rawValue] of Object.entries(env)) {
      const value = rawValue ?? "";
      if (value === REDACTED) {
        if (Object.prototype.hasOwnProperty.call(previous, key)) {
          const prior = previous[key]!;
          if (isSecretEnvelope(prior)) {
            if (previousScopeId !== scopeId) {
              const oldDek = await ensureKey(db, scope, previousScopeId);
              const plaintext = decryptValue(
                oldDek,
                scope,
                previousScopeId,
                key,
                prior,
              );
              out[key] = encryptValue(await material(), scope, scopeId, key, plaintext);
            } else {
              out[key] = prior;
            }
          } else if (prior !== "" && isSensitiveKey(key)) {
            out[key] = encryptValue(
              await material(),
              scope,
              scopeId,
              key,
              prior,
            );
          } else {
            out[key] = prior;
          }
          continue;
        }
      }

      if (value === "") {
        out[key] = "";
        continue;
      }

      if (isSensitiveKey(key)) {
        out[key] = encryptValue(await material(), scope, scopeId, key, value);
      } else {
        out[key] = value;
      }
    }

    return out;
  }

  async function sealEnvByEnvironment(
    db: Database,
    scope: SecretKeyScope,
    scopeId: string,
    byEnvironment: Record<string, Record<string, string>>,
    options: {
      previous?: unknown;
      previousScopeId?: string | null;
    } = {},
  ): Promise<StoredEnvByEnvironment> {
    const previous = parseStoredEnvByEnvironment(options.previous);
    const out: StoredEnvByEnvironment = {};
    for (const [environment, env] of Object.entries(byEnvironment)) {
      out[environment] = await sealEnvMap(db, scope, scopeId, env, {
        previous: previous[environment],
        previousScopeId: options.previousScopeId,
      });
    }
    return out;
  }

  async function openEnvMap(
    db: Database,
    scope: SecretKeyScope,
    scopeId: string,
    raw: unknown,
  ): Promise<Record<string, string>> {
    const stored = parseStoredEnv(raw);
    const out: Record<string, string> = {};
    let dek: DekMaterial | null = null;
    for (const [key, entry] of Object.entries(stored)) {
      if (!isSecretEnvelope(entry)) {
        out[key] = entry;
        continue;
      }
      if (!dek) {
        dek = await ensureKey(db, scope, scopeId);
      }
      out[key] = decryptValue(dek, scope, scopeId, key, entry);
    }
    return out;
  }

  async function openEnvByEnvironment(
    db: Database,
    scope: SecretKeyScope,
    scopeId: string,
    raw: unknown,
  ): Promise<Record<string, Record<string, string>>> {
    const stored = parseStoredEnvByEnvironment(raw);
    const out: Record<string, Record<string, string>> = {};
    for (const [environment, env] of Object.entries(stored)) {
      out[environment] = await openEnvMap(db, scope, scopeId, env);
    }
    return out;
  }

  return {
    keyId,
    provider: config.provider,
    ensureKey,
    sealEnv: sealEnvMap,
    sealEnvByEnvironment,
    openEnv: openEnvMap,
    openEnvByEnvironment,
  };
}

function envConfig(): SecretsConfig {
  const provider = process.env.SECRETS_KEK_PROVIDER?.trim() === "age" ? "age" : "local";
  return {
    provider,
    keyId: process.env.SECRETS_MASTER_KEY_ID?.trim() || "default",
    masterKey: process.env.SECRETS_MASTER_KEY ?? null,
    ageRecipient: process.env.SECRETS_AGE_RECIPIENT ?? null,
    ageIdentityFile: process.env.SECRETS_AGE_IDENTITY_FILE ?? null,
  };
}

let defaultService: SecretService | null = null;

export function getDefaultSecretService(): SecretService {
  if (!defaultService) {
    defaultService = createSecretService(envConfig());
  }
  return defaultService;
}

export function resetDefaultSecretService(): void {
  defaultService = null;
}

export async function backfillSecrets(
  db: Database,
  service: SecretService = getDefaultSecretService(),
): Promise<{ updated: number }> {
  let updated = 0;

  async function reseal(
    table: "suites" | "e2e_flows",
    scope: SecretKeyScope,
  ): Promise<void> {
    const rows = await db<{
      node_id: string;
      env: unknown;
      env_by_environment: unknown;
    }[]>`
      SELECT node_id, env, env_by_environment
      FROM ${db(table)}
    `;
    for (const row of rows) {
      const nextEnv = await resealRaw(db, service, scope, row.node_id, row.env);
      const nextByEnv = await resealRawByEnvironment(
        db,
        service,
        scope,
        row.node_id,
        row.env_by_environment,
      );
      if (
        JSON.stringify(nextEnv) !== JSON.stringify(parseStoredEnv(row.env)) ||
        JSON.stringify(nextByEnv) !==
          JSON.stringify(parseStoredEnvByEnvironment(row.env_by_environment))
      ) {
        await db`
          UPDATE ${db(table)}
          SET env = ${JSON.stringify(nextEnv)}::text::jsonb,
              env_by_environment = ${JSON.stringify(nextByEnv)}::text::jsonb
          WHERE node_id = ${row.node_id}
        `;
        updated += 1;
      }
    }
  }

  await reseal("suites", "suite");
  await reseal("e2e_flows", "flow");

  const specRows = await db<{
    node_id: string;
    suite_id: string;
    env: unknown;
    env_by_environment: unknown;
  }[]>`
    SELECT node_id, suite_id, env, env_by_environment
    FROM ${db("specs")}
  `;
  for (const row of specRows) {
    const nextEnv = await resealRaw(db, service, "suite", row.suite_id, row.env);
    const nextByEnv = await resealRawByEnvironment(
      db,
      service,
      "suite",
      row.suite_id,
      row.env_by_environment,
    );
    if (
      JSON.stringify(nextEnv) !== JSON.stringify(parseStoredEnv(row.env)) ||
      JSON.stringify(nextByEnv) !==
        JSON.stringify(parseStoredEnvByEnvironment(row.env_by_environment))
    ) {
      await db`
        UPDATE ${db("specs")}
        SET env = ${JSON.stringify(nextEnv)}::text::jsonb,
            env_by_environment = ${JSON.stringify(nextByEnv)}::text::jsonb
        WHERE node_id = ${row.node_id}
      `;
      updated += 1;
    }
  }

  for (const [table, scope, column] of [
    ["runs", "suite", "suite_id"],
    ["e2e_flow_runs", "flow", "flow_id"],
  ] as const) {
    const rows = await db<{ node_id: string; owner_id: string | null; env: unknown }[]>`
      SELECT node_id, ${db(column)} AS owner_id, env
      FROM ${db(table)}
    `;
    for (const row of rows) {
      if (!row.owner_id) {
        continue;
      }
      const next = await resealRaw(db, service, scope, row.owner_id, row.env);
      if (JSON.stringify(next) !== JSON.stringify(parseStoredEnv(row.env))) {
        await db`
          UPDATE ${db(table)}
          SET env = ${JSON.stringify(next)}::text::jsonb
          WHERE node_id = ${row.node_id}
        `;
        updated += 1;
      }
    }
  }

  return { updated };
}

async function resealRaw(
  db: Database,
  service: SecretService,
  scope: SecretKeyScope,
  scopeId: string,
  raw: unknown,
): Promise<StoredEnv> {
  const stored = parseStoredEnv(raw);
  const out: StoredEnv = {};
  for (const [key, entry] of Object.entries(stored)) {
    if (isSecretEnvelope(entry)) {
      out[key] = entry;
    } else if (entry !== "" && isSensitiveKey(key)) {
      const sealed = await service.sealEnv(db, scope, scopeId, { [key]: entry });
      out[key] = sealed[key] ?? "";
    } else {
      out[key] = entry;
    }
  }
  return out;
}

async function resealRawByEnvironment(
  db: Database,
  service: SecretService,
  scope: SecretKeyScope,
  scopeId: string,
  raw: unknown,
): Promise<StoredEnvByEnvironment> {
  const stored = parseStoredEnvByEnvironment(raw);
  const out: StoredEnvByEnvironment = {};
  for (const [environment, env] of Object.entries(stored)) {
    out[environment] = await resealRaw(db, service, scope, scopeId, env);
  }
  return out;
}
