import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDatabase, migrate, type Database } from "../src/db/client";
import { jsonbParam } from "../src/lib/sanitize";
import { REDACTED } from "../src/lib/redaction";
import {
  backfillSecrets,
  createSecretService,
  getDefaultSecretService,
  isSecretEnvelope,
  maskEnvByEnvironment,
  maskStoredEnvByEnvironment,
  parseStoredEnv,
  parseStoredEnvByEnvironment,
  resetDefaultSecretService,
  type SecretEnvelope,
  type SecretService,
  type StoredEnv,
} from "../src/lib/secret-env";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const MASTER_HEX = "11".repeat(32);
const MASTER_B64 = Buffer.alloc(32, 0xfb).toString("base64");

function envelope(data = "data"): SecretEnvelope {
  return {
    secret: true,
    alg: "aes-256-gcm",
    kid: "sdek_x",
    iv: "iv",
    tap: undefined,
    tag: "tag",
    data,
  } as SecretEnvelope;
}

async function expectRejects(
  promise: Promise<unknown>,
  expected?: string,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Error);
  if (expected !== undefined) {
    expect((caught as Error).message).toContain(expected);
  }
}

function scriptedDb(sequence: unknown[][]): Database {
  let index = 0;
  const fn = ((first: TemplateStringsArray | string) => {
    if (typeof first === "string") return `"${first}"`;
    const rows = sequence[index] ?? [];
    index += 1;
    return Promise.resolve(rows);
  }) as unknown as Database;
  return fn;
}

describe("secret env parsing helpers", () => {
  it("parses stored env values in every shape", () => {
    expect(parseStoredEnv(null)).toEqual({});
    expect(parseStoredEnv(undefined)).toEqual({});
    expect(parseStoredEnv("not json")).toEqual({});
    expect(parseStoredEnv("[1,2]")).toEqual({});
    expect(parseStoredEnv("{\"A\":\"1\"}")).toEqual({ A: "1" });
    expect(parseStoredEnv(42)).toEqual({});
    expect(parseStoredEnv([1, 2])).toEqual({});

    const stored = parseStoredEnv({
      nothing: null,
      num: 5,
      flag: true,
      obj: { nested: 1 },
      fn: () => undefined,
      wrapped: envelope("x"),
    });
    expect(stored).toEqual({
      nothing: "",
      num: "5",
      flag: "true",
      obj: '{"nested":1}',
      fn: "",
      wrapped: envelope("x"),
    });
    expect(parseStoredEnvByEnvironment({
      staging: { A: "1" },
      broken: "nope",
      nothing: null,
    })).toEqual({ staging: { A: "1" } });
    expect(
      parseStoredEnvByEnvironment('{"prod":{"PASSWORD":"plain"}}'),
    ).toEqual({ prod: { PASSWORD: "plain" } });
    expect(maskStoredEnvByEnvironment({
      staging: { API_TOKEN: "plain", PLAIN: "x" },
      ignored: "nope",
    })).toEqual({
      staging: { API_TOKEN: REDACTED, PLAIN: "x" },
    });
    expect(maskEnvByEnvironment(undefined)).toEqual({});
    expect(maskEnvByEnvironment({ dev: { PASSWORD: "p", X: "y" } })).toEqual({
      dev: { PASSWORD: REDACTED, X: "y" },
    });
  });

  it("rejects malformed envelopes", () => {
    expect(isSecretEnvelope(null)).toBe(false);
    expect(isSecretEnvelope({ secret: true, alg: "aes-256-gcm" })).toBe(false);
  });
});

describe.skipIf(!TEST_DATABASE_URL)("secret service with real database", () => {
  const scopeIds = new Set<string>();
  let db: Database;
  const service = createSecretService({
    provider: "local",
    keyId: "k1",
    masterKey: MASTER_HEX,
  });

  const scopedId = (prefix: string): string => {
    const id = `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
    scopeIds.add(id);
    return id;
  };

  beforeAll(async () => {
    db = createDatabase({
      url: TEST_DATABASE_URL!,
      maxConnections: 4,
      connectionTimeoutSeconds: 10,
    });
    await migrate(db);
  });

  afterAll(async () => {
    for (const id of scopeIds) {
      await db`DELETE FROM ${db("secret_keys")} WHERE scope_id = ${id}`;
    }
    await db.close({ timeout: 5 });
  });

  it("decodes master keys and defaults the key id", () => {
    expect(
      createSecretService({ provider: "local", keyId: "", masterKey: MASTER_HEX })
        .keyId,
    ).toBe("default");
    expect(
      createSecretService({ provider: "local", keyId: "k", masterKey: MASTER_B64 })
        .provider,
    ).toBe("local");
    expect(
      createSecretService({ provider: "local", keyId: "k", masterKey: "   " })
        .keyId,
    ).toBe("k");
    expect(() =>
      createSecretService({
        provider: "local",
        keyId: "k",
        masterKey: "too-short",
      }),
    ).toThrow("32 bytes");
  });

  it("seals and opens local env values, reusing previous values", async () => {
    const scope = scopedId("local");
    const sealed = await service.sealEnv(db, "suite", scope, {
      API_TOKEN: "secret-token",
      tenant_id: "t1",
      EMPTY_SECRET: "",
      NEW_PASSWORD: REDACTED,
    });
    expect(isSecretEnvelope(sealed.API_TOKEN)).toBe(true);
    expect(sealed.tenant_id).toBe("t1");
    expect(sealed.EMPTY_SECRET).toBe("");
    expect(isSecretEnvelope(sealed.NEW_PASSWORD)).toBe(true);

    const reopenedService = createSecretService({
      provider: "local",
      keyId: "k1",
      masterKey: MASTER_HEX,
    });
    expect(
      await reopenedService.openEnv(db, "suite", scope, sealed),
    ).toEqual({
      API_TOKEN: "secret-token",
      tenant_id: "t1",
      EMPTY_SECRET: "",
      NEW_PASSWORD: REDACTED,
    });
    expect(await service.ensureKey(db, "suite", scope)).toEqual(
      await service.ensureKey(db, "suite", scope),
    );

    const kept = await service.sealEnv(
      db,
      "suite",
      scope,
      { API_TOKEN: REDACTED, tenant_id: "t2" },
      { previous: sealed },
    );
    expect(kept.API_TOKEN).toEqual(sealed.API_TOKEN);
    expect(kept.tenant_id).toBe("t2");

    const legacyScope = scopedId("legacy");
    const legacy = await service.sealEnv(
      db,
      "suite",
      legacyScope,
      {
        API_TOKEN: REDACTED,
        tenant_id: REDACTED,
        EMPTY_SECRET: REDACTED,
      },
      {
        previous: {
          API_TOKEN: "legacy-token",
          tenant_id: "legacy-tenant",
          EMPTY_SECRET: "",
        },
      },
    );
    expect(isSecretEnvelope(legacy.API_TOKEN)).toBe(true);
    expect(legacy.tenant_id).toBe("legacy-tenant");
    expect(legacy.EMPTY_SECRET).toBe("");
    expect(
      await reopenedService.openEnv(db, "suite", legacyScope, legacy),
    ).toEqual({
      API_TOKEN: "legacy-token",
      tenant_id: "legacy-tenant",
      EMPTY_SECRET: "",
    });

    const oldScope = scopedId("old");
    const newScope = scopedId("new");
    const oldSealed = await service.sealEnv(db, "suite", oldScope, {
      PASSWORD: "old-password",
    });
    const moved = await service.sealEnv(
      db,
      "suite",
      newScope,
      { PASSWORD: REDACTED },
      { previous: oldSealed, previousScopeId: oldScope },
    );
    expect(
      await reopenedService.openEnv(db, "suite", newScope, moved),
    ).toEqual({ PASSWORD: "old-password" });
  });

  it("seals and opens per-environment env maps", async () => {
    const scope = scopedId("envs");
    const sealed = await service.sealEnvByEnvironment(
      db,
      "suite",
      scope,
      {
        dev: { API_TOKEN: "dev-token", PLAIN: "dev" },
        staging: { EMPTY_TOKEN: "", PLAIN: "staging" },
      },
    );
    const reopened = createSecretService({
      provider: "local",
      keyId: "k1",
      masterKey: MASTER_HEX,
    });
    expect(
      await reopened.openEnvByEnvironment(db, "suite", scope, sealed),
    ).toEqual({
      dev: { API_TOKEN: "dev-token", PLAIN: "dev" },
      staging: { EMPTY_TOKEN: "", PLAIN: "staging" },
    });

    const updated = await service.sealEnvByEnvironment(
      db,
      "suite",
      scope,
      { dev: { API_TOKEN: REDACTED, PLAIN: "dev2" } },
      { previous: sealed },
    );
    expect(
      await reopened.openEnvByEnvironment(db, "suite", scope, updated),
    ).toEqual({ dev: { API_TOKEN: "dev-token", PLAIN: "dev2" } });
  });

  it("handles key insertion conflicts and missing keys", async () => {
    const scope = scopedId("row");
    await service.ensureKey(db, "suite", scope);
    const rows = await db<{
      node_id: string;
      provider: string;
      kek_id: string;
      wrapped_dek: string;
    }[]>`
      SELECT node_id, provider, kek_id, wrapped_dek
      FROM ${db("secret_keys")}
      WHERE scope = ${"suite"} AND scope_id = ${scope}
      LIMIT 1
    `;
    const row = rows[0]!;
    const fresh = createSecretService({
      provider: "local",
      keyId: "k1",
      masterKey: MASTER_HEX,
    });
    const conflictDb = scriptedDb([[], [], [row]]);
    const material = await fresh.ensureKey(conflictDb, "suite", scope);
    expect(material.nodeId).toBe(row.node_id);

    const missing = createSecretService({
      provider: "local",
      keyId: "k1",
      masterKey: MASTER_HEX,
    });
    await expectRejects(
      missing.ensureKey(scriptedDb([[], [], []]), "suite", scope),
      "Failed to create a suite encryption key",
    );
  });

  it("reports unsupported, missing and malformed key rows", async () => {
    const noMasterEnv = createSecretService({
      provider: "age",
      keyId: "age",
      ageRecipient: "age1recipient",
      ageIdentityFile: "/tmp/not-used",
    });

    const localNoMaster = scopedId("nomaster");
    await db`
      INSERT INTO ${db("secret_keys")} (node_id, scope, scope_id, provider, kek_id, wrapped_dek)
      VALUES (${`sdek_${crypto.randomUUID()}`}, ${"suite"}, ${localNoMaster}, ${"local"}, ${"k"}, ${"bad"})
    `;
    await expectRejects(
      noMasterEnv.ensureKey(db, "suite", localNoMaster),
      "No local master key configured",
    );

    const ageNoIdentity = scopedId("noidentity");
    await db`
      INSERT INTO ${db("secret_keys")} (node_id, scope, scope_id, provider, kek_id, wrapped_dek)
      VALUES (${`sdek_${crypto.randomUUID()}`}, ${"suite"}, ${ageNoIdentity}, ${"age"}, ${"k"}, ${"wrapped"})
    `;
    const ageNoIdentityService = createSecretService({
      provider: "age",
      keyId: "age",
      ageRecipient: "age1recipient",
    });
    await expectRejects(
      ageNoIdentityService.ensureKey(db, "suite", ageNoIdentity),
      "SECRETS_AGE_IDENTITY_FILE is required",
    );

    const unknownProvider = scopedId("unknown");
    await db`
      INSERT INTO ${db("secret_keys")} (node_id, scope, scope_id, provider, kek_id, wrapped_dek)
      VALUES (${`sdek_${crypto.randomUUID()}`}, ${"suite"}, ${unknownProvider}, ${"kms"}, ${"k"}, ${"wrapped"})
    `;
    await expectRejects(
      service.ensureKey(db, "suite", unknownProvider),
      "Unsupported secret key provider",
    );

    const malformed = scopedId("malformed");
    await db`
      INSERT INTO ${db("secret_keys")} (node_id, scope, scope_id, provider, kek_id, wrapped_dek)
      VALUES (${`sdek_${crypto.randomUUID()}`}, ${"suite"}, ${malformed}, ${"local"}, ${"k"}, ${"bad"})
    `;
    await expectRejects(
      service.ensureKey(db, "suite", malformed),
      "Unsupported wrapped key format",
    );

    const missingRecipient = createSecretService({
      provider: "age",
      keyId: "age",
      ageIdentityFile: "/tmp/id",
    });
    await expectRejects(
      missingRecipient.sealEnv(db, "suite", scopedId("norecipient"), {
        PASSWORD: "x",
      }),
      "SECRETS_AGE_RECIPIENT is required",
    );
  });

  it("wraps and unwraps with the age provider", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nyawit-age-"));
    const originalPath = process.env.PATH;
    const originalFail = process.env.FAKE_AGE_FAIL;
    try {
      const script = join(dir, "age");
      await writeFile(
        script,
        `#!/usr/bin/env bun
if (process.env.FAKE_AGE_FAIL === "1") {
  console.error("age boom");
  process.exit(3);
}
const chunks = [];
for await (const chunk of Bun.stdin.stream()) chunks.push(Buffer.from(chunk));
const input = Buffer.concat(chunks);
const args = process.argv.slice(2);
if (args.includes("--armor")) {
  process.stdout.write("WRAP:" + input.toString("base64"));
} else {
  const text = input.toString("utf8");
  process.stdout.write(Buffer.from(text.startsWith("WRAP:") ? text.slice(5) : text, "base64"));
}
`,
      );
      await chmod(script, 0o755);
      process.env.PATH = `${dir}:${originalPath ?? ""}`;
      delete process.env.FAKE_AGE_FAIL;

      const config = {
        provider: "age" as const,
        keyId: "age1",
        ageRecipient: "age1recipient",
        ageIdentityFile: join(dir, "identity"),
      };
      const ageService = createSecretService(config);
      const scope = scopedId("age");
      const sealed = await ageService.sealEnv(db, "suite", scope, {
        PASSWORD: "age-password",
      });
      expect(isSecretEnvelope(sealed.PASSWORD)).toBe(true);

      const rows = await db<{ provider: string; wrapped_dek: string }[]>`
        SELECT provider, wrapped_dek
        FROM ${db("secret_keys")}
        WHERE scope = ${"suite"} AND scope_id = ${scope}
      `;
      expect(rows[0]!.provider).toBe("age");
      expect(rows[0]!.wrapped_dek.startsWith("WRAP:")).toBe(true);

      const reopened = createSecretService(config);
      expect(await reopened.openEnv(db, "suite", scope, sealed)).toEqual({
        PASSWORD: "age-password",
      });

      process.env.FAKE_AGE_FAIL = "1";
      await expectRejects(
        ageService.sealEnv(db, "suite", scopedId("agefail"), {
          PASSWORD: "x",
        }),
        "age failed (3): age boom",
      );
      delete process.env.FAKE_AGE_FAIL;

      const emptyDir = await mkdtemp(join(tmpdir(), "nyawit-age-empty-"));
      try {
        process.env.PATH = emptyDir;
        await expectRejects(
          ageService.sealEnv(db, "suite", scopedId("agespawn"), {
            PASSWORD: "x",
          }),
        );
      } finally {
        await rm(emptyDir, { recursive: true, force: true });
        process.env.PATH = `${dir}:${originalPath ?? ""}`;
      }
    } finally {
      if (originalPath === undefined) delete process.env.PATH;
      else process.env.PATH = originalPath;
      if (originalFail === undefined) delete process.env.FAKE_AGE_FAIL;
      else process.env.FAKE_AGE_FAIL = originalFail;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("creates and resets the default secret service from env", () => {
    const keys = [
      "SECRETS_KEK_PROVIDER",
      "SECRETS_MASTER_KEY_ID",
      "SECRETS_MASTER_KEY",
      "SECRETS_AGE_RECIPIENT",
      "SECRETS_AGE_IDENTITY_FILE",
    ] as const;
    const saved = new Map<string, string | undefined>();
    for (const key of keys) saved.set(key, process.env[key]);

    try {
      process.env.SECRETS_KEK_PROVIDER = " age ";
      process.env.SECRETS_MASTER_KEY_ID = " k1 ";
      process.env.SECRETS_MASTER_KEY = MASTER_HEX;
      process.env.SECRETS_AGE_RECIPIENT = "age1x";
      process.env.SECRETS_AGE_IDENTITY_FILE = "/tmp/id";
      resetDefaultSecretService();
      const first = getDefaultSecretService();
      expect(first.provider).toBe("age");
      expect(first.keyId).toBe("k1");
      expect(getDefaultSecretService()).toBe(first);

      resetDefaultSecretService();
      process.env.SECRETS_KEK_PROVIDER = "";
      delete process.env.SECRETS_MASTER_KEY_ID;
      delete process.env.SECRETS_MASTER_KEY;
      delete process.env.SECRETS_AGE_RECIPIENT;
      delete process.env.SECRETS_AGE_IDENTITY_FILE;
      const local = getDefaultSecretService();
      expect(local.provider).toBe("local");
      expect(local.keyId).toBe("default");
      resetDefaultSecretService();
    } finally {
      for (const key of keys) {
        const value = saved.get(key);
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetDefaultSecretService();
    }
  });

  it("backfills legacy plaintext secrets across every table", async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const suiteId = `suite_bf_${suffix}`;
    const flowId = `flow_bf_${suffix}`;
    const specId = `spec_bf_${suffix}`;
    const runId = `run_bf_${suffix}`;
    const flowRunId = `frun_bf_${suffix}`;
    const orphanRunId = `run_bf_orphan_${suffix}`;
    const orphanFlowRunId = `frun_bf_orphan_${suffix}`;
    scopeIds.add(suiteId);
    scopeIds.add(flowId);

    const bootService = createSecretService({
      provider: "local",
      keyId: "bf",
      masterKey: MASTER_HEX,
    });
    const sealedExisting = (await bootService.sealEnv(db, "suite", suiteId, {
      SEALED_TOKEN: "existing",
    })).SEALED_TOKEN!;
    try {
      await db`
        INSERT INTO ${db("suites")} (
          node_id, key, name, env, env_by_environment
        ) VALUES (
          ${suiteId},
          ${`bf-${suffix}`},
          ${"Backfill"},
          ${jsonbParam({
            API_TOKEN: "suite-plain",
            PLAIN: "keep",
            SEALED_TOKEN: sealedExisting,
          })}::text::jsonb,
          ${jsonbParam({ staging: { PASSWORD: "staging-plain" } })}::text::jsonb
        )
      `;
      await db`
        INSERT INTO ${db("e2e_flows")} (
          node_id, key, name, env, env_by_environment
        ) VALUES (
          ${flowId},
          ${`bff-${suffix}`},
          ${"Backfill Flow"},
          ${jsonbParam({ API_TOKEN: "flow-plain", PLAIN: "flow" })}::text::jsonb,
          ${jsonbParam({ prod: { SECRET: "flow-prod" } })}::text::jsonb
        )
      `;
      await db`
        INSERT INTO ${db("specs")} (
          node_id, suite_id, path, name, content, checksum, size_bytes, env, env_by_environment
        ) VALUES (
          ${specId},
          ${suiteId},
          ${`e2e/bf-${suffix}.spec.ts`},
          ${"Backfill Spec"},
          ${"// spec"},
          ${"checksum"},
          ${8},
          ${jsonbParam({ PASSWORD: "spec-plain" })}::text::jsonb,
          ${jsonbParam({ staging: { API_TOKEN: "spec-staging" } })}::text::jsonb
        )
      `;
      await db`
        INSERT INTO ${db("runs")} (node_id, suite_id, env)
        VALUES (${runId}, ${suiteId}, ${jsonbParam({ API_TOKEN: "run-plain" })}::text::jsonb)
      `;
      await db`
        INSERT INTO ${db("runs")} (node_id, suite_id, env)
        VALUES (${orphanRunId}, ${null}, ${jsonbParam({ API_TOKEN: "orphan-plain" })}::text::jsonb)
      `;
      await db`
        INSERT INTO ${db("e2e_flow_runs")} (node_id, flow_id, status, env)
        VALUES (${flowRunId}, ${flowId}, ${"passed"}, ${jsonbParam({ PASSWORD: "flowrun-plain" })}::text::jsonb)
      `;
      await db`
        INSERT INTO ${db("e2e_flow_runs")} (node_id, flow_id, status, env)
        VALUES (${orphanFlowRunId}, ${null}, ${"passed"}, ${jsonbParam({ PASSWORD: "orphan-flow-plain" })}::text::jsonb)
      `;

      const backfillService = createSecretService({
        provider: "local",
        keyId: "bf",
        masterKey: MASTER_HEX,
      });
      const first = await backfillSecrets(db, backfillService);
      expect(first.updated).toBeGreaterThanOrEqual(5);

      const suiteRows = await db<{ env: unknown; env_by_environment: unknown }[]>`
        SELECT env, env_by_environment FROM ${db("suites")} WHERE node_id = ${suiteId}
      `;
      const suiteStored = parseStoredEnv(suiteRows[0]!.env);
      expect(isSecretEnvelope(suiteStored.API_TOKEN)).toBe(true);
      expect(suiteStored.PLAIN).toBe("keep");
      expect(isSecretEnvelope(suiteStored.SEALED_TOKEN)).toBe(true);
      expect(
        (await backfillService.openEnv(db, "suite", suiteId, suiteStored)).API_TOKEN,
      ).toBe("suite-plain");
      expect(
        (await backfillService.openEnv(db, "suite", suiteId, suiteStored)).SEALED_TOKEN,
      ).toBe("existing");
      expect(
        (await backfillService.openEnvByEnvironment(
          db,
          "suite",
          suiteId,
          suiteRows[0]!.env_by_environment,
        )).staging?.PASSWORD,
      ).toBe("staging-plain");

      const flowRows = await db<{ env: unknown }[]>`
        SELECT env FROM ${db("e2e_flows")} WHERE node_id = ${flowId}
      `;
      expect(
        (await backfillService.openEnv(db, "flow", flowId, flowRows[0]!.env))
          .API_TOKEN,
      ).toBe("flow-plain");

      const specRows = await db<{ env: unknown; env_by_environment: unknown }[]>`
        SELECT env, env_by_environment FROM ${db("specs")} WHERE node_id = ${specId}
      `;
      const specEnv = await backfillService.openEnv(
        db,
        "suite",
        suiteId,
        specRows[0]!.env,
      );
      expect(specEnv.PASSWORD).toBe("spec-plain");
      expect(
        (await backfillService.openEnvByEnvironment(
          db,
          "suite",
          suiteId,
          specRows[0]!.env_by_environment,
        )).staging?.API_TOKEN,
      ).toBe("spec-staging");

      const runRows = await db<{ env: unknown }[]>`
        SELECT env FROM ${db("runs")} WHERE node_id = ${runId}
      `;
      expect(
        (await backfillService.openEnv(db, "suite", suiteId, runRows[0]!.env))
          .API_TOKEN,
      ).toBe("run-plain");

      const flowRunRows = await db<{ env: unknown }[]>`
        SELECT env FROM ${db("e2e_flow_runs")} WHERE node_id = ${flowRunId}
      `;
      expect(
        (await backfillService.openEnv(db, "flow", flowId, flowRunRows[0]!.env))
          .PASSWORD,
      ).toBe("flowrun-plain");

      const orphanRows = await db<{ env: unknown }[]>`
        SELECT env FROM ${db("runs")} WHERE node_id = ${orphanRunId}
      `;
      expect(parseStoredEnv(orphanRows[0]!.env).API_TOKEN).toBe("orphan-plain");
      const orphanFlowRows = await db<{ env: unknown }[]>`
        SELECT env FROM ${db("e2e_flow_runs")} WHERE node_id = ${orphanFlowRunId}
      `;
      expect(parseStoredEnv(orphanFlowRows[0]!.env).PASSWORD).toBe(
        "orphan-flow-plain",
      );

      const second = await backfillSecrets(db, backfillService);
      expect(typeof second.updated).toBe("number");
      const suiteAfter = await db<{ env: unknown }[]>`
        SELECT env FROM ${db("suites")} WHERE node_id = ${suiteId}
      `;
      expect(
        (await backfillService.openEnv(db, "suite", suiteId, suiteAfter[0]!.env))
          .API_TOKEN,
      ).toBe("suite-plain");
    } finally {
      await db`DELETE FROM ${db("specs")} WHERE node_id = ${specId}`;
      await db`DELETE FROM ${db("runs")} WHERE node_id IN (${runId}, ${orphanRunId})`;
      await db`DELETE FROM ${db("e2e_flow_runs")} WHERE node_id IN (${flowRunId}, ${orphanFlowRunId})`;
      await db`DELETE FROM ${db("e2e_flows")} WHERE node_id = ${flowId}`;
      await db`DELETE FROM ${db("suites")} WHERE node_id = ${suiteId}`;
    }
  });

  it("falls back to an empty value when resealing returns nothing", async () => {
    const row = {
      node_id: "suite_fake",
      env: { PASSWORD: "plain" },
      env_by_environment: { staging: { PASSWORD: "plain" } },
    };
    const fakeDb = scriptedDb([[row], [], [], [], [], []]);
    const fakeService = { sealEnv: async () => ({}) } as unknown as SecretService;
    const result = await backfillSecrets(fakeDb, fakeService);
    expect(result.updated).toBe(1);
  });
});

describe.skipIf(!TEST_DATABASE_URL)("secret service database wrapper", () => {
  it("declares a stored env type helper", () => {
    const stored: StoredEnv = { A: "1" };
    expect(stored.A).toBe("1");
  });
});
