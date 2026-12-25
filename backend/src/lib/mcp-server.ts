import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  isUniqueViolation,
  type SuiteStoreApi,
} from "./suite-store";
import {
  describeIssues,
  runSchema,
  specSchema,
  specUpdateSchema,
  suiteSchema,
  suiteUpdateSchema,
  toSpecInput,
  toSuiteInput,
} from "./suite-validation";
import {
  e2eFlowRunSchema,
  e2eFlowSchema,
  e2eFlowUpdateSchema,
  toE2eFlowInput,
} from "./e2e-flow-validation";
import type { E2eFlowStoreApi } from "./e2e-flow-store";
import type { RunService } from "./run-service";
import type { E2eFlowRunService } from "./e2e-flow-run-service";
import type { TestCycleService } from "./test-cycle-service";
import type { SignoffService } from "./signoff-service";
import type { EvidenceService } from "./evidence";
import type { AuthenticatedUser } from "../types";
import { buildEvidenceManifest, evidenceDigest } from "./evidence";
import { specPathFromName, toPascalCase, type Suite, type Spec } from "./suite-model";
import type { E2eFlow } from "./e2e-flow-model";
import { blueprintCreateSchema, blueprintTest } from "./spec-blueprint-validation";
import {
  MAX_SCENARIO_DELAY_SECONDS,
  SCENARIO_ACTIONS,
  SELECTOR_STRATEGIES,
  assetIdsInTest,
  envRefsInTest,
} from "./spec-blueprint-model";
import { generateSpecSource } from "./spec-blueprint-generator";
import { verifyChange } from "./change-verification";
import { STAGES } from "./stage";
import type { ContractService } from "./contract-service";
import { selectorContractViolation } from "./contract-selectors";

const stageInput = z
  .enum(STAGES)
  .optional()
  .describe("Stage: red expects a failing test, green and refactor expect a pass");


const envInput = z
  .record(z.string().min(1), z.union([z.string(), z.number(), z.boolean()]))
  .describe(
    "Flat KEY=value map; dynamic tokens like {{UUID}} resolve once per run. " +
      "Secret-like keys are encrypted at rest and returned as [REDACTED]; " +
      "send [REDACTED] back to keep the stored value.",
  );

const envByEnvironmentInput = z
  .record(z.string().min(1), envInput)
  .optional()
  .describe("Per-environment overrides keyed by environment key, e.g. { staging: { BASE_URL: 'https://staging.example' } }");

const baseUrlByEnvironmentInput = z
  .record(z.string().min(1), z.string())
  .optional()
  .describe("Per-environment base URLs keyed by environment key, e.g. { staging: 'https://staging.example' }");

const environmentInput = z
  .string()
  .min(1)
  .optional()
  .describe("Environment key to run against, e.g. `dev`, `staging`, `prod`");

const metadataInput = z.record(z.string(), z.unknown());

const changeCommitInput = z
  .union([
    z.string(),
    z.object({
      sha: z.string().optional(),
      ref: z.string().optional(),
      id: z.string().optional(),
      hash: z.string().optional(),
      diff: z.string().optional(),
      patch: z.string().optional(),
      files: z.array(z.string()).optional(),
      paths: z.array(z.string()).optional(),
      changedFiles: z.array(z.string()).optional(),
    }),
  ])
  .optional()
  .describe("Commit sha/ref or an object with sha, patch and/or changed files");

const changeDiffInput = z
  .union([
    z.string(),
    z.array(z.string()),
    z.object({
      diff: z.string().optional(),
      patch: z.string().optional(),
      text: z.string().optional(),
      files: z.array(z.string()).optional(),
      paths: z.array(z.string()).optional(),
      changedFiles: z.array(z.string()).optional(),
    }),
  ])
  .optional()
  .describe("Unified diff text, changed file paths, or an object with patch/files");

const suiteRefInput = z
  .string()
  .min(1)
  .describe("Suite node id or key, e.g. `demo`");

const specRefInput = z.string().min(1).describe("Spec node id from list_specs");

const flowRefInput = z
  .string()
  .min(1)
  .describe("Flow node id or key, e.g. `checkout`");

const stepInput = z.object({
  kind: z.literal("spec").optional().describe("Only `spec` steps exist; defaults to it"),
  specId: z
    .string()
    .min(1)
    .describe("Spec node id from list_specs; filter by suite when choosing"),
  nameOverride: z.string().optional().describe("Label shown in the flow timeline"),
  delaySeconds: z
    .number()
    .int()
    .min(0)
    .max(600)
    .optional()
    .describe("Whole seconds to wait before this step; defaults to 1, 0 disables"),
  metadata: metadataInput.optional(),
});

export type PortalMcpDeps = {
  contracts?: ContractService;
  suiteStore: SuiteStoreApi;
  e2eFlowStore: E2eFlowStoreApi;
  suiteRuns: RunService;
  e2eFlowRuns: E2eFlowRunService;
  testCycles?: TestCycleService;
  actor: string;
  user?: AuthenticatedUser;
  signoffs?: SignoffService;
  evidence?: EvidenceService;
};

type ToolResult =
  | { content: { type: "text"; text: string }[]; isError?: false }
  | { content: { type: "text"; text: string }[]; isError: true };

function ok(value: unknown): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
  };
}

function fail(error: unknown): ToolResult {
  const message =
    error instanceof Error ? error.message : typeof error === "string" ? error : "Tool failed";
  return { isError: true, content: [{ type: "text", text: message }] };
}

function parse<T>(
  schema: z.ZodType<T>,
  value: unknown,
  describe: (error: z.ZodError) => string = describeIssues,
): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(describe(result.error));
  }
  return result.data;
}

function omit<T extends Record<string, unknown>>(value: T, keys: readonly string[]): Partial<T> {
  const next: Record<string, unknown> = { ...value };
  for (const key of keys) {
    delete next[key];
  }
  return next as Partial<T>;
}

function failDuplicate(error: unknown, message: string): ToolResult {
  return fail(isUniqueViolation(error) ? new Error(message) : error);
}

export function createPortalMcpServer(deps: PortalMcpDeps): McpServer {
  const { suiteStore, e2eFlowStore, suiteRuns, e2eFlowRuns, actor } = deps;
  const evidence = deps.evidence;
  const testCycles = deps.testCycles;
  const contracts = deps.contracts;

  const server = new McpServer(
    { name: "nyawit", version: "0.1.0" },
    {
      instructions:
        "NYAWIT verifies behaviour with Playwright specs. Best-practice " +
        "workflow: (1) list_suites and list_specs (get_spec for source) before " +
        "writing, so you reuse real suite and spec ids; (2) create_suite/" +
        "update_suite when setup is missing, create_scenario for a UI journey " +
        "or create_spec for API, GraphQL and custom Playwright specs, keeping " +
        "values in suite/spec env, update_spec to refine, and create_flow/" +
        "update_flow for ordered journeys; (3) verify_change with a commit/diff " +
        "(or explicit specs/flows) resolves the touched specs and flows, drives " +
        "the red-green-refactor cycle, and returns verdicts, evidence digests, " +
        "any failing HTTP call, definitionOfDone and the next action. Before " +
        "implementing, create the blueprint contract, request review and stop: " +
        "approval is human-only and approve_contract is not an MCP tool. UI mockups " +
        "are shared by bundle digest, so one contract/approval covers every spec " +
        "using that bundle. Repeat " +
        "verify_change until the verdict is met and definitionOfDone.passed is " +
        "true; do not stop at green when refactor is required. Use run_spec/" +
        "run_flow only for ad-hoc runs, and get_run/" +
        "get_run_evidence to inspect results. Runs are synchronous and may take " +
        "minutes; `unavailable` is never a pass. Sign-off is a human decision " +
        "and is not exposed over MCP.",
    },
  );

  const findSuite = async (reference: string): Promise<Suite> => {
    const suite = await suiteStore.getSuite(reference);
    if (!suite) {
      throw new Error(`No suite with id or key ${reference}`);
    }
    return suite;
  };

  const findSpec = async (reference: string): Promise<Spec> => {
    const spec = await suiteStore.getSpec(reference);
    if (!spec) {
      throw new Error(`No spec with id ${reference}`);
    }
    return spec;
  };

  const findFlow = async (reference: string): Promise<E2eFlow> => {
    const flow = await e2eFlowStore.getFlow(reference);
    if (!flow) {
      throw new Error(`No E2E flow with id or key ${reference}`);
    }
    return flow;
  };

  const assertStepsResolvable = async (
    steps: readonly { kind: string; specId: string | null }[],
  ): Promise<void> => {
    for (const [index, step] of steps.entries()) {
      if (step.kind === "spec" && step.specId) {
        if (!(await suiteStore.getSpec(step.specId))) {
          throw new Error(`steps.${index}.specId: no spec with id ${step.specId}`);
        }
      }
    }
  };

  const toSteps = (
    steps: readonly z.infer<typeof stepInput>[],
  ): {
    kind: "spec";
    specId: string;
    nameOverride: string | null;
    delaySeconds?: number;
    metadata: Record<string, unknown>;
  }[] =>
    steps.map((step) => ({
      kind: "spec" as const,
      specId: step.specId,
      nameOverride: step.nameOverride ?? null,
      delaySeconds: step.delaySeconds,
      metadata: step.metadata ?? {},
    }));

  server.registerTool(
    "list_suites",
    {
      title: "List suites",
      description: "List every suite, optionally filtered by a search term.",
      inputSchema: { search: z.string().optional() },
    },
    async ({ search }) => {
      try {
        return ok(await suiteStore.listSuites({ search: search ?? null }));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "create_suite",
    {
      title: "Create a suite",
      description: "Create one suite. `key` is the stable natural key.",
      inputSchema: {
        key: z.string().describe("Slug, e.g. `my-suite`"),
        name: z.string(),
        baseUrl: z.string().optional(),
        baseUrlByEnvironment: baseUrlByEnvironmentInput,
        env: envInput.optional(),
        envByEnvironment: envByEnvironmentInput,
        browser: z.string().optional(),
        specPattern: z.string().optional(),
        description: z.string().optional(),
        metadata: metadataInput.optional(),
      },
    },
    async (args) => {
      try {
        const payload = parse(suiteSchema, args);
        const created = await suiteStore.createSuite(toSuiteInput(payload), actor);
        return ok(created);
      } catch (error) {
        return failDuplicate(error, `A suite with the key ${String(args.key)} already exists`);
      }
    },
  );

  server.registerTool(
    "update_suite",
    {
      title: "Update a suite",
      description: "Patch a suite by id or key; omitted fields keep their stored value.",
      inputSchema: {
        suite: suiteRefInput,
        key: z.string().optional(),
        name: z.string().optional(),
        baseUrl: z.string().optional(),
        baseUrlByEnvironment: baseUrlByEnvironmentInput,
        env: envInput.optional(),
        envByEnvironment: envByEnvironmentInput,
        browser: z.string().optional(),
        specPattern: z.string().optional(),
        description: z.string().optional(),
        metadata: metadataInput.optional(),
      },
    },
    async (args) => {
      try {
        const existing = await findSuite(args.suite);
        const patch = parse(suiteUpdateSchema, omit(args, ["suite"]));
        const merged = parse(suiteSchema, {
          key: patch.key ?? existing.key,
          name: patch.name ?? existing.name,
          baseUrl: patch.baseUrl === undefined ? existing.baseUrl : patch.baseUrl,
          baseUrlByEnvironment:
            patch.baseUrlByEnvironment ?? existing.baseUrlByEnvironment,
          env: patch.env ?? existing.env,
          envByEnvironment:
            patch.envByEnvironment ?? existing.envByEnvironment,
          browser: patch.browser === undefined ? existing.browser : patch.browser,
          specPattern: patch.specPattern ?? existing.specPattern,
          description:
            patch.description === undefined ? existing.description : patch.description,
          metadata: patch.metadata ?? existing.metadata,
        });
        const updated = await suiteStore.replaceSuite(
          existing.id,
          toSuiteInput(merged),
          actor,
        );
        return ok(updated);
      } catch (error) {
        return failDuplicate(error, "A suite with this key already exists");
      }
    },
  );

  server.registerTool(
    "list_specs",
    {
      title: "List specs",
      description:
        "List specs, optionally filtered by suite, search term, last status, " +
        "quarantine tag or flake window.",
      inputSchema: {
        suite: suiteRefInput.optional(),
        search: z.string().optional(),
        status: z.string().optional(),
        quarantined: z.boolean().optional(),
        window: z.number().int().positive().max(200).optional(),
      },
    },
    async ({ suite, search, status, quarantined, window }) => {
      try {
        const suiteId = suite ? (await findSuite(suite)).id : null;
        return ok(
          await suiteStore.listSpecs({
            suiteId,
            search: search ?? null,
            status: status ?? null,
            quarantined: quarantined ?? null,
            flakeWindow: window ?? null,
          }),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "get_spec",
    {
      title: "Get a spec",
      description:
        "Read one spec by id, including its source, env, versions, flake score " +
        "and quarantine tag.",
      inputSchema: { spec: specRefInput },
    },
    async ({ spec }) => {
      try {
        const found = await findSpec(spec);
        const testCycle = testCycles
          ? await testCycles.statusForSpec(found.id)
          : null;
        return ok({ ...found, testCycle });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "create_spec",
    {
      title: "Create a spec",
      description:
        "Create a Playwright spec from `.spec.ts` source under a suite. Prefer " +
        "`create_scenario` for UI journeys so the generated fixture records evidence.",
      inputSchema: {
        suite: suiteRefInput,
        path: z.string().describe("e2e/<Name>.spec.ts"),
        name: z.string().optional(),
        description: z.string().optional(),
        stage: stageInput,
        content: z.string().describe("The Playwright spec source"),
        env: envInput.optional(),
        envByEnvironment: envByEnvironmentInput,
        metadata: metadataInput.optional(),
      },
    },
    async (args) => {
      try {
        const suite = await findSuite(args.suite);
        const payload = parse(specSchema, {
          suiteId: suite.id,
          path: args.path,
          name: args.name,
          description: args.description,
          stage: args.stage,
          content: args.content,
          env: args.env,
          envByEnvironment: args.envByEnvironment,
          metadata: args.metadata,
        });
        const created = await suiteStore.createSpec(toSpecInput(payload), actor);
        return ok(created);
      } catch (error) {
        return failDuplicate(error, `A spec already exists at ${String(args.path)}`);
      }
    },
  );

  server.registerTool(
    "create_scenario",
    {
      title: "Create a UI scenario",
      description:
        "Record an ordered UI journey (navigate, click, fill, assert) and generate " +
        "a Playwright spec. The generated fixture captures screenshots, console " +
        "output, HTTP calls and failure traces.",
      inputSchema: {
        suite: suiteRefInput,
        name: z.string().describe("Used for the spec name, file path and test title"),
        description: z.string().optional(),
        steps: z
          .array(
            z.object({
              action: z.enum(SCENARIO_ACTIONS),
              strategy: z
                .enum(SELECTOR_STRATEGIES)
                .optional()
                .describe("Selector strategy; defaults to testid"),
              target: z
                .string()
                .optional()
                .describe("Selector or text, depending on the action"),
              value: z
                .string()
                .optional()
                .describe("Input value, key, option, URL or expected text"),
              present: z
                .boolean()
                .optional()
                .describe("For expectations: true asserts present, false asserts absent"),
              assetId: z
                .string()
                .optional()
                .describe("Library asset id for an uploadFile step"),
              endStrategy: z
                .enum(SELECTOR_STRATEGIES)
                .optional()
                .describe("Destination selector strategy for dragTo"),
              endTarget: z
                .string()
                .optional()
                .describe("Destination selector for dragTo"),
              delaySeconds: z
                .number()
                .int()
                .min(0)
                .max(MAX_SCENARIO_DELAY_SECONDS)
                .optional()
                .describe("Whole seconds to wait before this step"),
            }),
          )
          .min(1)
          .max(50),
      },
    },
    async (args) => {
      const path = specPathFromName(args.name);
      try {
        const suite = await findSuite(args.suite);
        const payload = parse(blueprintCreateSchema, {
          suiteId: suite.id,
          name: args.name,
          description: args.description,
          test: {
            type: "ui-scenario",
            steps: args.steps.map((step) => ({
              action: step.action,
              strategy: step.strategy ?? "testid",
              target: step.target ?? "",
              value: step.value ?? "",
              present: step.present ?? true,
              assetId: step.assetId ?? null,
              endStrategy: step.endStrategy ?? "testid",
              endTarget: step.endTarget ?? "",
              delaySeconds: step.delaySeconds ?? 0,
            })),
          },
        });

        const test = blueprintTest(payload);
        const available = new Set([
          ...Object.keys(suite.env),
          ...Object.values(suite.envByEnvironment ?? {}).flatMap((env) => Object.keys(env)),
        ]);
        const missing = envRefsInTest(test).filter((key) => !available.has(key));
        if (missing.length > 0) {
          throw new Error(
            `test: ${missing.map((key) => `$${key}`).join(", ")} is not set in the suite env`,
          );
        }

        const name = toPascalCase(payload.name);
        const content = generateSpecSource({ name, test, specPath: path });
        const created = await suiteStore.createSpec(
          toSpecInput({
            suiteId: suite.id,
            path,
            name,
            description: payload.description,
            content,
            env: {},
            metadata: {
              builder: "ui-scenario",
              scenario: test.type === "ui-scenario" ? test.steps : [],
              ...(assetIdsInTest(test).length > 0
                ? { assets: assetIdsInTest(test) }
                : {}),
            },
          }),
          actor,
        );
        await suiteStore.syncSpecAssets?.(created.id, assetIdsInTest(test));
        return ok(created);
      } catch (error) {
        return failDuplicate(error, `A spec already exists at ${path}`);
      }
    },
  );

  server.registerTool(
    "update_spec",
    {
      title: "Update a spec",
      description:
        "Patch a spec by id. A changed source bumps a version; omitted fields are kept.",
      inputSchema: {
        spec: specRefInput,
        suite: suiteRefInput.optional(),
        path: z.string().optional(),
        name: z.string().optional(),
        description: z.string().optional(),
        stage: stageInput,
        content: z.string().optional(),
        env: envInput.optional(),
        envByEnvironment: envByEnvironmentInput,
        metadata: metadataInput.optional(),
        quarantined: z.boolean().optional(),
        reason: z.string().optional().describe("Quarantine reason"),
        quarantineReason: z.string().optional().describe("Quarantine reason"),
      },
    },
    async (args) => {
      try {
        const existing = await findSpec(args.spec);
        const patch = parse(
          specUpdateSchema,
          omit(args, ["spec", "suite", "reason"]),
        );
        const suiteId = args.suite ? (await findSuite(args.suite)).id : existing.suiteId;
        const merged = parse(specSchema, {
          suiteId,
          path: patch.path ?? existing.path,
          name: patch.name === undefined ? existing.name : patch.name,
          description:
            patch.description === undefined ? existing.description : patch.description,
          stage: patch.stage ?? existing.stage,
          content: patch.content ?? existing.content,
          env: patch.env ?? existing.env,
          envByEnvironment:
            patch.envByEnvironment ?? existing.envByEnvironment,
          metadata: patch.metadata ?? existing.metadata,
        });
        const selectorError = await selectorContractViolation(
          contracts,
          existing.id,
          merged.metadata,
        );
        if (selectorError) {
          throw new Error(selectorError);
        }
        let updated = await suiteStore.replaceSpec(
          existing.id,
          toSpecInput(merged),
          actor,
        );
        if (
          args.quarantined !== undefined ||
          args.reason !== undefined ||
          patch.quarantineReason !== undefined
        ) {
          await suiteStore.setSpecQuarantine?.(
            existing.id,
            {
              quarantined:
                args.quarantined ?? patch.quarantined ?? existing.quarantined ?? false,
              reason:
                args.reason ??
                patch.quarantineReason ??
                existing.quarantineReason ??
                null,
            },
            actor,
          );
          updated = await suiteStore.getSpec(existing.id);
        }
        return ok(updated);
      } catch (error) {
        return failDuplicate(error, "A spec already exists at this path");
      }
    },
  );

  server.registerTool(
    "list_flows",
    {
      title: "List E2E flows",
      description: "List E2E flows, optionally filtered by a search term.",
      inputSchema: { search: z.string().optional() },
    },
    async ({ search }) => {
      try {
        return ok(await e2eFlowStore.listFlows({ search: search ?? null }));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "get_flow",
    {
      title: "Get an E2E flow",
      description: "Read one flow by id or key, including its ordered steps.",
      inputSchema: { flow: flowRefInput },
    },
    async ({ flow }) => {
      try {
        return ok(await findFlow(flow));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "create_flow",
    {
      title: "Create an E2E flow",
      description: "Create a flow with ordered spec steps. The order is the array order.",
      inputSchema: {
        key: z.string().describe("Slug, e.g. `checkout`"),
        name: z.string(),
        description: z.string().optional(),
        stage: stageInput,
        env: envInput.optional(),
        envByEnvironment: envByEnvironmentInput,
        metadata: metadataInput.optional(),
        steps: z.array(stepInput).min(1).max(50),
      },
    },
    async (args) => {
      try {
        const payload = parse(e2eFlowSchema, {
          key: args.key,
          name: args.name,
          description: args.description,
          stage: args.stage,
          env: args.env,
          envByEnvironment: args.envByEnvironment,
          metadata: args.metadata,
          steps: toSteps(args.steps),
        });
        await assertStepsResolvable(payload.steps);
        const created = await e2eFlowStore.createFlow(
          toE2eFlowInput(payload),
          actor,
        );
        return ok(created);
      } catch (error) {
        return failDuplicate(error, `A flow with the key ${String(args.key)} already exists`);
      }
    },
  );

  server.registerTool(
    "update_flow",
    {
      title: "Update an E2E flow",
      description:
        "Patch a flow. `steps` is all-or-nothing: sending it replaces the whole ordered list.",
      inputSchema: {
        flow: flowRefInput,
        key: z.string().optional(),
        name: z.string().optional(),
        description: z.string().optional(),
        stage: stageInput,
        env: envInput.optional(),
        envByEnvironment: envByEnvironmentInput,
        metadata: metadataInput.optional(),
        steps: z.array(stepInput).min(1).max(50).optional(),
      },
    },
    async (args) => {
      try {
        const existing = await findFlow(args.flow);
        const patch = parse(e2eFlowUpdateSchema, {
          ...omit(args, ["flow", "steps"]),
          steps: args.steps ? toSteps(args.steps) : undefined,
        });
        const steps =
          patch.steps ??
          existing.steps.map((step) => ({
            kind: step.kind,
            specId: step.specId,
            nameOverride: step.nameOverride,
            delaySeconds: step.delaySeconds,
            metadata: step.metadata,
          }));
        const merged = parse(e2eFlowSchema, {
          key: patch.key ?? existing.key,
          name: patch.name ?? existing.name,
          description:
            patch.description === undefined ? existing.description : patch.description,
          stage: patch.stage ?? existing.stage,
          env: patch.env ?? existing.env,
          envByEnvironment:
            patch.envByEnvironment ?? existing.envByEnvironment,
          metadata: patch.metadata ?? existing.metadata,
          steps,
        });
        await assertStepsResolvable(merged.steps);
        const updated = await e2eFlowStore.replaceFlow(
          existing.id,
          toE2eFlowInput(merged),
          actor,
        );
        return ok(updated);
      } catch (error) {
        return failDuplicate(error, "A flow with this key already exists");
      }
    },
  );

  server.registerTool(
    "run_spec",
    {
      title: "Run a spec",
      description:
        "Run one spec now and return the finished run. Synchronous; may take minutes. " +
        "`unavailable` means no runner was configured.",
      inputSchema: {
        spec: specRefInput,
        env: envInput.optional().describe("Run override, above the spec and suite env"),
        environment: environmentInput,
        browser: z.string().optional(),
        baseUrl: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const payload = parse(runSchema, {
          specId: args.spec,
          env: args.env,
          environment: args.environment,
          browser: args.browser,
          baseUrl: args.baseUrl,
        });
        const run = await suiteRuns.run({
          specId: payload.specId,
          env: payload.env,
          environment: payload.environment,
          browser: payload.browser,
          baseUrl: payload.baseUrl,
          triggeredBy: actor,
        });
        if (!run) {
          throw new Error(`No spec with id ${payload.specId}`);
        }
        return ok(run);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "run_flow",
    {
      title: "Run an E2E flow",
      description:
        "Run a flow's steps in order and return the finished run. Stops at the first " +
        "non-passing step; `unavailable` means no runner was configured.",
      inputSchema: {
        flow: flowRefInput,
        env: envInput.optional().describe("Run override, above the flow env"),
        environment: environmentInput,
      },
    },
    async (args) => {
      try {
        const flow = await findFlow(args.flow);
        const payload = parse(e2eFlowRunSchema, {
          flowId: flow.id,
          env: args.env,
          environment: args.environment,
        });
        const run = await e2eFlowRuns.run({
          flowId: payload.flowId,
          env: payload.env,
          environment: payload.environment,
          triggeredBy: actor,
        });
        if (!run) {
          throw new Error(`No E2E flow with id ${payload.flowId}`);
        }
        return ok(run);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "get_run",
    {
      title: "Get a spec run",
      description:
        "Read one run with every per-test result, captured HTTP call, console " +
        "message, screenshot and trace metadata.",
      inputSchema: { run: z.string().min(1) },
    },
    async ({ run }) => {
      try {
        const found = await suiteStore.getRun(run);
        if (!found) {
          throw new Error(`No run with id ${run}`);
        }
        return ok(found);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "get_run_evidence",
    {
      title: "Get run evidence",
      description:
        "Read a run's content-addressed evidence manifest: the digest, whether it " +
        "is signed, and the redacted tests, HTTP calls, console output, screenshot " +
        "hashes and retained traces.",
      inputSchema: { run: z.string().min(1) },
    },
    async ({ run }) => {
      try {
        const found = await suiteStore.getRun(run);
        if (!found) {
          throw new Error(`No run with id ${run}`);
        }
        const manifest = buildEvidenceManifest(found);
        const digest = found.evidenceDigest ?? evidenceDigest(manifest);
        const verified = Boolean(
          evidence &&
            found.evidenceSignature &&
            evidence.verifyDigest(
              digest,
              found.evidenceSignature,
              found.evidenceKeyId ?? null,
            ),
        );
        return ok({
          runId: found.id,
          digest,
          signed: Boolean(found.evidenceSignature),
          verified,
          keyId: found.evidenceKeyId ?? null,
          frozenAt: found.evidenceFrozenAt ?? null,
          manifest,
        });
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "verify_change",
    {
      title: "Verify a change",
      description:
        "One-call verification for a commit or diff. Resolves the specs and " +
        "flows the diff touches, drives each spec's test cycle red to green, " +
        "runs touched flows, and returns one envelope with a verdict per spec, " +
        "evidence digests, failing HTTP calls, definition of done and next action.",
      inputSchema: {
        commit: changeCommitInput,
        diff: changeDiffInput,
        files: z
          .array(z.string())
          .optional()
          .describe("Changed file paths when no diff text is available"),
        specs: z
          .array(z.string())
          .optional()
          .describe("Optional explicit spec ids or paths to include"),
        flows: z
          .array(z.string())
          .optional()
          .describe("Optional explicit flow ids or keys to include"),
        environment: environmentInput,
        env: envInput.optional().describe("Run override, above the spec and suite env"),
        baseUrl: z.string().optional(),
      },
    },
    async (args) => {
      try {
        if (!testCycles) {
          throw new Error("Test cycles are not configured");
        }
        return ok(
          await verifyChange(
            {
              suiteStore,
              e2eFlowStore,
              testCycles,
              e2eFlowRuns,
              evidence,
              actor,
            },
            args,
          ),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "create_contract",
    {
      title: "Create a contract",
      description:
        "Upload a contract artifact as a draft. UI specs upload a base64 mockup zip; " +
        "API specs upload a request/response JSON Schema document. UI mockups are " +
        "shared per bundle digest: uploading the same zip for several specs reuses one " +
        "contract and links every spec to it, so one human approval covers all of " +
        "them. When this revision supersedes a rejected contract, the response links " +
        "it via supersedesId and carries the reviewer note in previousRejection. A " +
        "human must approve it in the portal; approval is not available over MCP.",
      inputSchema: {
        kind: z.enum(["ui-mockup", "api-schema", "graphql-schema"]),
        subject: z.string().optional().describe("Subject, e.g. op:POST /checkout; UI mockups canonicalise to mockup:<digest>"),
        specId: z.string().optional().describe("Spec id for a ui-mockup contract"),
        route: z.string().optional().describe("Route path for a ui-mockup contract"),
        provenance: z.enum(["authored", "derived", "imported"]).optional(),
        sourceRunId: z.string().optional().describe("Source run id for a derived schema"),
        artifactBase64: z.string().optional().describe("Base64 zip for ui-mockup"),
        artifact: z.unknown().optional().describe("JSON Schema pair, OpenAPI document or GraphQL SDL"),
      },
    },
    async (args) => {
      try {
        if (!contracts) {
          throw new Error("Contracts are not configured");
        }
        const created = await contracts.create(
          {
            kind: args.kind,
            ...(args.subject !== undefined ? { subject: args.subject } : {}),
            ...(args.specId !== undefined ? { specId: args.specId } : {}),
            ...(args.route !== undefined ? { route: args.route } : {}),
            provenance: args.provenance ?? "authored",
            ...(args.sourceRunId !== undefined ? { sourceRunId: args.sourceRunId } : {}),
            ...(args.artifactBase64 !== undefined ? { artifactBase64: args.artifactBase64 } : {}),
            ...(args.artifact !== undefined ? { artifact: args.artifact } : {}),
          },
          actor,
        );
        return ok(created.length === 1 ? created[0] : created);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "request_contract_review",
    {
      title: "Request contract review",
      description: "Move a draft contract into review, then stop and wait for a human.",
      inputSchema: { contract: z.string().min(1).describe("Contract id") },
    },
    async ({ contract }) => {
      try {
        if (!contracts) {
          throw new Error("Contracts are not configured");
        }
        return ok(await contracts.requestReview(contract, actor));
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "get_contract",
    {
      title: "Get a contract",
      description:
        "Read a contract, its status, latestSignoff (the reviewer decision and " +
        "comment, including a rejection note) and previousRejection (the rejection " +
        "that prompted this revision). Check status: approved and approved_digest " +
        "before implementing; approval cannot be granted over MCP.",
      inputSchema: {
        contract: z.string().min(1).describe("Contract id"),
      },
    },
    async ({ contract }) => {
      try {
        if (!contracts) {
          throw new Error("Contracts are not configured");
        }
        const found = await contracts.get(contract);
        if (!found) {
          throw new Error(`No contract with id ${contract}`);
        }
        return ok(found);
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "list_contracts",
    {
      title: "List contracts",
      description:
        "List contracts by kind, status or subject, each with its latestSignoff " +
        "and previousRejection.",
      inputSchema: {
        kind: z.enum(["ui-mockup", "api-schema", "graphql-schema"]).optional(),
        status: z.enum(["draft", "in_review", "approved", "rejected", "stale"]).optional(),
        subject: z.string().optional(),
        limit: z.number().int().positive().max(500).optional(),
      },
    },
    async (args) => {
      try {
        if (!contracts) {
          throw new Error("Contracts are not configured");
        }
        return ok(
          await contracts.list({
            kind: args.kind ?? null,
            status: args.status ?? null,
            subject: args.subject ?? null,
            limit: args.limit ?? null,
          }),
        );
      } catch (error) {
        return fail(error);
      }
    },
  );

  server.registerTool(
    "get_contract_diff",
    {
      title: "Get contract diff",
      description:
        "Compare a contract with the contract it supersedes (including a rejected " +
        "revision) or the previously approved contract, and classify changes as " +
        "breaking or non-breaking.",
      inputSchema: {
        contract: z.string().min(1).describe("Contract id"),
        against: z.string().optional().describe("Optional previous contract id"),
      },
    },
    async ({ contract, against }) => {
      try {
        if (!contracts) {
          throw new Error("Contracts are not configured");
        }
        return ok(await contracts.diff(contract, against ?? null));
      } catch (error) {
        return fail(error);
      }
    },
  );

  return server;
}
