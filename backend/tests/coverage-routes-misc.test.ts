import { describe, expect, it, mock } from "bun:test";
import { HTTPException } from "hono/http-exception";

import { SignoffError } from "../src/lib/signoff-service";
import { TestCycleError } from "../src/lib/test-cycle-service";
import { apiTokenRoutes } from "../src/routes/api-tokens";
import { environmentRoutes } from "../src/routes/environments";
import {
  buildEvidenceManifest,
  evidenceDigest,
  type EvidenceManifest,
  type EvidenceService,
} from "../src/lib/evidence";
import { evidenceRoutes } from "../src/routes/evidence";
import { meRoutes } from "../src/routes/me";
import { recordingRoutes } from "../src/routes/recordings";
import { signoffRoutes } from "../src/routes/signoffs";
import { testCycleRoutes } from "../src/routes/test-cycles";
import type { Run } from "../src/lib/suite-model";
import type { AuthenticatedUser } from "../src/types";
import {
  authHeaders,
  coverageUser,
  jsonHeaders,
  minimalUser,
  mountRoutes,
  tokenFor,
} from "./coverage-route-helpers";

function runFixture(overrides: Partial<Run> = {}): Run {
  return {
    id: "run_1",
    specId: "spec_1",
    specName: "Spec One",
    specPath: "e2e/SpecOne.spec.ts",
    suiteId: "suite_1",
    suiteKey: "demo",
    status: "passed",
    stage: "green",
    expectation: "met",
    browser: "chromium",
    totalTests: 1,
    passedTests: 1,
    failedTests: 0,
    pendingTests: 0,
    durationMs: 10,
    failedTestName: null,
    triggeredBy: "user-1",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:01.000Z",
    createdAt: "2026-01-01T00:00:01.000Z",
    specVersion: 1,
    playwrightVersion: "1.50.1",
    evidenceDigest: null,
    evidenceSignature: null,
    evidenceKeyId: null,
    evidenceFrozenAt: null,
    baseUrl: "https://example.test",
    env: { tenant: "t1" },
    exitCode: 0,
    error: null,
    output: null,
    metadata: {},
    screenshots: [],
    tests: [],
    ...overrides,
  };
}

describe("me routes coverage", () => {
  it("returns the authenticated profile with nullable fields", async () => {
    const full = mountRoutes(meRoutes(tokenFor(coverageUser), ["admins"]));
    const response = await full.request("/me", { headers: authHeaders });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      subject: "user-1",
      username: "alice",
      email: "alice@example.com",
      name: "Alice",
      groups: ["admins"],
    });

    const minimal = mountRoutes(meRoutes(tokenFor(minimalUser), ["admins"]));
    const minimalResponse = await minimal.request("/me", { headers: authHeaders });
    expect(minimalResponse.status).toBe(200);
    expect(await minimalResponse.json()).toEqual({
      subject: "user-min",
      username: null,
      email: null,
      name: null,
      groups: ["admins"],
    });
  });

  it("serves claims outside production and hides them in production", async () => {
    const app = mountRoutes(meRoutes(tokenFor(coverageUser), ["admins"]));
    const normal = await app.request("/me/claims", { headers: authHeaders });
    expect(normal.status).toBe(200);
    expect(await normal.json()).toEqual(coverageUser.claims);

    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const hidden = await app.request("/me/claims", { headers: authHeaders });
      expect(hidden.status).toBe(404);
      expect((await hidden.json()) as { status: number }).toMatchObject({ status: 404 });
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });
});

describe("api token route coverage", () => {
  const token = {
    id: "tok_1",
    name: "ci",
    prefix: "nyawit_mcp_abcdefg",
    ownerSubject: "user-1",
    ownerUsername: "alice",
    createdBy: "user-1",
    createdAt: null,
    lastUsedAt: null,
    revokedAt: null,
  };

  function makeStore() {
    return {
      listTokens: mock(async () => [token]),
      createToken: mock(async (input: { name: string; ownerUsername: string | null }) => ({
        token: { ...token, name: input.name, ownerUsername: input.ownerUsername },
        secret: "nyawit_mcp_secret",
      })),
      revokeToken: mock(async (id: string) => id === "tok_1"),
    };
  }

  it("returns tokens and rejects API-token management from API tokens", async () => {
    const store = makeStore();
    const app = mountRoutes(
      apiTokenRoutes(tokenFor(coverageUser), store, ["admins"]),
    );
    const listed = await app.request("/tokens", { headers: authHeaders });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({ tokens: [token] });

    const apiUser: AuthenticatedUser = {
      ...coverageUser,
      subject: "bot-1",
      authMethod: "api_token",
    };
    const deniedApp = mountRoutes(
      apiTokenRoutes(tokenFor(apiUser), store, ["admins"]),
    );
    const denied = await deniedApp.request("/tokens", { headers: authHeaders });
    expect(denied.status).toBe(403);
  });

  it("validates create input, defaults missing usernames and revokes tokens", async () => {
    const store = makeStore();
    const app = mountRoutes(
      apiTokenRoutes(tokenFor(coverageUser), store, ["admins"]),
    );

    const invalid = await app.request("/tokens", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "" }),
    });
    expect(invalid.status).toBe(422);

    const created = await app.request("/tokens", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "deploy" }),
    });
    expect(created.status).toBe(201);
    expect(store.createToken).toHaveBeenCalledWith({
      name: "deploy",
      ownerSubject: "user-1",
      ownerUsername: "alice",
      createdBy: "user-1",
    });

    const noUsernameStore = makeStore();
    const noUsernameApp = mountRoutes(
      apiTokenRoutes(tokenFor(minimalUser), noUsernameStore, ["admins"]),
    );
    const minimalCreate = await noUsernameApp.request("/tokens", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "bot" }),
    });
    expect(minimalCreate.status).toBe(201);
    expect(noUsernameStore.createToken).toHaveBeenCalledWith(
      expect.objectContaining({ ownerUsername: null }),
    );

    const revoked = await app.request("/tokens/tok_1", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(revoked.status).toBe(200);
    expect(await revoked.json()).toEqual({ ok: true });

    const missing = await app.request("/tokens/missing", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(missing.status).toBe(404);
  });
});

describe("environment route coverage", () => {
  const dev = {
    id: "env_1",
    key: "dev",
    name: "Dev",
    description: null,
    isDefault: true,
    createdAt: null,
    updatedAt: null,
  };
  const staging = {
    id: "env_2",
    key: "staging",
    name: "Staging",
    description: "Staging env",
    isDefault: false,
    createdAt: null,
    updatedAt: null,
  };

  function makeStore(overrides: Record<string, unknown> = {}) {
    return {
      list: mock(async () => [dev, staging]),
      get: mock(async (id: string) =>
        id === "env_1" || id === "dev" ? dev : id === "env_2" ? staging : null,
      ),
      default: mock(async () => dev),
      create: mock(async (input: Record<string, unknown>) => ({
        ...dev,
        ...input,
        id: "env_new",
      })),
      update: mock(async (id: string, input: Record<string, unknown>) => ({
        ...dev,
        ...input,
        id,
      })),
      delete: mock(async (id: string) => id === "env_2"),
      ...overrides,
    };
  }

  it("lists environments and derives the default key fallbacks", async () => {
    const defaultApp = mountRoutes(
      environmentRoutes(tokenFor(coverageUser), makeStore(), ["admins"]),
    );
    const response = await defaultApp.request("/", { headers: authHeaders });
    expect(response.status).toBe(200);
    expect((await response.json()) as { defaultEnvironment: string }).toMatchObject({
      environments: [dev, staging],
      defaultEnvironment: "dev",
    });

    const firstFallbackStore = makeStore({
      list: mock(async () => [staging]),
    });
    const firstFallbackApp = mountRoutes(
      environmentRoutes(tokenFor(coverageUser), firstFallbackStore, ["admins"]),
    );
    const firstFallback = await firstFallbackApp.request("/", { headers: authHeaders });
    expect((await firstFallback.json()) as { defaultEnvironment: string }).toMatchObject({
      defaultEnvironment: "staging",
    });

    const emptyStore = makeStore({ list: mock(async () => []) });
    const emptyApp = mountRoutes(
      environmentRoutes(tokenFor(coverageUser), emptyStore, ["admins"]),
    );
    const empty = await emptyApp.request("/", { headers: authHeaders });
    expect((await empty.json()) as { defaultEnvironment: string | null }).toMatchObject({
      defaultEnvironment: null,
    });
  });

  it("creates environments, maps duplicates and validates input", async () => {
    const store = makeStore();
    const app = mountRoutes(
      environmentRoutes(tokenFor(coverageUser), store, ["admins"]),
    );

    const created = await app.request("/", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ key: "Pre Prod!", name: "Pre Prod", isDefault: true }),
    });
    expect(created.status).toBe(201);
    expect(store.create).toHaveBeenCalledWith({
      key: "pre-prod",
      name: "Pre Prod",
      description: null,
      isDefault: true,
    });

    const invalid = await app.request("/", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ key: "--", name: "" }),
    });
    expect(invalid.status).toBe(422);

    const duplicateStore = makeStore({
      create: mock(async () => {
        throw Object.assign(new Error("duplicate"), { code: "23505" });
      }),
    });
    const duplicateApp = mountRoutes(
      environmentRoutes(tokenFor(coverageUser), duplicateStore, ["admins"]),
    );
    const duplicate = await duplicateApp.request("/", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ key: "dev", name: "Dev copy" }),
    });
    expect(duplicate.status).toBe(409);
  });

  it("patches and deletes environments with missing, default and failure paths", async () => {
    const store = makeStore();
    const app = mountRoutes(
      environmentRoutes(tokenFor(coverageUser), store, ["admins"]),
    );

    const patched = await app.request("/env_1", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Development" }),
    });
    expect(patched.status).toBe(200);
    expect(store.update).toHaveBeenCalledWith("env_1", {
      key: "dev",
      name: "Development",
      description: null,
      isDefault: false,
    });

    const patchedDescription = await app.request("/env_2", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ description: "Updated", isDefault: false }),
    });
    expect(patchedDescription.status).toBe(200);

    const missingPatch = await app.request("/missing", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Nope" }),
    });
    expect(missingPatch.status).toBe(404);

    const invalidPatch = await app.request("/env_1", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ key: "--" }),
    });
    expect(invalidPatch.status).toBe(422);

    const duplicateStore = makeStore({
      update: mock(async () => {
        throw Object.assign(new Error("duplicate"), { code: "23505" });
      }),
    });
    const duplicateApp = mountRoutes(
      environmentRoutes(tokenFor(coverageUser), duplicateStore, ["admins"]),
    );
    const duplicate = await duplicateApp.request("/env_2", {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ key: "dev" }),
    });
    expect(duplicate.status).toBe(409);

    const deleteDefault = await app.request("/env_1", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleteDefault.status).toBe(409);

    const deleteMissing = await app.request("/missing", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleteMissing.status).toBe(404);

    const deleted = await app.request("/env_2", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });

    const failedDeleteStore = makeStore({ delete: mock(async () => false) });
    const failedDeleteApp = mountRoutes(
      environmentRoutes(tokenFor(coverageUser), failedDeleteStore, ["admins"]),
    );
    const failedDelete = await failedDeleteApp.request("/env_2", {
      method: "DELETE",
      headers: authHeaders,
    });
    expect(failedDelete.status).toBe(404);
  });
});

describe("evidence route coverage", () => {
  function makeEvidence(overrides: Partial<EvidenceService> = {}) {
    return {
      enabled: true,
      keyId: "key-1",
      algorithm: "ed25519" as const,
      signDigest: mock(() => ({
        signature: "sig",
        keyId: "key-1",
        algorithm: "ed25519" as const,
      })),
      verifyDigest: mock(() => true),
      publicKeyPem: mock(() => "-----BEGIN PUBLIC KEY-----"),
      ...overrides,
    } satisfies EvidenceService;
  }

  function makeStore(run: Run | null, shots: unknown[] = [], traces: unknown[] = []) {
    return {
      getRun: mock(async (id: string) => (run && id === run.id ? run : null)),
      getRunScreenshotsData: mock(async () => shots),
      getRunTracesData: mock(async () => traces),
    };
  }

  it("serves public keys with and without signing material", async () => {
    const withKey = mountRoutes(
      evidenceRoutes(
        tokenFor(coverageUser),
        makeStore(null) as never,
        makeEvidence(),
        ["admins"],
      ),
    );
    const response = await withKey.request("/evidence/public-key", {
      headers: authHeaders,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      enabled: true,
      algorithm: "ed25519",
      keys: [
        {
          keyId: "key-1",
          algorithm: "ed25519",
          publicKey: "-----BEGIN PUBLIC KEY-----",
        },
      ],
    });

    const withoutKey = mountRoutes(
      evidenceRoutes(
        tokenFor(coverageUser),
        makeStore(null) as never,
        makeEvidence({ enabled: false, publicKeyPem: mock(() => null) }),
        ["admins"],
      ),
    );
    const disabled = await withoutKey.request("/evidence/public-key", {
      headers: authHeaders,
    });
    expect(await disabled.json()).toMatchObject({ enabled: false, keys: [] });
  });

  it("verifies digests and manifests and rejects missing digest material", async () => {
    const evidence = makeEvidence();
    const app = mountRoutes(
      evidenceRoutes(
        tokenFor(coverageUser),
        makeStore(null) as never,
        evidence,
        ["admins"],
      ),
    );

    const invalid = await app.request("/evidence/verify", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    expect(invalid.status).toBe(422);

    const digestResult = await app.request("/evidence/verify", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ digest: "abc", signature: "sig", keyId: "key-1" }),
    });
    expect(digestResult.status).toBe(200);
    expect(await digestResult.json()).toEqual({ valid: true, digest: "abc" });
    expect(evidence.verifyDigest).toHaveBeenCalledWith("abc", "sig", "key-1");

    const manifest = buildEvidenceManifest(runFixture());
    const manifestResult = await app.request("/evidence/verify", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ manifest, signature: "sig" }),
    });
    expect(manifestResult.status).toBe(200);
    expect(await manifestResult.json()).toEqual({
      valid: true,
      digest: evidenceDigest(manifest),
    });
    expect(evidence.verifyDigest).toHaveBeenCalledWith(
      evidenceDigest(manifest),
      "sig",
      null,
    );

    const missing = await app.request("/evidence/verify", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ signature: "sig" }),
    });
    expect(missing.status).toBe(422);
  });

  it("returns evidence manifests, verifies run signatures and handles missing runs", async () => {
    const signedRun = runFixture({
      id: "run_signed",
      evidenceDigest: "digest-1",
      evidenceSignature: "sig-1",
      evidenceKeyId: "key-1",
      evidenceFrozenAt: "2026-01-01T00:00:02.000Z",
    });
    const evidence = makeEvidence();
    const app = mountRoutes(
      evidenceRoutes(
        tokenFor(coverageUser),
        makeStore(signedRun) as never,
        evidence,
        ["admins"],
      ),
    );

    const response = await app.request("/runs/run_signed/evidence", {
      headers: authHeaders,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      runId: "run_signed",
      digest: "digest-1",
      evidenceDigest: "digest-1",
      signed: true,
      verified: true,
      keyId: "key-1",
      frozenAt: "2026-01-01T00:00:02.000Z",
      redacted: true,
    });
    expect(evidence.verifyDigest).toHaveBeenCalledWith("digest-1", "sig-1", "key-1");

    const unsignedRun = runFixture({ id: "run_unsigned" });
    const unsignedEvidence = makeEvidence();
    const unsignedApp = mountRoutes(
      evidenceRoutes(
        tokenFor(coverageUser),
        makeStore(unsignedRun) as never,
        unsignedEvidence,
        ["admins"],
      ),
    );
    const unsigned = await unsignedApp.request("/runs/run_unsigned/evidence", {
      headers: authHeaders,
    });
    expect(unsigned.status).toBe(200);
    const unsignedBody = (await unsigned.json()) as {
      signed: boolean;
      verified: boolean;
      digest: string;
      manifest: EvidenceManifest;
    };
    expect(unsignedBody.signed).toBe(false);
    expect(unsignedBody.verified).toBe(false);
    expect(unsignedBody.digest).toBe(evidenceDigest(unsignedBody.manifest));

    const missing = await unsignedApp.request("/runs/missing/evidence", {
      headers: authHeaders,
    });
    expect(missing.status).toBe(404);
  });

  it("builds and streams an evidence bundle and 404s missing runs", async () => {
    const run = runFixture({ id: "run_bundle" });
    const shot = {
      id: "shot_1",
      contentType: "image/png",
      dataBase64: Buffer.from("png-data").toString("base64"),
      sha256: null,
    };
    const trace = {
      id: "trace_1",
      fileName: "trace.zip",
      contentType: "application/zip",
      dataBase64: Buffer.from("zip-data").toString("base64"),
      sha256: null,
    };
    const app = mountRoutes(
      evidenceRoutes(
        tokenFor(coverageUser),
        makeStore(run, [shot], [trace]) as never,
        makeEvidence(),
        ["admins"],
      ),
    );

    const response = await app.request("/runs/run_bundle/evidence/bundle", {
      headers: authHeaders,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toContain(
      'attachment; filename="nyawit-run_bundle.zip"',
    );
    expect(response.headers.get("cache-control")).toBe("private, max-age=300");
    const manifest = buildEvidenceManifest(run);
    expect(response.headers.get("x-evidence-digest")).toBe(evidenceDigest(manifest));
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(response.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);

    const missing = await app.request("/runs/missing/evidence/bundle", {
      headers: authHeaders,
    });
    expect(missing.status).toBe(404);
  });
});

describe("signoff route coverage", () => {
  const signoff = {
    id: "signoff_1",
    targetType: "run" as const,
    targetId: "run_1",
    decision: "approved" as const,
    reviewerSub: "user-1",
    reviewerName: "Alice",
    reviewerEmail: "alice@example.com",
    comment: null,
    evidenceDigest: "digest",
    policyResult: { passed: true, checks: [] },
    signature: "sig",
    keyId: "key-1",
    supersedesId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    suiteId: null,
    suiteKey: null,
    suiteName: null,
    specId: null,
    specName: null,
  };

  function makeService(overrides: Record<string, unknown> = {}) {
    return {
      createForRun: mock(async () => signoff),
      supersede: mock(async () => signoff),
      list: mock(async () => [signoff]),
      get: mock(async (id: string) => (id === "signoff_1" ? signoff : null)),
      latestForRun: mock(async () => null),
      verify: mock(() => true),
      ...overrides,
    };
  }

  it("creates sign-offs, validates input and maps service errors", async () => {
    const service = makeService();
    const app = mountRoutes(
      signoffRoutes(tokenFor(coverageUser), service, ["admins"]),
    );

    const created = await app.request("/runs/run_1/signoff", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ decision: "approved", comment: "Looks good" }),
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ id: "signoff_1", verified: true });
    expect(service.createForRun).toHaveBeenCalledWith("run_1", coverageUser, {
      decision: "approved",
      comment: "Looks good",
    });

    const invalid = await app.request("/runs/run_1/signoff", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ decision: "maybe" }),
    });
    expect(invalid.status).toBe(422);

    const signoffErrorApp = mountRoutes(
      signoffRoutes(
        tokenFor(coverageUser),
        makeService({
          createForRun: mock(async () => {
            throw new SignoffError(409, "Already signed off");
          }),
        }),
        ["admins"],
      ),
    );
    const signoffError = await signoffErrorApp.request("/runs/run_1/signoff", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ decision: "approved" }),
    });
    expect(signoffError.status).toBe(409);
    expect(await signoffError.json()).toMatchObject({ message: "Already signed off" });

    const httpErrorApp = mountRoutes(
      signoffRoutes(
        tokenFor(coverageUser),
        makeService({
          createForRun: mock(async () => {
            throw new HTTPException(422, { message: "HTTP signoff failure" });
          }),
        }),
        ["admins"],
      ),
    );
    const httpError = await httpErrorApp.request("/runs/run_1/signoff", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ decision: "approved" }),
    });
    expect(httpError.status).toBe(422);

    const genericErrorApp = mountRoutes(
      signoffRoutes(
        tokenFor(coverageUser),
        makeService({
          createForRun: mock(async () => {
            throw new Error("unexpected signoff failure");
          }),
        }),
        ["admins"],
      ),
    );
    const genericError = await genericErrorApp.request("/runs/run_1/signoff", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ decision: "approved" }),
    });
    expect(genericError.status).toBe(500);
  });

  it("rejects sign-off writes from API tokens", async () => {
    const service = makeService();
    const apiUser: AuthenticatedUser = {
      ...coverageUser,
      subject: "bot-1",
      authMethod: "api_token",
    };
    const app = mountRoutes(
      signoffRoutes(tokenFor(apiUser), service, ["admins"]),
    );

    const created = await app.request("/runs/run_1/signoff", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ decision: "approved" }),
    });
    expect(created.status).toBe(403);
    expect(await created.json()).toMatchObject({
      message: "Sign-off requires a human session, not an API token",
    });

    const superseded = await app.request("/signoffs/signoff_1/supersede", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ decision: "rejected" }),
    });
    expect(superseded.status).toBe(403);
    expect(service.createForRun).not.toHaveBeenCalled();
    expect(service.supersede).not.toHaveBeenCalled();

    const read = await app.request("/signoffs/signoff_1", {
      headers: authHeaders,
    });
    expect(read.status).toBe(200);
  });

  it("lists, gets and supersedes sign-offs with query parsing", async () => {
    const service = makeService();
    const app = mountRoutes(
      signoffRoutes(tokenFor(coverageUser), service, ["admins"]),
    );

    const plain = await app.request("/signoffs", { headers: authHeaders });
    expect(plain.status).toBe(200);
    expect(await plain.json()).toEqual({ signoffs: [signoff] });
    expect(service.list).toHaveBeenLastCalledWith({
      targetType: null,
      targetId: null,
      decision: null,
      limit: null,
    });

    const target = await app.request(
      "/signoffs?target=run:abc:def&decision=approved&limit=10",
      { headers: authHeaders },
    );
    expect(target.status).toBe(200);
    expect(service.list).toHaveBeenLastCalledWith({
      targetType: "run",
      targetId: "abc:def",
      decision: "approved",
      limit: 10,
    });

    const bareTarget = await app.request("/signoffs?target=run", {
      headers: authHeaders,
    });
    expect(bareTarget.status).toBe(200);
    expect(service.list).toHaveBeenLastCalledWith({
      targetType: "run",
      targetId: null,
      decision: null,
      limit: null,
    });

    const direct = await app.request(
      "/signoffs?targetType=flow_run&targetId=fr_1",
      { headers: authHeaders },
    );
    expect(direct.status).toBe(200);
    expect(service.list).toHaveBeenLastCalledWith({
      targetType: "flow_run",
      targetId: "fr_1",
      decision: null,
      limit: null,
    });

    const found = await app.request("/signoffs/signoff_1", { headers: authHeaders });
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({ id: "signoff_1", verified: true });

    const missing = await app.request("/signoffs/missing", { headers: authHeaders });
    expect(missing.status).toBe(404);

    const superseded = await app.request("/signoffs/signoff_1/supersede", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ decision: "rejected" }),
    });
    expect(superseded.status).toBe(201);
    expect(await superseded.json()).toMatchObject({ id: "signoff_1", verified: true });
    expect(service.supersede).toHaveBeenCalledWith("signoff_1", coverageUser, {
      decision: "rejected",
    });

    const invalidSupersede = await app.request("/signoffs/signoff_1/supersede", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    expect(invalidSupersede.status).toBe(422);

    const errorApp = mountRoutes(
      signoffRoutes(
        tokenFor(coverageUser),
        makeService({
          supersede: mock(async () => {
            throw new SignoffError(404, "Sign-off does not exist");
          }),
        }),
        ["admins"],
      ),
    );
    const notFound = await errorApp.request("/signoffs/missing/supersede", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ decision: "approved" }),
    });
    expect(notFound.status).toBe(404);

    const httpErrorApp = mountRoutes(
      signoffRoutes(
        tokenFor(coverageUser),
        makeService({
          supersede: mock(async () => {
            throw new HTTPException(409, { message: "Conflict" });
          }),
        }),
        ["admins"],
      ),
    );
    const conflict = await httpErrorApp.request("/signoffs/signoff_1/supersede", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ decision: "approved" }),
    });
    expect(conflict.status).toBe(409);
  });
});

describe("test cycle route coverage", () => {
  const cycle = {
    id: "cycle_1",
    specId: "spec_1",
    specName: "Spec One",
    specPath: "e2e/SpecOne.spec.ts",
    suiteKey: "demo",
    specVersion: 1,
    status: "red_expected" as const,
    verdict: "pending" as const,
    redRunId: null,
    greenRunId: null,
    refactorRunId: null,
    redRun: null,
    greenRun: null,
    refactorRun: null,
    signoffRunId: null,
    signedOff: false,
    createdBy: "user-1",
    metadata: {},
    createdAt: null,
    completedAt: null,
    abandonedAt: null,
    definitionOfDone: { passed: false, checks: [] },
  };
  const run = runFixture();

  function makeService(overrides: Record<string, unknown> = {}) {
    return {
      start: mock(async () => ({ cycle, created: true })),
      runStage: mock(async () => ({ cycle, run })),
      get: mock(async (id: string) => (id === "cycle_1" ? cycle : null)),
      currentForSpec: mock(async () => cycle),
      list: mock(async () => [cycle]),
      abandon: mock(async () => ({ ...cycle, status: "abandoned" })),
      statusForSpec: mock(async () => ({
        current: cycle,
        latest: cycle,
        next: "Write the failing test",
      })),
      ...overrides,
    };
  }

  it("lists cycles for specs and globally with query filtering", async () => {
    const service = makeService();
    const app = mountRoutes(
      testCycleRoutes(tokenFor(coverageUser), service as never, ["admins"]),
    );

    const bySpec = await app.request(
      "/specs/spec_1/test-cycles?status=green&limit=5",
      { headers: authHeaders },
    );
    expect(bySpec.status).toBe(200);
    expect(await bySpec.json()).toEqual({ cycles: [cycle] });
    expect(service.list).toHaveBeenLastCalledWith({
      specId: "spec_1",
      status: "green",
      limit: 5,
    });

    await app.request("/specs/spec_1/test-cycles", { headers: authHeaders });
    expect(service.list).toHaveBeenLastCalledWith({
      specId: "spec_1",
      status: null,
      limit: null,
    });

    const global = await app.request("/test-cycles?spec=spec_1&status=red_expected&limit=2", {
      headers: authHeaders,
    });
    expect(global.status).toBe(200);
    expect(service.list).toHaveBeenLastCalledWith({
      specId: "spec_1",
      status: "red_expected",
      limit: 2,
    });

    await app.request("/test-cycles", { headers: authHeaders });
    expect(service.list).toHaveBeenLastCalledWith({
      specId: null,
      status: null,
      limit: null,
    });
  });

  it("starts cycles, returns spec status and maps errors", async () => {
    const service = makeService();
    const app = mountRoutes(
      testCycleRoutes(tokenFor(coverageUser), service as never, ["admins"]),
    );

    const started = await app.request("/specs/spec_1/test-cycles", {
      method: "POST",
      headers: authHeaders,
    });
    expect(started.status).toBe(201);
    expect(await started.json()).toEqual({ cycle, created: true });
    expect(service.start).toHaveBeenCalledWith({
      specId: "spec_1",
      createdBy: "user-1",
      metadata: {},
    });

    const withMetadata = await app.request("/specs/spec_1/test-cycles", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ metadata: { ticket: "ABC" } }),
    });
    expect(withMetadata.status).toBe(201);
    expect(service.start).toHaveBeenLastCalledWith({
      specId: "spec_1",
      createdBy: "user-1",
      metadata: { ticket: "ABC" },
    });

    const invalidJson = await app.request("/specs/spec_1/test-cycles", {
      method: "POST",
      headers: jsonHeaders(),
      body: "{not-json",
    });
    expect(invalidJson.status).toBe(400);

    const status = await app.request("/specs/spec_1/test-cycle", {
      headers: authHeaders,
    });
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({
      specId: "spec_1",
      current: cycle,
      latest: cycle,
      next: "Write the failing test",
    });

    const cycleErrorApp = mountRoutes(
      testCycleRoutes(
        tokenFor(coverageUser),
        makeService({
          start: mock(async () => {
            throw new TestCycleError(404, "No spec with id spec_missing");
          }),
        }) as never,
        ["admins"],
      ),
    );
    const cycleError = await cycleErrorApp.request("/specs/spec_missing/test-cycles", {
      method: "POST",
      headers: authHeaders,
    });
    expect(cycleError.status).toBe(404);

    const httpErrorApp = mountRoutes(
      testCycleRoutes(
        tokenFor(coverageUser),
        makeService({
          start: mock(async () => {
            throw new HTTPException(409, { message: "Start conflict" });
          }),
        }) as never,
        ["admins"],
      ),
    );
    const httpError = await httpErrorApp.request("/specs/spec_1/test-cycles", {
      method: "POST",
      headers: authHeaders,
    });
    expect(httpError.status).toBe(409);

    const genericErrorApp = mountRoutes(
      testCycleRoutes(
        tokenFor(coverageUser),
        makeService({
          start: mock(async () => {
            throw new Error("start exploded");
          }),
        }) as never,
        ["admins"],
      ),
    );
    const genericError = await genericErrorApp.request("/specs/spec_1/test-cycles", {
      method: "POST",
      headers: authHeaders,
    });
    expect(genericError.status).toBe(500);
  });

  it("gets, runs and abandons individual cycles", async () => {
    const service = makeService();
    const app = mountRoutes(
      testCycleRoutes(tokenFor(coverageUser), service as never, ["admins"]),
    );

    const found = await app.request("/test-cycles/cycle_1", { headers: authHeaders });
    expect(found.status).toBe(200);
    expect(await found.json()).toEqual(cycle);

    const missing = await app.request("/test-cycles/missing", { headers: authHeaders });
    expect(missing.status).toBe(404);

    const invalidRun = await app.request("/test-cycles/cycle_1/run", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ stage: "blue" }),
    });
    expect(invalidRun.status).toBe(422);

    const ran = await app.request("/test-cycles/cycle_1/run", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        stage: "red",
        env: { A: "1" },
        environment: "dev",
        baseUrl: "https://example.test",
      }),
    });
    expect(ran.status).toBe(201);
    expect(await ran.json()).toEqual({ cycle, run });
    expect(service.runStage).toHaveBeenCalledWith({
      cycleId: "cycle_1",
      stage: "red",
      env: { A: "1" },
      environment: "dev",
      baseUrl: "https://example.test",
      triggeredBy: "user-1",
    });

    const ranDefaults = await app.request("/test-cycles/cycle_1/run", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ stage: "green" }),
    });
    expect(ranDefaults.status).toBe(201);
    expect(service.runStage).toHaveBeenLastCalledWith({
      cycleId: "cycle_1",
      stage: "green",
      env: {},
      environment: null,
      baseUrl: null,
      triggeredBy: "user-1",
    });

    const runErrorApp = mountRoutes(
      testCycleRoutes(
        tokenFor(coverageUser),
        makeService({
          runStage: mock(async () => {
            throw new TestCycleError(409, "Cycle complete");
          }),
        }) as never,
        ["admins"],
      ),
    );
    const runError = await runErrorApp.request("/test-cycles/cycle_1/run", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ stage: "red" }),
    });
    expect(runError.status).toBe(409);

    const runHttpErrorApp = mountRoutes(
      testCycleRoutes(
        tokenFor(coverageUser),
        makeService({
          runStage: mock(async () => {
            throw new HTTPException(422, { message: "Bad run" });
          }),
        }) as never,
        ["admins"],
      ),
    );
    const runHttpError = await runHttpErrorApp.request("/test-cycles/cycle_1/run", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ stage: "red" }),
    });
    expect(runHttpError.status).toBe(422);

    const abandoned = await app.request("/test-cycles/cycle_1/abandon", {
      method: "POST",
      headers: authHeaders,
    });
    expect(abandoned.status).toBe(200);
    expect(await abandoned.json()).toMatchObject({ status: "abandoned" });

    const abandonErrorApp = mountRoutes(
      testCycleRoutes(
        tokenFor(coverageUser),
        makeService({
          abandon: mock(async () => {
            throw new TestCycleError(409, "A complete test cycle cannot be abandoned.");
          }),
        }) as never,
        ["admins"],
      ),
    );
    const abandonError = await abandonErrorApp.request(
      "/test-cycles/cycle_1/abandon",
      { method: "POST", headers: authHeaders },
    );
    expect(abandonError.status).toBe(409);
  });
});

describe("recording route coverage", () => {
  const suite = {
    id: "suite_1",
    key: "demo",
    name: "Demo",
    baseUrl: null,
    baseUrlByEnvironment: {},
    env: { tenant: "t1" },
    envByEnvironment: {},
    browser: "chromium",
    specPattern: "e2e/**/*.spec.ts",
    description: null,
    metadata: {},
    specCount: 0,
    createdAt: null,
    updatedAt: null,
  };
  const recordedStep = {
    action: "click",
    strategy: "testid",
    target: "submit",
    value: "",
    present: true,
  };

  function makeStore() {
    return {
      getSuite: mock(async (id: string) => (id === "suite_1" ? suite : null)),
      createSpec: mock(async (input: Record<string, unknown>, _actor: string | null) => ({
        id: "spec_created",
        ...input,
      })),
      syncSpecAssets: mock(async () => undefined),
    };
  }

  function makeRecorder(overrides: Record<string, unknown> = {}) {
    return {
      start: mock(async () => ({ ok: true, value: { sessionId: "runner_session" } })),
      events: mock(async () => ({
        ok: true,
        value: { steps: [], pendingFileChooser: false, done: false },
      })),
      setFile: mock(async () => ({ ok: true, value: { ok: true } })),
      stop: mock(async () => ({ ok: true, value: { steps: [recordedStep] } })),
      ...overrides,
    };
  }

  function makeReadAsset() {
    return mock(async (assetId: string) =>
      assetId === "asset_1"
        ? { fileName: "upload.png", dataBase64: Buffer.from("img").toString("base64") }
        : null,
    );
  }

  function makeApp(
    recorder: Record<string, unknown> | null,
    options: {
      enabled?: boolean;
      store?: Record<string, unknown>;
      readAsset?: ReturnType<typeof makeReadAsset>;
      lookup?: (token: string) => AuthenticatedUser | undefined;
    } = {},
  ) {
    const routes = recordingRoutes(
      tokenFor(coverageUser, options.lookup),
      ["admins"],
      (options.store ?? makeStore()) as never,
      recorder as never,
      {
        enabled: options.enabled ?? true,
        viewerUrl: "https://viewer.example.test",
        readAsset: options.readAsset ?? makeReadAsset(),
      },
    );
    return mountRoutes(routes);
  }

  const otherUser: AuthenticatedUser = {
    ...coverageUser,
    subject: "user-2",
    username: "bob",
  };
  const lookup = (token: string) => (token === "other" ? otherUser : undefined);
  const otherAuth = { authorization: "Bearer other" };

  async function createSession(
    app: ReturnType<typeof makeApp>,
    body: Record<string, unknown> = {
      suiteId: "suite_1",
      url: "https://example.test/start",
    },
  ) {
    const response = await app.request("/recordings", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(201);
    return (await response.json()) as { id: string; suiteId: string };
  }

  it("lists sessions and rejects starting when recording is disabled or invalid", async () => {
    const disabledApp = makeApp(null, { enabled: false });
    const disabledList = await disabledApp.request("/recordings", {
      headers: authHeaders,
    });
    expect(await disabledList.json()).toMatchObject({
      enabled: false,
      viewerUrl: "https://viewer.example.test",
      sessions: [],
    });

    const disabledStart = await disabledApp.request("/recordings", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ suiteId: "suite_1", url: "https://example.test" }),
    });
    expect(disabledStart.status).toBe(503);

    const recorder = makeRecorder();
    const app = makeApp(recorder, { lookup });

    const invalidBody = await app.request("/recordings", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ suiteId: "" }),
    });
    expect(invalidBody.status).toBe(422);

    const badUrl = await app.request("/recordings", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ suiteId: "suite_1", url: "not-a-url" }),
    });
    expect(badUrl.status).toBe(422);

    const missingSuite = await app.request("/recordings", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ suiteId: "missing", url: "https://example.test" }),
    });
    expect(missingSuite.status).toBe(422);

    const ftpUrl = await app.request("/recordings", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ suiteId: "suite_1", url: "ftp://example.test/file" }),
    });
    expect(ftpUrl.status).toBe(422);

    const session = await createSession(app);
    expect(session.id.startsWith("rec_")).toBe(true);
    expect(recorder.start).toHaveBeenCalledWith({
      url: "https://example.test/start",
      browser: "chromium",
    });

    const withBrowser = await createSession(app, {
      suiteId: "suite_1",
      url: "https://example.test/second",
      browser: "firefox",
    });
    expect(withBrowser.id).not.toBe(session.id);
    expect(recorder.start).toHaveBeenLastCalledWith({
      url: "https://example.test/second",
      browser: "firefox",
    });

    const listed = await app.request("/recordings", { headers: authHeaders });
    expect(listed.status).toBe(200);
    const listBody = (await listed.json()) as {
      enabled: boolean;
      sessions: { id: string; steps: number }[];
    };
    expect(listBody.enabled).toBe(true);
    expect(listBody.sessions).toHaveLength(2);
    expect(listBody.sessions[0]).toMatchObject({ steps: 0 });
  });

  it("maps runner start failures and validates session ownership", async () => {
    const failingStartApp = makeApp(
      makeRecorder({
        start: mock(async () => ({ ok: false, status: 503, error: "runner down" })),
      }),
    );
    const failed = await failingStartApp.request("/recordings", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ suiteId: "suite_1", url: "https://example.test" }),
    });
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({ message: "runner down" });

    const app = makeApp(makeRecorder(), { lookup });
    const session = await createSession(app);

    const missing = await app.request("/recordings/missing", { headers: authHeaders });
    expect(missing.status).toBe(404);

    const forbidden = await app.request(`/recordings/${session.id}`, {
      headers: otherAuth,
    });
    expect(forbidden.status).toBe(403);
  });

  it("polls events and handles unstopped, stopped and failed sessions", async () => {
    const recorder = makeRecorder();
    const app = makeApp(recorder, { lookup });
    const session = await createSession(app);

    const polled = await app.request(`/recordings/${session.id}?since=3`, {
      headers: authHeaders,
    });
    expect(polled.status).toBe(200);
    expect(recorder.events).toHaveBeenCalledWith(3);
    expect(await polled.json()).toMatchObject({ done: false });

    const invalidSince = await app.request(`/recordings/${session.id}?since=nope`, {
      headers: authHeaders,
    });
    expect(invalidSince.status).toBe(200);
    expect(recorder.events).toHaveBeenLastCalledWith(0);

    const negativeSince = await app.request(`/recordings/${session.id}?since=-4`, {
      headers: authHeaders,
    });
    expect(negativeSince.status).toBe(200);
    expect(recorder.events).toHaveBeenLastCalledWith(0);

    const stopped = await app.request(`/recordings/${session.id}/stop`, {
      method: "POST",
      headers: authHeaders,
    });
    expect(stopped.status).toBe(200);
    expect(await stopped.json()).toEqual({ steps: [recordedStep], done: true });
    expect(recorder.stop).toHaveBeenCalled();

    const afterStop = await app.request(`/recordings/${session.id}`, {
      headers: authHeaders,
    });
    expect(afterStop.status).toBe(200);
    expect(await afterStop.json()).toEqual({
      steps: [recordedStep],
      pendingFileChooser: false,
      done: true,
    });

    const eventsErrorRecorder = makeRecorder({
      events: mock(async () => ({ ok: false, status: 502, error: "events failed" })),
    });
    const eventsErrorApp = makeApp(eventsErrorRecorder);
    const eventsErrorSession = await createSession(eventsErrorApp);
    const eventsError = await eventsErrorApp.request(
      `/recordings/${eventsErrorSession.id}`,
      { headers: authHeaders },
    );
    expect(eventsError.status).toBe(502);

    const stopErrorRecorder = makeRecorder({
      stop: mock(async () => ({ ok: false, status: 409, error: "stop failed" })),
    });
    const stopErrorApp = makeApp(stopErrorRecorder);
    const stopErrorSession = await createSession(stopErrorApp);
    const stopError = await stopErrorApp.request(
      `/recordings/${stopErrorSession.id}/stop`,
      { method: "POST", headers: authHeaders },
    );
    expect(stopError.status).toBe(409);
  });

  it("forwards file chooser assets and maps failures", async () => {
    const recorder = makeRecorder();
    const app = makeApp(recorder, { lookup });
    const session = await createSession(app);

    const invalid = await app.request(`/recordings/${session.id}/file`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    expect(invalid.status).toBe(422);

    const missingAsset = await app.request(`/recordings/${session.id}/file`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ assetId: "missing" }),
    });
    expect(missingAsset.status).toBe(404);

    const uploaded = await app.request(`/recordings/${session.id}/file`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ assetId: "asset_1" }),
    });
    expect(uploaded.status).toBe(200);
    expect(await uploaded.json()).toEqual({ ok: true });
    expect(recorder.setFile).toHaveBeenCalledWith({
      assetId: "asset_1",
      fileName: "upload.png",
      dataBase64: Buffer.from("img").toString("base64"),
    });

    const failureApp = makeApp(
      makeRecorder({
        setFile: mock(async () => ({ ok: false, status: 422, error: "file rejected" })),
      }),
    );
    const failureSession = await createSession(failureApp);
    const failure = await failureApp.request(
      `/recordings/${failureSession.id}/file`,
      {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ assetId: "asset_1" }),
      },
    );
    expect(failure.status).toBe(422);

    const missingSession = await app.request("/recordings/nope/file", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ assetId: "asset_1" }),
    });
    expect(missingSession.status).toBe(404);
  });

  it("saves recordings from explicit steps or stopped session steps", async () => {
    const store = makeStore();
    const app = makeApp(makeRecorder(), { store, lookup });
    const session = await createSession(app);

    const invalid = await app.request(`/recordings/${session.id}/save`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({}),
    });
    expect(invalid.status).toBe(422);

    const empty = await app.request(`/recordings/${session.id}/save`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Empty Flow" }),
    });
    expect(empty.status).toBe(422);
    expect(await empty.json()).toMatchObject({
      message: "Record at least one step before saving",
    });

    const explicitStep = {
      action: "expectVisible",
      strategy: "testid",
      target: "Body",
      value: "",
      present: true,
    };
    const saved = await app.request(`/recordings/${session.id}/save`, {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        name: "Checkout Flow",
        description: "Recorded flow",
        steps: [explicitStep],
      }),
    });
    expect(saved.status).toBe(201);
    const savedBody = (await saved.json()) as { id: string };
    expect(savedBody.id).toBe("spec_created");
    expect(store.createSpec).toHaveBeenCalledTimes(1);
    const capturedInput = store.createSpec.mock.calls[0]?.[0] as {
      suiteId: string;
      name: string;
      description: string | null;
      metadata: {
        builder: string;
        scenario: { action: string; target: string }[];
        recorder: { sessionId: string };
      };
    };
    expect(capturedInput).toMatchObject({
      suiteId: "suite_1",
      name: "CheckoutFlow",
      description: "Recorded flow",
      metadata: {
        builder: "ui-scenario",
        recorder: { sessionId: session.id },
      },
    });
    expect(capturedInput.metadata.scenario[0]).toMatchObject({
      action: "expectVisible",
      target: "Body",
    });
    expect(store.createSpec.mock.calls[0]?.[1]).toBe("user-1");
    expect(store.syncSpecAssets).toHaveBeenCalledWith("spec_created", []);
    expect(store.getSuite).toHaveBeenCalledWith("suite_1");

    const removed = await app.request(`/recordings/${session.id}`, {
      headers: authHeaders,
    });
    expect(removed.status).toBe(404);

    const stoppedSession = await createSession(app);
    const stopped = await app.request(`/recordings/${stoppedSession.id}/stop`, {
      method: "POST",
      headers: authHeaders,
    });
    expect(stopped.status).toBe(200);

    const savedFromSession = await app.request(
      `/recordings/${stoppedSession.id}/save`,
      {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ name: "Stopped Flow" }),
      },
    );
    expect(savedFromSession.status).toBe(201);
    const stoppedInput = store.createSpec.mock.calls[1]?.[0] as {
      name: string;
      description: string | null;
      metadata: { scenario: { action: string; target: string }[] };
    };
    expect(stoppedInput).toMatchObject({
      name: "StoppedFlow",
      description: null,
    });
    expect(stoppedInput.metadata.scenario[0]).toMatchObject({
      action: "click",
      target: "submit",
    });
    expect(store.createSpec.mock.calls[1]?.[1]).toBe("user-1");

    const missingSession = await app.request("/recordings/nope/save", {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Missing" }),
    });
    expect(missingSession.status).toBe(404);
  });
});
