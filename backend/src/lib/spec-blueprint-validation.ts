import { z } from "zod";

import {
  ASSERTION_OPS,
  BLUEPRINT_LIMITS,
  HTTP_METHODS,
  MAX_SCENARIO_DELAY_SECONDS,
  SCENARIO_ACTIONS,
  SELECTOR_STRATEGIES,
  type BlueprintTest,
} from "./spec-blueprint-model";
import { toPascalCase } from "./suite-model";
import { specSchema } from "./suite-validation";


const tokenFree = {
  check: (value: string) => !value.includes("{{"),
  message: "Dynamic values belong in env values, not the test steps",
};

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "This field is required")
    .max(max)
    .refine(tokenFree.check, { message: tokenFree.message });

const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .refine(tokenFree.check, { message: tokenFree.message })
    .nullable()
    .optional()
    .transform((value) => (value === undefined || value === null || value.trim() === "" ? null : value));

const url = text(BLUEPRINT_LIMITS.urlChars).refine(
  (value) => value.startsWith("/") || /^https?:\/\//i.test(value) || value.startsWith("$"),
  { message: "Use a path starting with /, an http(s) URL, or $KEY for the base URL" },
);

const selectorStrategy = z.enum(SELECTOR_STRATEGIES);
const op = z.enum(ASSERTION_OPS);

const responsePath = z
  .string()
  .trim()
  .regex(
    /^body(\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])+$/,
    "Use a response path starting with body, e.g. body.data.id",
  );

const assertion = z
  .object({
    path: responsePath,
    op,
    value: optionalText(BLUEPRINT_LIMITS.urlChars),
  })
  .superRefine((entry, ctx) => {
    if (entry.op !== "exists" && entry.op !== "absent" && entry.value === null) {
      ctx.addIssue({
        code: "custom",
        message: `${entry.op} needs a value`,
        path: ["value"],
      });
    }
    if ((entry.op === "gt" || entry.op === "lt") && entry.value !== null) {
      if (!Number.isFinite(Number(entry.value))) {
        ctx.addIssue({
          code: "custom",
          message: `${entry.op} needs a number`,
          path: ["value"],
        });
      }
    }
  });

const header = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/, "Use an HTTP header name"),
  value: optionalText(BLUEPRINT_LIMITS.urlChars),
});

const scenarioValue = z
  .string()
  .max(BLUEPRINT_LIMITS.urlChars)
  .refine(tokenFree.check, { message: tokenFree.message })
  .default("");

const scenarioStep = z
  .object({
    action: z.enum(SCENARIO_ACTIONS),
    strategy: selectorStrategy.default("testid"),
    target: z
      .string()
      .trim()
      .max(BLUEPRINT_LIMITS.targetChars)
      .refine(tokenFree.check, { message: tokenFree.message })
      .default(""),
    value: scenarioValue,
    present: z.boolean().default(true),
    assetId: z
      .string()
      .trim()
      .max(BLUEPRINT_LIMITS.targetChars)
      .refine(tokenFree.check, { message: tokenFree.message })
      .nullable()
      .optional()
      .default(null),
    endStrategy: selectorStrategy.default("testid"),
    endTarget: z
      .string()
      .trim()
      .max(BLUEPRINT_LIMITS.targetChars)
      .refine(tokenFree.check, { message: tokenFree.message })
      .default(""),
    delaySeconds: z
      .number()
      .int("Use whole seconds")
      .min(0, "A delay cannot be negative")
      .max(
        MAX_SCENARIO_DELAY_SECONDS,
        `Keep the delay at or under ${MAX_SCENARIO_DELAY_SECONDS} seconds`,
      )
      .optional()
      .default(0),
  })
  .superRefine((step, ctx) => {
    const needsTarget =
      step.action === "click" ||
      step.action === "dblclick" ||
      step.action === "hover" ||
      step.action === "fill" ||
      step.action === "press" ||
      step.action === "select" ||
      step.action === "check" ||
      step.action === "uncheck" ||
      step.action === "uploadFile" ||
      step.action === "dragTo" ||
      step.action === "expectVisible" ||
      step.action === "expectValue" ||
      step.action === "expectChecked" ||
      step.action === "expectCount";
    const needsValue =
      step.action === "goto" ||
      step.action === "press" ||
      step.action === "select" ||
      step.action === "expectValue" ||
      step.action === "expectCount" ||
      step.action === "expectUrl" ||
      step.action === "expectTitle";

    if (step.action === "expectText" && step.target.trim() === "") {
      ctx.addIssue({ code: "custom", message: "Expect text needs text", path: ["target"] });
    }
    if (needsTarget && step.target === "") {
      ctx.addIssue({ code: "custom", message: "Choose a target", path: ["target"] });
    }
    if (needsValue && step.value.trim() === "") {
      ctx.addIssue({ code: "custom", message: "This action needs a value", path: ["value"] });
    }
    if (step.action === "dragTo" && step.endTarget.trim() === "") {
      ctx.addIssue({ code: "custom", message: "Choose a drop target", path: ["endTarget"] });
    }
    if (step.action === "uploadFile" && (step.assetId ?? "").trim() === "") {
      ctx.addIssue({ code: "custom", message: "Choose a file to upload", path: ["assetId"] });
    }
    if (step.action === "expectCount" && step.value.trim() !== "") {
      if (!Number.isFinite(Number(step.value))) {
        ctx.addIssue({ code: "custom", message: "Expect count needs a number", path: ["value"] });
      }
    }
  });

const testSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("api"),
    method: z.enum(HTTP_METHODS),
    url,
    headers: z.array(header).max(BLUEPRINT_LIMITS.headers).default([]),
    body: optionalText(BLUEPRINT_LIMITS.bodyChars).refine(
      (value) => value === null || isJson(value),
      { message: "Use valid JSON" },
    ),
    expectedStatus: z.number().int().min(100).max(599).nullable().optional().default(null),
    assertions: z.array(assertion).max(BLUEPRINT_LIMITS.assertions).default([]),
  }),
  z.object({
    type: z.literal("graphql"),
    url,
    query: text(BLUEPRINT_LIMITS.queryChars),
    variables: optionalText(BLUEPRINT_LIMITS.bodyChars)
      .refine((value) => value === null || isJson(value), { message: "Use valid JSON" }),
    expectedStatus: z.number().int().min(100).max(599).nullable().optional().default(null),
    assertions: z.array(assertion).max(BLUEPRINT_LIMITS.assertions).default([]),
  }),
  z.object({
    type: z.literal("ui-scenario"),
    steps: z
      .array(scenarioStep)
      .min(1, "Record at least one step")
      .max(BLUEPRINT_LIMITS.steps),
  }),
]);

const blueprintName = z
  .string()
  .trim()
  .min(1, "A spec needs a name")
  .max(160, "Keep the name under 160 characters")
  .refine((value) => toPascalCase(value) !== "", {
    message: "Use at least one letter or digit",
  });

export const blueprintSchema = specSchema
  .omit({ content: true, metadata: true, path: true, name: true })
  .extend({ name: blueprintName, test: testSchema });

export const blueprintCreateSchema = blueprintSchema.omit({ env: true });

export type BlueprintPayload = z.infer<typeof blueprintSchema>;

export function blueprintTest(
  value: Pick<BlueprintPayload, "name" | "test">,
): BlueprintTest {
  return { ...value.test, title: toPascalCase(value.name) } as BlueprintTest;
}

function isJson(value: string): boolean {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}
