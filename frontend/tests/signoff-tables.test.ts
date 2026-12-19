import { describe, expect, it } from "bun:test";

import type { Signoff } from "../src/lib/backend";
import { signoffRows, signoffSuiteChoices } from "../src/lib/signoff-tables";

const signoff = (overrides: Partial<Signoff> = {}): Signoff => ({
  id: "signoff_1",
  targetType: "run",
  targetId: "run_1",
  decision: "approved",
  reviewerSub: "user-1",
  reviewerName: "Dee",
  reviewerEmail: "dee@example.com",
  comment: null,
  evidenceDigest: "abcdef0123456789",
  policyResult: { passed: true, checks: [] },
  signature: "sig",
  keyId: "test",
  supersedesId: null,
  createdAt: "2026-03-01T08:30:00.000Z",
  suiteId: "suite_1",
  suiteKey: "demo",
  suiteName: "Demo",
  specId: "spec_1",
  specName: "Reserve Stock",
  ...overrides,
});

describe("sign-off rows", () => {
  it("shows the suite and spec the run belongs to", () => {
    const [row] = signoffRows([signoff()]);

    expect(row.suiteLabel).toBe("Demo");
    expect(row.suiteId).toBe("suite_1");
    expect(row.specLabel).toBe("Reserve Stock");
    expect(row.specId).toBe("spec_1");
    expect(row.runId).toBe("run_1");
  });

  it("falls back to the suite key when the suite name is missing", () => {
    expect(signoffRows([signoff({ suiteName: null })])[0].suiteLabel).toBe("demo");
  });

  it("labels a deleted spec instead of rendering a blank cell", () => {
    const [row] = signoffRows([signoff({ specName: null })]);

    expect(row.specLabel).toBe("Deleted spec");
  });

  it("uses an em dash when the target has no suite or spec", () => {
    const [row] = signoffRows([
      signoff({
        suiteId: null,
        suiteKey: null,
        suiteName: null,
        specId: null,
        specName: null,
      }),
    ]);

    expect(row.suiteLabel).toBe("—");
    expect(row.specLabel).toBe("—");
  });

  it("labels the decision and truncates the digest for the table", () => {
    const [row] = signoffRows([signoff({ decision: "needs_work" })]);

    expect(row.decisionLabel).toBe("Needs work");
    expect(row.digest).toBe("abcdef0123456789");
    expect(row.digestShort).toBe("abcdef012345…");
  });

  it("falls back through the reviewer name, sub and unknown", () => {
    expect(signoffRows([signoff()])[0].reviewer).toBe("Dee");
    expect(signoffRows([signoff({ reviewerName: null })])[0].reviewer).toBe(
      "user-1",
    );
    expect(
      signoffRows([signoff({ reviewerName: null, reviewerSub: null })])[0]
        .reviewer,
    ).toBe("Unknown");
  });

  it("formats the timestamp and handles a missing one", () => {
    expect(signoffRows([signoff()])[0].createdAtLabel).not.toBe("—");
    expect(signoffRows([signoff({ createdAt: "" })])[0].createdAtLabel).toBe(
      "—",
    );
  });
});

describe("sign-off suite filter", () => {
  it("offers one option per suite, sorted by label", () => {
    const rows = signoffRows([
      signoff(),
      signoff({ id: "signoff_2", suiteId: "suite_2", suiteKey: "api", suiteName: "API" }),
      signoff({ id: "signoff_3" }),
    ]);

    expect(signoffSuiteChoices(rows)).toEqual([
      { value: "API", label: "API" },
      { value: "Demo", label: "Demo" },
    ]);
  });

  it("skips sign-offs whose target has no suite", () => {
    const rows = signoffRows([
      signoff({ suiteId: null, suiteKey: null, suiteName: null }),
    ]);

    expect(signoffSuiteChoices(rows)).toEqual([]);
  });
});
