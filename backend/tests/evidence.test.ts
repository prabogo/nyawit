import { describe, expect, it } from "bun:test";

import {
  redactConsoleMessage,
  redactEnv,
  redactHttpCall,
  redactHttpCalls,
  redactString,
  REDACTED,
} from "../src/lib/redaction";
import {
  buildBundleFiles,
  buildEvidenceManifest,
  canonicalJson,
  createEvidenceService,
  evidenceDigest,
  zipStore,
} from "../src/lib/evidence";
import { evaluateSignoffPolicy, validateSignoff } from "../src/lib/signoff-policy";
import type { Run } from "../src/lib/suite-model";

function run(overrides: Partial<Run> = {}): Run {
  return {
    id: "run_1",
    specId: "spec_1",
    specName: "Reserve Stock",
    specPath: "e2e/ReserveStock.spec.ts",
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
    specVersion: 3,
    playwrightVersion: "1.50.1",
    evidenceDigest: "abc",
    evidenceSignature: null,
    evidenceKeyId: null,
    evidenceFrozenAt: null,
    baseUrl: "https://example.test",
    env: { tenant_id: "t1" },
    exitCode: 0,
    error: null,
    output: null,
    metadata: {},
    screenshots: [],
    tests: [
      {
        id: "t1",
        ordinal: 0,
        title: "reserves",
        fullTitle: "Reserve Stock › reserves",
        state: "passed",
        durationMs: 5,
        errorMessage: null,
        errorStack: null,
        requests: [],
        screenshots: [],
      },
    ],
    ...overrides,
  };
}

describe("redaction", () => {
  it("redacts sensitive headers and bearer tokens", () => {
    const result = redactHttpCall({
      method: "POST",
      url: "https://x/v3/reserve-stock",
      status: 200,
      durationMs: 4,
      requestHeaders: {
        authorization: "Bearer abc.def.ghi",
        "content-type": "application/json",
      },
      responseHeaders: { "set-cookie": "sid=secret" },
    });

    expect(result.value.requestHeaders).toEqual({
      authorization: REDACTED,
      "content-type": "application/json",
    });
    expect(result.value.responseHeaders).toEqual({ "set-cookie": REDACTED });
    expect(result.count).toBeGreaterThanOrEqual(2);
  });

  it("redacts sensitive JSON body keys", () => {
    const result = redactHttpCall({
      method: "POST",
      url: "https://x/login",
      status: 200,
      durationMs: 1,
      requestBody: JSON.stringify({ user: "a", password: "hunter2", nested: { token: "t" } }),
    });

    const parsed = JSON.parse(result.value.requestBody!) as {
      user: string;
      password: string;
      nested: { token: string };
    };
    expect(parsed.user).toBe("a");
    expect(parsed.password).toBe(REDACTED);
    expect(parsed.nested.token).toBe(REDACTED);
  });

  it("redacts tokens inside plain text", () => {
    expect(redactString("prefix Bearer abc123 suffix").value).toBe(`prefix ${REDACTED} suffix`);
  });

  it("redacts sensitive env keys but keeps ordinary ones", () => {
    const result = redactEnv({ tenant_id: "t1", API_TOKEN: "abc", url: "https://x" });
    expect(result.value.tenant_id).toBe("t1");
    expect(result.value.API_TOKEN).toBe(REDACTED);
    expect(result.value.url).toBe("https://x");
  });

  it("counts every redaction across calls", () => {
    const result = redactHttpCalls([
      { method: "GET", url: "https://x", status: 200, durationMs: 1, requestHeaders: { cookie: "a" } },
      { method: "GET", url: "https://y", status: 200, durationMs: 1, requestBody: '{"secret":"b"}' },
    ]);
    expect(result.count).toBe(2);
  });

  it("redacts console text and page error stacks", () => {
    const result = redactConsoleMessage({
      kind: "pageerror",
      level: "error",
      text: "failed with Bearer abc123",
      location: "https://x/app.js:1:2",
      stack: "at login token eyJhbGciOi.eyJzdWIi.sig",
      at: "2026-01-01T00:00:00.000Z",
    });

    expect(result.value.text).toContain(REDACTED);
    expect(result.value.stack).toContain(REDACTED);
    expect(result.count).toBeGreaterThanOrEqual(2);
  });
});

describe("evidence", () => {
  it("serialises deterministically and changes the digest with the content", () => {
    const base = buildEvidenceManifest(run());
    expect(canonicalJson(base)).toBe(canonicalJson(buildEvidenceManifest(run())));
    expect(evidenceDigest(base)).toBe(evidenceDigest(buildEvidenceManifest(run())));

    const changed = buildEvidenceManifest(run({ status: "failed" }));
    expect(evidenceDigest(changed)).not.toBe(evidenceDigest(base));
  });

  it("signs a digest and rejects a tampered one", () => {
    const evidence = createEvidenceService({ dir: "/tmp/none", keyId: "test", signingKey: null });
    expect(evidence.enabled).toBe(true);

    const digest = evidenceDigest(buildEvidenceManifest(run()));
    const signed = evidence.signDigest(digest);
    expect(signed).not.toBeNull();
    expect(evidence.verifyDigest(digest, signed!.signature, signed!.keyId)).toBe(true);
    expect(evidence.verifyDigest(`${digest}x`, signed!.signature, signed!.keyId)).toBe(false);
    expect(evidence.verifyDigest(digest, signed!.signature, "other-key")).toBe(false);
  });

  it("wraps files in a store-only zip", () => {
    const bytes = zipStore([
      { name: "manifest.json", data: new TextEncoder().encode("{}") },
      { name: "result.json", data: new TextEncoder().encode("[]") },
    ]);
    expect(bytes.byteLength).toBeGreaterThan(0);
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });

  it("bundles the manifest, attestation, results, calls and screenshots", () => {
    const signed = run({ evidenceSignature: "sig", evidenceKeyId: "test" });
    const manifest = buildEvidenceManifest(signed);
    const files = buildBundleFiles(signed, manifest, [
      { id: "shot_1", contentType: "image/png", data: new Uint8Array([1, 2, 3]) },
    ]);
    const names = files.map((file) => file.name);

    expect(names).toContain("manifest.json");
    expect(names).toContain("attestation.json");
    expect(names).toContain("result.json");
    expect(names).toContain("http-calls.json");
    expect(names).toContain("screenshots/shot_1.png");
  });

  it("bundles console output and retained traces for a failed run", () => {
    const base = run();
    const withEvidence = run({
      traces: [
        {
          id: "trace_1",
          title: "reserves",
          titlePath: ["Reserve Stock", "reserves"],
          ordinal: 0,
          fileName: "trace.zip",
          contentType: "application/zip",
          byteSize: 3,
          sha256: null,
          capturedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      tests: [
        {
          ...base.tests[0]!,
          console: [
            {
              kind: "console",
              level: "error",
              text: "boom",
              location: null,
              stack: null,
              at: "2026-01-01T00:00:00.000Z",
            },
          ],
        },
      ],
    });
    const manifest = buildEvidenceManifest(withEvidence);
    const files = buildBundleFiles(withEvidence, manifest, [], [
      {
        id: "trace_1",
        fileName: "trace.zip",
        contentType: "application/zip",
        data: new Uint8Array([1, 2, 3]),
      },
    ]);
    const names = files.map((file) => file.name);

    expect(names).toContain("console.json");
    expect(names).toContain("traces/trace_1-trace.zip");
    expect(manifest.tests[0]!.console?.[0]!.text).toBe("boom");
    expect(manifest.traces?.[0]!.fileName).toBe("trace.zip");
  });
});

describe("sign-off policy", () => {
  it("passes a signed, pinned, passing run", () => {
    const result = evaluateSignoffPolicy(
      run({ evidenceSignature: "sig", evidenceKeyId: "test" }),
      true,
    );
    expect(result.passed).toBe(true);
    expect(result.checks.find((check) => check.id === "signed")?.ok).toBe(true);
  });

  it("fails a run with no evidence", () => {
    const result = evaluateSignoffPolicy(run({ evidenceDigest: null }), true);
    expect(result.passed).toBe(false);
    expect(result.checks.find((check) => check.id === "evidence")?.ok).toBe(false);
  });

  it("refuses unavailable and cancelled runs", () => {
    expect(validateSignoff(run({ status: "unavailable" }), { decision: "approved" }).ok).toBe(false);
    expect(validateSignoff(run({ status: "cancelled" }), { decision: "approved" }).ok).toBe(false);
  });

  it("requires an override note to approve a non-passing run", () => {
    const failed = run({ status: "failed" });
    expect(validateSignoff(failed, { decision: "approved" }).ok).toBe(false);
    expect(
      validateSignoff(failed, { decision: "approved", override: true }).ok,
    ).toBe(false);
    expect(
      validateSignoff(failed, { decision: "approved", override: true, comment: "known" }).ok,
    ).toBe(true);
  });

  it("allows rejecting a failing run without an override", () => {
    expect(validateSignoff(run({ status: "failed" }), { decision: "rejected" }).ok).toBe(true);
  });
});