import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { requestId as honoRequestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";

import {
  isLocalAuth,
  liveViewUrl,
  loadEnv,
  parseOrigins,
  toAssetConfig,
  toAuthConfig,
  toMockupConfig,
  toScreenshotConfig,
  toEvidenceConfig,
  toRecordConfig,
  toSecretsConfig,
  toRunnerConfig,
  toDatabaseConfig,
  type Env,
} from "./config";
import { createDatabase, migrate, pingDatabase, type Database } from "./db/client";
import { createTokenVerifier } from "./oidc";
import { createLocalVerifier } from "./lib/local-auth";
import { createSuiteStore } from "./lib/suite-store";
import { createEnvironmentStore } from "./lib/environment";
import { readAssetFile } from "./lib/asset-store";
import { createApiTokenStore } from "./lib/api-token-store";
import { createCredentialVerifier } from "./lib/credential";
import { createRunService } from "./lib/run-service";
import { createHttpRunner, createProcessRunner, type Runner } from "./lib/runner";
import { createRecordingRunner } from "./lib/recording";
import { createEvidenceService } from "./lib/evidence";
import { createSignoffService } from "./lib/signoff-service";
import { createE2eFlowStore } from "./lib/e2e-flow-store";
import { createE2eFlowRunService } from "./lib/e2e-flow-run-service";
import { createTestCycleStore } from "./lib/test-cycle-store";
import { createTestCycleService } from "./lib/test-cycle-service";
import { createSecretService } from "./lib/secret-env";
import { createContractService } from "./lib/contract-service";
import { contractPolicyCheck, evaluateContractGate } from "./lib/contract-gate";
import type { ContractConfig } from "./lib/contract-store";
import { createMockupApp } from "./lib/mockup-app";
import type { PolicyCheck } from "./lib/signoff-model";
import type { Run } from "./lib/suite-model";
import { resolvePortalGroups } from "./lib/groups";
import { requestId, requestLogger } from "./middleware/observability";
import { problem, statusText } from "./lib/problem";
import { healthRoutes, readyRoutes } from "./routes/health";
import { meRoutes } from "./routes/me";
import { adminRoutes } from "./routes/admin";
import { suiteRoutes } from "./routes/suites";
import { environmentRoutes } from "./routes/environments";
import { e2eFlowRoutes } from "./routes/e2e-flows";
import { apiTokenRoutes } from "./routes/api-tokens";
import { assetRoutes } from "./routes/assets";
import { recordingRoutes } from "./routes/recordings";
import { evidenceRoutes } from "./routes/evidence";
import { signoffRoutes } from "./routes/signoffs";
import { testCycleRoutes } from "./routes/test-cycles";
import { contractRoutes } from "./routes/contracts";
import { mcpRoutes } from "./routes/mcp";
import type { AppBindings } from "./types";

export type AppContext = {
  app: Hono<AppBindings>;
  env: Env;
  db: Database;
  contracts: ReturnType<typeof createContractService>;
  mockupApp: ReturnType<typeof createMockupApp>;
};

export type CreateAppOptions = {
  env?: Env;
};

export function createApp(options: CreateAppOptions = {}): AppContext {
  const env = options.env ?? loadEnv();
  const local = isLocalAuth(env);
  const verifyToken = local
    ? createLocalVerifier({
        token: env.LOCAL_AUTH_TOKEN ?? "",
        username: env.LOCAL_USERNAME,
      })
    : createTokenVerifier(toAuthConfig(env));

  const db = createDatabase(toDatabaseConfig(env));
  const apiTokens = createApiTokenStore(db);
  const verifyCredential = createCredentialVerifier(verifyToken, apiTokens);

  const secrets = createSecretService(toSecretsConfig(env));
  const screenshotConfig = toScreenshotConfig(env);
  const suiteStore = createSuiteStore(db, {
    dir: screenshotConfig.dir,
    secrets,
  });
  const testCycleStore = createTestCycleStore(db, {
    requireRefactor: env.TEST_CYCLE_REQUIRE_REFACTOR,
  });
  const environmentStore = createEnvironmentStore(db);
  const runnerConfig = toRunnerConfig(env);
  const runner: Runner | null =
    runnerConfig === null
      ? null
      : runnerConfig.kind === "http"
        ? createHttpRunner({ url: runnerConfig.url, token: runnerConfig.token })
        : createProcessRunner({
            binary: runnerConfig.binary,
            workDir: runnerConfig.workDir,
          });
  const assetConfig = toAssetConfig(env);
  const evidenceConfig = toEvidenceConfig(env);
  const evidence = createEvidenceService(evidenceConfig);
  const mockupConfig = toMockupConfig(env);
  const contractConfig: ContractConfig = {
    mockups: mockupConfig,
    portalPublicUrl: env.PUBLIC_FRONTEND_URL,
  };
  const contracts = createContractService({
    db,
    config: contractConfig,
    suiteStore,
    evidence,
  });
  const contractGateFor = async (specId: string, run: Run) => {
    const spec = await suiteStore.getSpec(specId);
    if (!spec) {
      return null;
    }
    return evaluateContractGate(
      { contracts, mockupPublicUrl: mockupConfig.publicUrl },
      spec,
      run,
    );
  };

  const testCycleEnforce = env.TEST_CYCLE_ENFORCE;
  const cycleGate = async (run: Run): Promise<PolicyCheck | null> => {
    if (testCycleEnforce === "off" || run.status !== "passed") {
      return null;
    }
    const cycle = run.cycleId ? await testCycleStore.get(run.cycleId) : null;
    const complete = Boolean(
      cycle && cycle.status === "complete" && cycle.signoffRunId === run.id,
    );
    let detail = "This run is not part of a test cycle.";
    if (cycle) {
      detail = complete
        ? `Test cycle ${cycle.id} is complete on spec version ${cycle.specVersion}.`
        : `Test cycle ${cycle.id} is ${cycle.status}; a sign-off needs a complete cycle whose final passing run is this run.`;
    }
    return {
      id: "test_cycle",
      label: "Final passing run is backed by a complete test cycle",
      ok: testCycleEnforce === "enforce" ? complete : true,
      detail:
        testCycleEnforce === "enforce" ? detail : `${detail} (advisory)`,
    };
  };
  const signoffs = createSignoffService(db, evidence, {
    cycleGate,
    contractGate: async (run) => {
      if (!run.specId) return null;
      const result = await contractGateFor(run.specId, run);
      if (!result) return null;
      if (env.CONTRACTS_ENFORCE === "warn" && result.verdict !== "met") {
        return {
          id: "contract",
          label: "Contract gate passed",
          ok: true,
          detail: `${result.reasons.join(" ") || `Verdict: ${result.verdict}.`} (advisory)`,
        };
      }
      return contractPolicyCheck(result);
    },
    requireCycle: testCycleEnforce === "enforce",
    requireContract: env.CONTRACTS_ENFORCE === "enforce",
  });
  const recordConfig = toRecordConfig(env);
  const recordingRunner =
    runnerConfig?.kind === "http"
      ? createRecordingRunner({ url: runnerConfig.url, token: runnerConfig.token })
      : null;

  const suiteRuns = createRunService({
    store: suiteStore,
    runner: runner,
    timeoutMs: runnerConfig?.timeoutMs ?? env.RUN_TIMEOUT_SECONDS * 1000,
    maxConcurrentRuns: env.RUNNER_CONCURRENCY,
    liveViewUrl:
      runnerConfig?.kind === "http" ? liveViewUrl(env) : null,
    evidence,
    evidenceDir: evidenceConfig.dir,
    redactEvidence: env.EVIDENCE_REDACTION,
    loadAssets: async (ids) => {
      const out = [];
      for (const id of ids) {
        const file = await readAssetFile(db, assetConfig, id);
        if (file) {
          out.push({
            id,
            fileName: file.asset.fileName,
            dataBase64: file.data.toString("base64"),
          });
        }
      }
      return out;
    },
  });

  const e2eFlowStore = createE2eFlowStore(db, { secrets });
  const e2eFlowRuns = createE2eFlowRunService({
    store: e2eFlowStore,
    suiteRuns,
  });
  const testCycles = createTestCycleService({
    store: testCycleStore,
    suiteStore,
    suiteRuns,
    requireRefactor: env.TEST_CYCLE_REQUIRE_REFACTOR,
    contractGate: contractGateFor,
  });

  const portalGroups = local ? [] : resolvePortalGroups(env.PORTAL_GROUPS);

  const app = new Hono<AppBindings>();

  app.use("*", honoRequestId());
  app.use("*", requestId());
  app.use("*", requestLogger());
  app.use("*", secureHeaders());

  app.use(
    "/api/*",
    cors({
      origin: parseOrigins(env.CORS_ORIGINS),
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Authorization", "Content-Type", "X-Request-Id"],
      exposeHeaders: ["X-Request-Id"],
      credentials: true,
      maxAge: 600,
    }),
  );

  app.use(
    "/mcp",
    cors({
      origin: parseOrigins(env.CORS_ORIGINS),
      allowMethods: ["POST", "OPTIONS"],
      allowHeaders: [
        "Authorization",
        "Content-Type",
        "Accept",
        "MCP-Protocol-Version",
        "X-Request-Id",
      ],
      exposeHeaders: ["X-Request-Id"],
      maxAge: 600,
    }),
  );

  app.route("/", healthRoutes);
  app.route("/", readyRoutes(() => pingDatabase(db)));

  const api = new Hono<AppBindings>();
  api.route("/", meRoutes(verifyCredential, portalGroups));
  api.route("/admin", adminRoutes(verifyCredential, portalGroups));
  api.route("/", apiTokenRoutes(verifyCredential, apiTokens, portalGroups));

  api.route("/", suiteRoutes(verifyCredential, suiteStore, suiteRuns, portalGroups, contracts));

  api.route(
    "/",
    testCycleRoutes(verifyCredential, testCycles, portalGroups),
  );

  api.route(
    "/environments",
    environmentRoutes(verifyCredential, environmentStore, portalGroups),
  );

  api.route(
    "/",
    evidenceRoutes(verifyCredential, suiteStore, evidence, portalGroups),
  );

  api.route("/", signoffRoutes(verifyCredential, signoffs, portalGroups));

  api.route("/", contractRoutes(verifyCredential, contracts, portalGroups));

  api.route(
    "/",
    assetRoutes(verifyCredential, db, assetConfig, portalGroups),
  );

  api.route(
    "/",
    recordingRoutes(verifyCredential, portalGroups, suiteStore, recordingRunner, {
      enabled:
        recordConfig.enabled &&
        recordingRunner !== null &&
        (local || recordConfig.viewerUrl !== null),
      viewerUrl: recordConfig.viewerUrl,
      readAsset: async (assetId) => {
        const file = await readAssetFile(db, assetConfig, assetId);
        return file
          ? {
              fileName: file.asset.fileName,
              dataBase64: file.data.toString("base64"),
            }
          : null;
      },
    }),
  );

  api.route(
    "/e2e-flows",
    e2eFlowRoutes(
      verifyCredential,
      e2eFlowStore,
      e2eFlowRuns,
      suiteStore,
      portalGroups,
    ),
  );

  app.route("/api", api);

  app.route(
    "/",
    mcpRoutes(
      verifyCredential,
      {
        suiteStore,
        e2eFlowStore,
        suiteRuns,
        e2eFlowRuns,
        testCycles,
        signoffs,
        evidence,
        contracts,
      },
      portalGroups,
    ),
  );

  app.notFound((c) =>
    c.json(problem(404, "Not Found", `${c.req.method} ${c.req.path} does not exist`), 404),
  );

  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      const { status } = error;
      const title = statusText(status);

      const extensions =
        error.cause &&
        typeof error.cause === "object" &&
        "reason" in error.cause
          ? { reason: (error.cause).reason }
          : {};

      if (status === 401) {
        c.header("WWW-Authenticate", 'Bearer realm="nyawit"');
      }

      return c.json(
        problem(status, title, error.message || title, extensions),
        status,
      );
    }

    console.error(
      JSON.stringify({
        level: "error",
        message: "Unhandled error",
        requestId: c.get("requestId") ?? null,
        error: error instanceof Error ? error.stack : String(error),
        timestamp: new Date().toISOString(),
      }),
    );

    return c.json(problem(500, "Internal Server Error"), 500);
  });

  return {
    app,
    env,
    db,
    contracts,
    mockupApp: createMockupApp(mockupConfig),
  };
}

export async function prepareDatabase(env: Env, db: Database) {
  if (!env.DATABASE_MIGRATE_ON_BOOT) {
    return { applied: [] as string[], skipped: [] as string[] };
  }
  return migrate(db);
}
