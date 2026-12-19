import { z } from "zod";

import { dynamicValueViolation } from "./dynamic-values";
import { DEFAULT_STAGE, STAGES } from "./stage";

export const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

export const metadataSchema = z.record(z.string(), z.unknown()).optional().default({});

export const envSchema = z
  .record(z.string().min(1), z.union([z.string(), z.number(), z.boolean()]))
  .optional()
  .default({})
  .superRefine((value, ctx) => {
    for (const [key, entry] of Object.entries(value)) {
      const violation = dynamicValueViolation(String(entry));
      if (violation !== null) {
        ctx.addIssue({ code: "custom", message: `${key}: ${violation}`, path: [key] });
      }
    }
  })
  .transform((value) => {
    const env: Record<string, string> = {};
    for (const [key, entry] of Object.entries(value)) {
      env[key] = String(entry);
    }
    return env;
  });

export const envByEnvironmentSchema = z
  .record(z.string().min(1), envSchema)
  .optional()
  .default({});

export const stageSchema = z.enum(STAGES).optional().default(DEFAULT_STAGE);

export function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) =>
      issue.path.length > 0
        ? `${issue.path.join(".")}: ${issue.message}`
        : issue.message,
    )
    .join("; ");
}
