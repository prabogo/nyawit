import { z } from "zod";

import type { EvidenceConfig } from "./lib/evidence";
import type { SecretsConfig } from "./lib/secret-env";

const emptyToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    schema,
  );

const optionalString = emptyToUndefined(z.string().min(1).optional());

const envSchema = z
  .object({
  AUTH_MODE: z.enum(["oidc", "local"]).default("oidc"),

  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().positive().default(8080),
  HOST: z.string().default("0.0.0.0"),

  OIDC_ISSUER: emptyToUndefined(
    z
      .url()
      .describe("OIDC issuer URL of the Nyawit application")
      .optional(),
  ),

  OIDC_CLIENT_ID: optionalString,

  OIDC_AUDIENCE: z.string().optional(),

  OIDC_JWKS_URL: z.url().optional(),

  OIDC_CLOCK_TOLERANCE_SECONDS: z.coerce.number().int().min(0).default(5),

  PORTAL_GROUPS: z.string().optional(),

  CORS_ORIGINS: z.string().default("http://localhost:3000"),

  MAX_BODY_SIZE: z.string().default("50mb"),

  ASSETS_DIR: z.string().min(1).default("/data/assets"),
  ASSETS_MAX_BYTES: z.string().default("5mb"),
  ASSETS_MAX_TOTAL_BYTES: z.string().default("1gb"),
  ASSETS_ALLOWED_TYPES: z
    .string()
    .default("pdf,png,jpg,jpeg,gif,webp,txt,csv,json,xml,zip,xlsx,xls,doc,docx"),

  SCREENSHOTS_DIR: z.string().min(1).default("/data/screenshots"),
  MOCKUPS_DIR: z.string().min(1).default("/data/mockups"),
  MOCKUP_PUBLIC_URL: z.string().default("http://localhost:8081"),
  MOCKUP_PORT: z.coerce.number().int().positive().default(8081),
  MOCKUP_FRAME_ANCESTORS: z.string().optional(),
  PUBLIC_FRONTEND_URL: z.string().default("http://localhost:3000"),
  CONTRACTS_MAX_BYTES: z.string().default("50mb"),

  EVIDENCE_DIR: z.string().min(1).default("/data/evidence"),
  EVIDENCE_REDACTION: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  EVIDENCE_RETENTION_DAYS: z.coerce.number().int().min(0).default(90),
  EVIDENCE_SIGNING_KEY: optionalString,
  EVIDENCE_SIGNING_KEY_ID: z.string().min(1).default("default"),

  SECRETS_KEK_PROVIDER: z.enum(["local", "age"]).default("local"),
  SECRETS_MASTER_KEY: optionalString,
  SECRETS_MASTER_KEY_ID: z.string().min(1).default("default"),
  SECRETS_AGE_RECIPIENT: optionalString,
  SECRETS_AGE_IDENTITY_FILE: optionalString,

  TEST_CYCLE_ENFORCE: z.enum(["off", "warn", "enforce"]).default("off"),
  CONTRACTS_ENFORCE: z.enum(["off", "warn", "enforce"]).default("enforce"),
  TEST_CYCLE_REQUIRE_REFACTOR: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),

  RECORD_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  LIVE_RECORD_PUBLIC_URL: emptyToUndefined(z.url().optional()),
  RECORD_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(600),
  RECORD_MAX_STEPS: z.coerce.number().int().positive().default(200),

  DATABASE_URL: z
    .string()
    .min(1)
    .describe("PostgreSQL connection URL for the QA data store"),

  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),

  DATABASE_CONNECT_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(10),

  DATABASE_PREPARE: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true")
    .describe("Use named prepared statements; disable for PGlite"),

  DATABASE_MIGRATE_ON_BOOT: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),


  RUNNER_URL: optionalString,

  RUNNER_TOKEN: optionalString,

  RUNNER_MODE: z.enum(["http", "local", ""]).default(""),

  RUNNER_BIN: optionalString,

  RUNNER_WORK_DIR: z.string().default("/tmp/qa-run"),

  RUN_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(300),

  RUNNER_CONCURRENCY: z.coerce.number().int().positive().default(1),

  LIVE_PUBLIC_URL: emptyToUndefined(z.url().optional()),

  LIVE_VNC_PASSWORD: optionalString,

  LOCAL_AUTH_TOKEN: optionalString,

  LOCAL_USERNAME: z.string().min(1).default("Local user"),
  })
  .superRefine((env, ctx) => {
    if (env.AUTH_MODE === "local") {
      if (!env.LOCAL_AUTH_TOKEN) {
        ctx.addIssue({
          code: "custom",
          path: ["LOCAL_AUTH_TOKEN"],
          message: "Required when AUTH_MODE=local",
        });
      }
      return;
    }

    if (!env.OIDC_ISSUER) {
      ctx.addIssue({
        code: "custom",
        path: ["OIDC_ISSUER"],
        message: "Required when AUTH_MODE=oidc",
      });
    }
    if (!env.OIDC_CLIENT_ID) {
      ctx.addIssue({
        code: "custom",
        path: ["OIDC_CLIENT_ID"],
        message: "Required when AUTH_MODE=oidc",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function isLocalAuth(env: Env): boolean {
  return env.AUTH_MODE === "local";
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new ConfigError(`Invalid environment configuration:\n${details}`);
  }

  return parsed.data;
}

export function normaliseIssuer(issuer: string): string {
  return `${issuer.replace(/\/+$/, "")}/`;
}

export function parseOrigins(value: string): string[] {
  return value
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function toAuthConfig(env: Env) {
  if (!env.OIDC_ISSUER || !env.OIDC_CLIENT_ID) {
    throw new ConfigError(
      "OIDC_ISSUER and OIDC_CLIENT_ID are required when AUTH_MODE=oidc",
    );
  }

  const audience =
    env.OIDC_AUDIENCE === undefined ? env.OIDC_CLIENT_ID : env.OIDC_AUDIENCE;

  return {
    issuer: normaliseIssuer(env.OIDC_ISSUER),
    issuerUrl: new URL(normaliseIssuer(env.OIDC_ISSUER)),
    audience: audience === "" ? undefined : audience,
    clockToleranceSeconds: env.OIDC_CLOCK_TOLERANCE_SECONDS,
    clientId: env.OIDC_CLIENT_ID,
    jwksUrl: env.OIDC_JWKS_URL,
  };
}

export type AuthConfig = ReturnType<typeof toAuthConfig>;

export function toDatabaseConfig(env: Env) {
  return {
    url: env.DATABASE_URL,
    maxConnections: env.DATABASE_POOL_MAX,
    connectionTimeoutSeconds: env.DATABASE_CONNECT_TIMEOUT_SECONDS,
    prepare: env.DATABASE_PREPARE,
    migrateOnBoot: env.DATABASE_MIGRATE_ON_BOOT,
  };
}

export type DatabaseConfig = ReturnType<typeof toDatabaseConfig>;

export function parseBytes(value: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i.exec(value.trim());
  if (!match) {
    throw new ConfigError(`Not a valid size: "${value}"`);
  }

  const amount = Number(match[1]);
  const unit = (match[2] ?? "b").toLowerCase();
  const multipliers: Record<string, number> = {
    b: 1,
    kb: 1024,
    mb: 1024 ** 2,
    gb: 1024 ** 3,
  };
  return Math.floor(amount * multipliers[unit]!);
}

export type AssetConfig = {
  dir: string;
  maxBytes: number;
  maxTotalBytes: number;
  allowedExtensions: string[];
};

export function toAssetConfig(env: Env): AssetConfig {
  return {
    dir: env.ASSETS_DIR,
    maxBytes: parseBytes(env.ASSETS_MAX_BYTES),
    maxTotalBytes: parseBytes(env.ASSETS_MAX_TOTAL_BYTES),
    allowedExtensions: env.ASSETS_ALLOWED_TYPES.split(",")
      .map((entry) => entry.trim().toLowerCase().replace(/^\./, ""))
      .filter(Boolean),
  };
}

export function toScreenshotConfig(env: Env): { dir: string } {
  return { dir: env.SCREENSHOTS_DIR };
}

export type MockupConfig = {
  dir: string;
  publicUrl: string;
  frameAncestors: string;
  maxBytes: number;
};

export function toMockupConfig(env: Env): MockupConfig {
  const portalOrigin = env.PUBLIC_FRONTEND_URL.replace(/\/+$/, "");
  const ancestors =
    env.MOCKUP_FRAME_ANCESTORS?.trim() ||
    Array.from(
      new Set([
        portalOrigin,
        ...parseOrigins(env.CORS_ORIGINS),
      ]),
    ).join(" ");
  return {
    dir: env.MOCKUPS_DIR,
    publicUrl: env.MOCKUP_PUBLIC_URL.replace(/\/+$/, ""),
    frameAncestors: ancestors,
    maxBytes: parseBytes(env.CONTRACTS_MAX_BYTES),
  };
}

export type RecordConfig = {
  enabled: boolean;
  viewerUrl: string | null;
  timeoutSeconds: number;
  maxSteps: number;
};

export function recordingViewUrl(env: Env): string | null {
  if (!env.LIVE_RECORD_PUBLIC_URL) {
    return null;
  }

  const url = new URL(env.LIVE_RECORD_PUBLIC_URL);
  if (!/\/vnc\.html$/.test(url.pathname)) {
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/vnc.html`;
  }
  url.searchParams.set("autoconnect", "true");
  url.searchParams.set("resize", "scale");
  url.searchParams.set("view_only", "false");
  url.searchParams.set("reconnect", "true");
  if (env.LIVE_VNC_PASSWORD) {
    url.searchParams.set("password", env.LIVE_VNC_PASSWORD);
  }
  return url.toString();
}

export function toRecordConfig(env: Env): RecordConfig {
  return {
    enabled: env.RECORD_ENABLED,
    viewerUrl: recordingViewUrl(env),
    timeoutSeconds: env.RECORD_TIMEOUT_SECONDS,
    maxSteps: env.RECORD_MAX_STEPS,
  };
}

export function toEvidenceConfig(env: Env): EvidenceConfig {
  return {
    dir: env.EVIDENCE_DIR,
    keyId: env.EVIDENCE_SIGNING_KEY_ID,
    signingKey: env.EVIDENCE_SIGNING_KEY ?? null,
  };
}

export function toSecretsConfig(env: Env): SecretsConfig {
  return {
    provider: env.SECRETS_KEK_PROVIDER,
    keyId: env.SECRETS_MASTER_KEY_ID,
    masterKey: env.SECRETS_MASTER_KEY ?? null,
    ageRecipient: env.SECRETS_AGE_RECIPIENT ?? null,
    ageIdentityFile: env.SECRETS_AGE_IDENTITY_FILE ?? null,
  };
}

export function toRunnerConfig(env: Env):
  | { kind: "http"; url: string; token: string | null; timeoutMs: number }
  | { kind: "local"; binary: string; workDir: string; timeoutMs: number }
  | null {
  const timeoutMs = env.RUN_TIMEOUT_SECONDS * 1000;

  if (env.RUNNER_URL) {
    return {
      kind: "http",
      url: env.RUNNER_URL,
      token: env.RUNNER_TOKEN ?? null,
      timeoutMs,
    };
  }

  if (env.RUNNER_MODE === "local" && env.RUNNER_BIN) {
    return {
      kind: "local",
      binary: env.RUNNER_BIN,
      workDir: env.RUNNER_WORK_DIR,
      timeoutMs,
    };
  }

  return null;
}

export type RunnerConfig = NonNullable<ReturnType<typeof toRunnerConfig>>;

export function liveViewUrl(env: Env): string | null {
  if (!env.LIVE_PUBLIC_URL) {
    return null;
  }

  const url = new URL(env.LIVE_PUBLIC_URL);
  if (!/\/vnc\.html$/.test(url.pathname)) {
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/vnc.html`;
  }

  url.searchParams.set("autoconnect", "true");
  url.searchParams.set("resize", "scale");
  url.searchParams.set("view_only", "true");
  url.searchParams.set("reconnect", "true");
  if (env.LIVE_VNC_PASSWORD) {
    url.searchParams.set("password", env.LIVE_VNC_PASSWORD);
  }

  return url.toString();
}

export function runnerConfigStatus(env: Env): {
  configured: boolean;
  kind: "http" | "local" | "none";
  missing: string[];
  timeoutSeconds: number;
} {
  const config = toRunnerConfig(env);

  if (config) {
    return {
      configured: true,
      kind: config.kind,
      missing: [],
      timeoutSeconds: env.RUN_TIMEOUT_SECONDS,
    };
  }

  const missing =
    env.RUNNER_MODE === "local"
      ? ["RUNNER_BIN"]
      : ["RUNNER_URL"];

  return {
    configured: false,
    kind: "none",
    missing,
    timeoutSeconds: env.RUN_TIMEOUT_SECONDS,
  };
}
