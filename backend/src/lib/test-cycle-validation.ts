import { z } from "zod";

import { TEST_CYCLE_STAGES } from "./test-cycle-model";
import { envSchema, metadataSchema, optionalText } from "./validation-shared";

export const startTestCycleSchema = z.object({
  metadata: metadataSchema,
});

export const runTestCycleStageSchema = z.object({
  stage: z.enum(TEST_CYCLE_STAGES),
  environment: z.string().trim().min(1).optional(),
  env: envSchema,
  baseUrl: optionalText,
});
