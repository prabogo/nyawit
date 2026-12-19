import { z } from "zod";

import {
  BROWSERS,
  DEFAULT_RUNNER_VERSION,
  defaultSpecName,
  normaliseSpecPath,
  isSafeSpecPath,
  type SuiteInput,
  type SpecInput,
} from "./suite-model";
import { DEFAULT_STAGE, type Stage } from "./stage";
import {
  describeIssues,
  envByEnvironmentSchema,
  envSchema,
  metadataSchema,
  optionalText,
  stageSchema,
} from "./validation-shared";

export { describeIssues };

const baseUrlByEnvironmentSchema = z
  .record(z.string().min(1), z.string().trim())
  .optional()
  .default({})
  .transform((value) => {
    const urls: Record<string, string> = {};
    for (const [key, url] of Object.entries(value)) {
      if (url !== "") {
        urls[key] = url;
      }
    }
    return urls;
  });

const suiteKey = z
  .string()
  .trim()
  .min(1, "A suite needs a key")
  .max(60, "Keep the key under 60 characters")
  .transform((value) => value.toLowerCase().replace(/[^a-z0-9._-]+/g, "-"))
  .refine((value) => /^[a-z0-9][a-z0-9._-]*$/.test(value), {
    message: "Use letters, digits, dots, dashes and underscores",
  });

const suiteFields = {
  key: suiteKey,
  name: z.string().trim().min(1, "A suite needs a name").max(120),
  baseUrl: optionalText,
  baseUrlByEnvironment: baseUrlByEnvironmentSchema,
  env: envSchema,
  envByEnvironment: envByEnvironmentSchema,
  browser: optionalText,
  specPattern: z.string().trim().min(1).default("e2e/**/*.spec.ts"),
  description: optionalText,
  metadata: metadataSchema,
};

export const suiteSchema = z.object(suiteFields);

export const suiteUpdateSchema = suiteSchema.partial();

const specPath = z
  .string()
  .trim()
  .min(1, "A spec needs a path")
  .max(200, "Keep the path under 200 characters")
  .transform(normaliseSpecPath)
  .refine(isSafeSpecPath, {
    message:
      "Use a path ending in .spec.ts under the suite, e.g. e2e/ReserveStock.spec.ts",
  });

const specFields = {
  suiteId: z.string().trim().min(1, "Select a suite"),
  stage: stageSchema,
  path: specPath,
  name: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((value) => (value && value !== "" ? value : null))
    .nullable(),
  description: optionalText,
  content: z
    .string()
    .min(1, "A spec needs a source file")
    .max(256_000, "Keep the spec under 256 KB"),
  env: envSchema,
  envByEnvironment: envByEnvironmentSchema,
  metadata: metadataSchema,
};

export const specSchema = z.object(specFields);

export const specUpdateSchema = specSchema.partial().extend({
  suiteId: z.string().trim().min(1).optional(),
  quarantined: z.boolean().optional(),
  quarantineReason: optionalText,
});

export const quarantineSchema = z
  .object({
    quarantined: z.boolean(),
    reason: optionalText,
    quarantineReason: optionalText,
  })
  .transform((value) => ({
    quarantined: value.quarantined,
    reason: value.reason ?? value.quarantineReason ?? null,
  }));

export const runSchema = z.object({
  specId: z.string().trim().min(1, "Select a spec to run"),
  env: envSchema,
  environment: z.string().trim().min(1).optional(),
  browser: optionalText,
  baseUrl: optionalText,
});

export type SuitePayload = z.infer<typeof suiteSchema>;
export type SpecPayload = z.infer<typeof specSchema>;
export type SpecInputPayload = Omit<SpecPayload, "stage" | "envByEnvironment"> & {
  stage?: Stage;
  envByEnvironment?: SpecPayload["envByEnvironment"];
};
export type RunPayload = z.infer<typeof runSchema>;

export function toSuiteInput(
  value: SuitePayload,
): SuiteInput {
  return {
    key: value.key,
    name: value.name,
    baseUrl: value.baseUrl,
    baseUrlByEnvironment: value.baseUrlByEnvironment ?? {},
    env: value.env,
    envByEnvironment: value.envByEnvironment ?? {},
    browser: value.browser,
    specPattern: value.specPattern,
    description: value.description,
    metadata: value.metadata,
  };
}

export function toSpecInput(value: SpecInputPayload): SpecInput {
  return {
    suiteId: value.suiteId,
    path: value.path,
    name: value.name ?? defaultSpecName(value.path),
    description: value.description,
    content: value.content,
    env: value.env,
    envByEnvironment: value.envByEnvironment ?? {},
    metadata: value.metadata,
    stage: value.stage ?? DEFAULT_STAGE,
  };
}

export function runnerVersion(): string {
  return process.env.RUNNER_VERSION?.trim() || DEFAULT_RUNNER_VERSION;
}

export const BROWSER_OPTIONS = BROWSERS;
