import { z } from "zod";

import {
  CONTRACT_KINDS,
  CONTRACT_PROVENANCES,
  type DesignManifest,
} from "./contract-model";

const routePath = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !value.startsWith("/") && !value.includes("..") && !value.includes("\\"), {
    message: "Use a relative route path without ..",
  });

const manifestRouteSchema = z.object({
  path: routePath.refine((value) => value.toLowerCase().endsWith(".html"), {
    message: "A mockup route must point to an .html file",
  }),
  label: z.string().trim().max(120).optional(),
});

export const designManifestSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    routes: z.array(manifestRouteSchema).min(1).max(100),
    viewports: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
    states: z.array(z.string().trim().min(1).max(60)).min(1).max(50),
    testIds: z.array(z.string().trim().min(1).max(200)).max(1000),
  })
  .superRefine((manifest, ctx) => {
    const states = new Set(manifest.states.map((state) => state.toLowerCase()));
    for (const required of ["empty", "loading", "error"]) {
      if (!states.has(required)) {
        ctx.addIssue({
          code: "custom",
          path: ["states"],
          message: `The manifest must include the ${required} state`,
        });
      }
    }
    const ids = new Set<string>();
    for (const id of manifest.testIds) {
      if (ids.has(id)) {
        ctx.addIssue({
          code: "custom",
          path: ["testIds"],
          message: `Duplicate test id: ${id}`,
        });
      }
      ids.add(id);
    }
  });

export function parseDesignManifest(value: unknown): DesignManifest {
  return designManifestSchema.parse(value);
}

export const createContractSchema = z
  .object({
    kind: z.enum(CONTRACT_KINDS),
    subject: z.string().trim().max(500).optional(),
    specId: z.string().trim().max(200).optional(),
    route: routePath.optional(),
    provenance: z.enum(CONTRACT_PROVENANCES).default("authored"),
    sourceRunId: z.string().trim().max(200).optional(),
    artifactBase64: z.string().min(1).optional(),
    artifact: z.unknown().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === "ui-mockup") {
      if (!value.specId && !value.subject) {
        ctx.addIssue({
          code: "custom",
          path: ["specId"],
          message: "A UI mockup needs a specId",
        });
      }
      if (!value.artifactBase64) {
        ctx.addIssue({
          code: "custom",
          path: ["artifactBase64"],
          message: "A UI mockup needs a zip archive encoded as base64",
        });
      }
    } else if (value.artifact === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["artifact"],
        message: "An API or GraphQL contract needs an artifact document",
      });
    }
    if (value.provenance === "derived" && !value.sourceRunId) {
      ctx.addIssue({
        code: "custom",
        path: ["sourceRunId"],
        message: "A derived contract needs the source run id",
      });
    }
  });

export type CreateContractPayload = z.infer<typeof createContractSchema>;

export const approveContractSchema = z.object({
  comment: z
    .string()
    .trim()
    .max(4000, "Keep the note under 4000 characters")
    .optional()
    .transform((value) => (value && value !== "" ? value : undefined)),
  promoteDerived: z.boolean().optional(),
  reviewedStates: z.array(z.string().trim().min(1)).optional(),
  reviewTrace: z.unknown().optional(),
});

export type ApproveContractPayload = z.infer<typeof approveContractSchema>;

export const rejectContractSchema = z.object({
  comment: z.string().trim().min(1, "A rejection needs a note").max(4000),
});

export const contractListQuerySchema = z.object({
  kind: z.string().trim().optional(),
  status: z.string().trim().optional(),
  subject: z.string().trim().optional(),
  limit: z.coerce.number().int().positive().max(500).optional(),
});

export const validateContractSchema = z.object({
  limit: z.coerce.number().int().positive().max(200).optional(),
  runIds: z.array(z.string().trim().min(1)).max(100).optional(),
});
