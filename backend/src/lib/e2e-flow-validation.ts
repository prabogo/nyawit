import { z } from "zod";

import {
  DEFAULT_E2E_FLOW_STEP_DELAY_SECONDS,
  E2E_FLOW_STEP_KINDS,
  MAX_E2E_FLOW_DELAY_SECONDS,
  normaliseFlowKey,
  type E2eFlowInput,
  type E2eFlowStepInput,
} from "./e2e-flow-model";
import { STAGES } from "./stage";
import {
  describeIssues,
  envByEnvironmentSchema,
  envSchema,
  metadataSchema,
  optionalText,
  stageSchema,
} from "./validation-shared";

const stepDelaySecondsSchema = z
  .number()
  .int("Use whole seconds")
  .min(0, "A delay cannot be negative")
  .max(
    MAX_E2E_FLOW_DELAY_SECONDS,
    `Keep the delay at or under ${MAX_E2E_FLOW_DELAY_SECONDS} seconds`,
  )
  .optional()
  .default(DEFAULT_E2E_FLOW_STEP_DELAY_SECONDS);

const flowKey = z
  .string()
  .trim()
  .min(1, "A flow needs a key")
  .max(60, "Keep the key under 60 characters")
  .transform(normaliseFlowKey)
  .refine((value) => /^[a-z0-9][a-z0-9._-]*$/.test(value), {
    message: "Use letters, digits, dots, dashes and underscores, e.g. `checkout`",
  });

const stepSchema = z
  .object({
    kind: z.enum(E2E_FLOW_STEP_KINDS),
    specId: optionalText,
    nameOverride: optionalText,
    delaySeconds: stepDelaySecondsSchema,
    metadata: metadataSchema,
  })
  .superRefine((step, ctx) => {
    if (!step.specId) {
      ctx.addIssue({
        code: "custom",
        path: ["specId"],
        message: "A step needs a spec",
      });
    }
  })
  .transform(
    (step): E2eFlowStepInput => ({
      kind: step.kind,
      specId: step.specId,
      nameOverride: step.nameOverride,
      delaySeconds: step.delaySeconds,
      metadata: step.metadata,
    }),
  );

const flowFields = {
  key: flowKey,
  name: z.string().trim().min(1, "A flow needs a name").max(160),
  description: optionalText,
  stage: stageSchema,
  env: envSchema,
  envByEnvironment: envByEnvironmentSchema,
  metadata: metadataSchema,
  steps: z
    .array(stepSchema)
    .min(1, "A flow needs at least one step")
    .max(50, "Keep the flow under 50 steps"),
};

export const e2eFlowSchema = z.object(flowFields);

export const e2eFlowUpdateSchema = z.object({
  key: flowKey.optional(),
  name: z.string().trim().min(1).max(160).optional(),
  description: optionalText,
  stage: z.enum(STAGES).optional(),
  env: envSchema.optional(),
  envByEnvironment: envByEnvironmentSchema.optional(),
  metadata: metadataSchema,
  steps: z
    .array(stepSchema)
    .min(1, "A flow needs at least one step")
    .max(50, "Keep the flow under 50 steps")
    .optional(),
});

export const e2eFlowRunSchema = z.object({
  flowId: z.string().trim().min(1, "Select a flow to run"),
  env: envSchema,
  environment: z.string().trim().min(1).optional(),
});

export type E2eFlowPayload = z.infer<typeof e2eFlowSchema>;
export type E2eFlowRunPayload = z.infer<typeof e2eFlowRunSchema>;

export function toE2eFlowInput(value: E2eFlowPayload): E2eFlowInput {
  return {
    key: value.key,
    name: value.name,
    description: value.description,
    env: value.env,
    envByEnvironment: value.envByEnvironment ?? {},
    metadata: value.metadata,
    stage: value.stage,
    steps: value.steps,
  };
}

export function describeE2eFlowIssues(error: z.ZodError): string {
  return describeIssues(error);
}
