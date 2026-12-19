import { HTTPException } from "hono/http-exception";

import type { SuiteStoreApi } from "./suite-store";
import { specPathFromName, toPascalCase } from "./suite-model";
import { toSpecInput } from "./suite-validation";
import { generateSpecSource } from "./spec-blueprint-generator";
import { assetIdsInTest, envRefsInTest } from "./spec-blueprint-model";
import type { ScenarioStep } from "./spec-blueprint-model";

export type ScenarioSpecInput = {
  suiteId: string;
  name: string;
  description: string | null;
  steps: ScenarioStep[];
  metadata?: Record<string, unknown>;
};

export async function createScenarioSpec(
  store: SuiteStoreApi,
  input: ScenarioSpecInput,
  actor: string | null,
) {
  const suite = await store.getSuite(input.suiteId);
  if (!suite) {
    throw new HTTPException(422, {
      message: `suiteId: no suite with id ${input.suiteId}`,
    });
  }

  const name = toPascalCase(input.name);
  const path = specPathFromName(input.name);
  const test = {
    type: "ui-scenario" as const,
    title: name,
    steps: input.steps,
  };

  const available = new Set(Object.keys(suite.env));
  const missing = envRefsInTest(test).filter((key) => !available.has(key));
  if (missing.length > 0) {
    throw new HTTPException(422, {
      message: `test: ${missing.map((key) => `$${key}`).join(", ")} is not set in the suite env`,
    });
  }

  const assets = assetIdsInTest(test);
  const content = generateSpecSource({ name, test, specPath: path });

  const created = await store.createSpec(
    toSpecInput({
      suiteId: input.suiteId,
      path,
      name,
      description: input.description,
      content,
      env: {},
      metadata: {
        builder: "ui-scenario",
        scenario: input.steps,
        ...(assets.length > 0 ? { assets } : {}),
        ...(input.metadata ?? {}),
      },
    }),
    actor,
  );

  await store.syncSpecAssets?.(created.id, assets);
  return created;
}
