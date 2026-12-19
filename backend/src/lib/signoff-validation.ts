import { z } from "zod";

import { SIGNOFF_DECISIONS } from "./signoff-model";

export const signoffSchema = z.object({
  decision: z.enum(SIGNOFF_DECISIONS),
  comment: z
    .string()
    .trim()
    .max(4000, "Keep the note under 4000 characters")
    .optional()
    .transform((value) => (value && value !== "" ? value : undefined)),
  override: z.boolean().optional(),
});

export type SignoffPayloadInput = z.infer<typeof signoffSchema>;