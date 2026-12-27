import { describe, expect, it } from "bun:test";
import Link from "next/link";
import { renderToStaticMarkup } from "react-dom/server";

import { Button } from "../src/components/ui";
import { ErrorBanner } from "../src/components/management";
import { RunStatusBadge, RunTestStateBadge } from "../src/components/suite-badges";
import { RunSpecButton } from "../src/components/run-button";
import { RunReport, SuiteForm, SpecForm } from "../src/components/suites";
import { FlowStepStatusBadge, FlowStatusBadge } from "../src/components/flow-badges";
import { FlowRunReport } from "../src/components/flow-report";
import { ScreenshotGallery } from "../src/components/screenshots";
import { RunFlowButton } from "../src/components/flow-run-button";
import { FlowForm } from "../src/components/flows";
import { FlowStepEditor } from "../src/components/flow-step-editor";
import { RunMechanismDiagram } from "../src/components/dashboard-diagram";
import {
  ActivityChart,
  OutcomeBar,
  OutcomeLegend,
  RateDonut,
} from "../src/components/dashboard-charts";

describe("design system renders on the server", () => {
  it("renders the error banner only when there is a message", () => {
    expect(renderToStaticMarkup(<ErrorBanner message={null} />)).toBe("");
    expect(renderToStaticMarkup(<ErrorBanner message="Something broke" />)).toContain(
      "Something broke",
    );
  });

  it("renders the Spec status badges for every outcome shape", () => {
    const html = renderToStaticMarkup(
      <>
        <RunStatusBadge status="passed" />
        <RunStatusBadge status="failed" />
        <RunStatusBadge status="unavailable" />
        <RunTestStateBadge state="pending" />
        <RunTestStateBadge state="passed" />
      </>,
    );

    expect(html).toContain("Passed");
    expect(html).toContain("Failed");
    expect(html).toContain("No runner");
    expect(html).toContain("pending");
  });

  it("merges design-system Button asChild onto a router Link", () => {
    const html = renderToStaticMarkup(
      <Button asChild variant="outline">
        <Link href="/dashboard/suites">Suites</Link>
      </Button>,
    );

    expect(html).toContain('href="/dashboard/suites"');
    expect(html).toContain("Suites");
  });

  it("renders the run control idle, with the disabled reason instead of progress", () => {
    const html = renderToStaticMarkup(
      <RunSpecButton
        action={async () => {}}
        specId="s1"
        ready={false}
        reason="No runner is configured."
      />,
    );

    expect(html).toContain('name="specId"');
    expect(html).toContain('value="s1"');
    expect(html).toContain("Run spec");
    expect(html).toContain("No runner is configured.");
    expect(html).toContain('disabled=""');
    expect(html).not.toContain("run-progress");
  });

  it("keeps the run control enabled when readiness passes", () => {
    const html = renderToStaticMarkup(
      <RunSpecButton action={async () => {}} specId="s1" ready reason={null} />,
    );

    expect(html).not.toContain('disabled=""');
    expect(html).toContain("runner");
  });

  it("renders the live browser pane when a viewer is configured", () => {
    const html = renderToStaticMarkup(
      <RunSpecButton
        action={async () => {}}
        specId="s1"
        ready
        reason={null}
        liveViewUrl="http://localhost:6080/vnc.html?autoconnect=true"
      />,
    );

    expect(html).toContain("Live browser");
    expect(html).toContain("The browser appears here while a run is in flight.");
    expect(html).not.toContain("<iframe");
  });
});
describe("flow surface renders on the server", () => {
  const failedRun = {
    id: "run-1",
    flowId: "f1",
    flowKey: "checkout",
    flowName: "Checkout",
    status: "failed" as const,
    totalSteps: 3,
    passedSteps: 1,
    failedSteps: 1,
    skippedSteps: 1,
    durationMs: 12_000,
    failedStepName: "Assert total",
    error: "2. Assert total (Spec) failed: 1 of 3 tests failed — \"totals add up\".",
    triggeredBy: "user-1",
    startedAt: "2026-03-01T08:00:00.000Z",
    finishedAt: "2026-03-01T08:00:12.000Z",
    createdAt: "2026-03-01T08:00:00.000Z",
    env: { tenant_id: "t1" },
    metadata: {},
    steps: [
      {
        id: "s1",
        ordinal: 0,
        kind: "spec" as const,
        name: "Create the order",
        target: "demo · e2e/checkout/create.spec.ts",
        delaySeconds: 0,
        status: "passed" as const,
        durationMs: 8_000,
        error: null,
        suiteRunId: "cyrun-1",
      },
      {
        id: "s2",
        ordinal: 1,
        kind: "spec" as const,
        name: "Assert total",
        target: "demo · e2e/checkout/assert.spec.ts",
        delaySeconds: 2,
        status: "failed" as const,
        durationMs: 4_000,
        error: "1 of 3 tests failed — \"totals add up\".",
        suiteRunId: "cyrun-2",
      },
      {
        id: "s3",
        ordinal: 2,
        kind: "spec" as const,
        name: "Verify the row",
        target: "demo · e2e/checkout/verify.spec.ts",
        delaySeconds: 3,
        status: "skipped" as const,
        durationMs: null,
        error: "Not run: step 2 (Assert total) stopped the flow.",
        suiteRunId: null,
      },
    ],
  };

  it("renders every step in order, with the skipped one explained", () => {
    const html = renderToStaticMarkup(<FlowRunReport run={failedRun} />);

    expect(html).toContain("The flow failed");
    expect(html).toContain("2. Assert total (Spec) failed");

    const timeline = html.slice(html.indexOf(">Steps<"));
    expect(timeline.indexOf("Create the order")).toBeGreaterThanOrEqual(0);
    expect(timeline.indexOf("Create the order")).toBeLessThan(
      timeline.indexOf("Assert total"),
    );
    expect(timeline.indexOf("Assert total")).toBeLessThan(
      timeline.indexOf("Verify the row"),
    );

    expect(html).toContain("Not run: step 2 (Assert total) stopped the flow.");
    expect(html).toContain("Skipped");

    expect(html).toContain("/dashboard/runs/cyrun-1");
    expect(html).toContain("/dashboard/runs/cyrun-2");
  });

  it("shows the env the flow ran with, because it is what a step received", () => {
    const html = renderToStaticMarkup(<FlowRunReport run={failedRun} />);

    expect(html).toContain("Env the flow ran with");
    expect(html).toContain("tenant_id");
    expect(html).toContain("t1");
  });

  it("celebrates a fully green flow instead of rendering a failure block", () => {
    const html = renderToStaticMarkup(
      <FlowRunReport
        run={{
          ...failedRun,
          status: "passed",
          passedSteps: 3,
          failedSteps: 0,
          skippedSteps: 0,
          failedStepName: null,
          error: null,
          steps: failedRun.steps.map((step) => ({ ...step, status: "passed" as const, error: null })),
        }}
      />,
    );

    expect(html).toContain("Every step passed");
    expect(html).not.toContain("The flow failed");
  });

  it("explains an unavailable flow as a deployment fact, not a red build", () => {
    const html = renderToStaticMarkup(
      <FlowRunReport
        run={{
          ...failedRun,
          status: "unavailable",
          passedSteps: 0,
          failedSteps: 1,
          skippedSteps: 2,
          failedStepName: "Create the order",
          error:
            "1. Create the order (Spec) could not execute: No runner is configured.",
          steps: [
            {
              ...failedRun.steps[0]!,
              status: "unavailable" as const,
              error: "No runner is configured.",
            },
            { ...failedRun.steps[2]! },
          ],
        }}
      />,
    );

    expect(html).toContain("A step could not execute");
    expect(html).toContain("No runner is configured.");
  });

  it("shows a step's visual evidence on the flow result", () => {
    const html = renderToStaticMarkup(
      <FlowRunReport
        run={failedRun}
        stepRuns={{
          "cyrun-1": {
            id: "cyrun-1",
            screenshots: [
              {
                id: "flow-shot",
                phase: "after",
                command: null,
                title: null,
                titlePath: null,
                ordinal: 0,
                contentType: "image/png",
                width: 1280,
                height: 720,
                byteSize: 4,
                capturedAt: null,
              },
            ],
          } as never,
        }}
      />,
    );

    expect(html).toContain("Visual evidence (1)");
    expect(html).toContain("/dashboard/runs/cyrun-1/screenshots/flow-shot");
  });

  it("hides visual evidence for an API flow step", () => {
    const html = renderToStaticMarkup(
      <FlowRunReport
        run={failedRun}
        stepRuns={{
          "cyrun-1": {
            id: "cyrun-1",
            metadata: { specSurface: "api" },
            screenshots: [
              {
                id: "flow-shot",
                phase: "after",
                command: null,
                title: null,
                titlePath: null,
                ordinal: 0,
                contentType: "image/png",
                width: 1280,
                height: 720,
                byteSize: 4,
                capturedAt: null,
              },
            ],
          } as never,
        }}
      />,
    );

    expect(html).not.toContain("Visual evidence");
    expect(html).not.toContain("/dashboard/runs/cyrun-1/screenshots/flow-shot");
  });

  it("shows console and trace evidence for a flow step", () => {
    const html = renderToStaticMarkup(
      <FlowRunReport
        run={failedRun}
        stepRuns={{
          "cyrun-1": {
            id: "cyrun-1",
            screenshots: [],
            traces: [
              {
                id: "trace-1",
                title: "creates the order",
                titlePath: ["Order", "creates the order"],
                ordinal: 0,
                fileName: "trace.zip",
                contentType: "application/zip",
                byteSize: 3,
                capturedAt: null,
              },
            ],
            tests: [
              {
                console: [
                  {
                    kind: "pageerror",
                    level: "error",
                    text: "boom",
                    location: null,
                    stack: null,
                    at: null,
                  },
                ],
                traces: [],
              },
            ],
          } as never,
        }}
      />,
    );

    expect(html).toContain("Console and page errors (1)");
    expect(html).toContain("boom");
    expect(html).toContain("Playwright trace (1)");
    expect(html).toContain("/dashboard/runs/cyrun-1/traces/trace-1/viewer");
  });

  it("badges a flow status without pulling the report into the client bundle", () => {
    expect(renderToStaticMarkup(<FlowStatusBadge status="passed" />)).toContain(
      "Passed",
    );
    expect(
      renderToStaticMarkup(<FlowStepStatusBadge status="skipped" />),
    ).toContain("Skipped");
    expect(
      renderToStaticMarkup(<FlowStepStatusBadge status="unavailable" />),
    ).toContain("Not executable");
    expect(
      renderToStaticMarkup(<FlowStepStatusBadge status="cancelled" />),
    ).toContain("Cancelled");
    expect(renderToStaticMarkup(<FlowStatusBadge status="cancelled" />)).toContain(
      "Cancelled",
    );
  });

  it("greys the run button and names the reason when the flow is not runnable", () => {
    const html = renderToStaticMarkup(
      <RunFlowButton
        action={async () => undefined}
        flowId="f1"
        ready={false}
        reason="This flow has no steps, so there is nothing to run. Add one first."
        stepCount={0}
      />,
    );

    expect(html).toContain("Run flow");
    expect(html).toContain("has no steps");
    expect(html).toContain('disabled=""');
  });

  it("renders the flow form with its step editor and env field", () => {
    const html = renderToStaticMarkup(
      <FlowForm
        action={async () => undefined}
        candidates={{
          suites: [{ id: "suite1", key: "demo", name: "Demo", specCount: 1 }],
          specs: [
            {
              id: "cy1",
              suiteId: "suite1",
              name: "Reserve Stock",
              target: "demo · e2e/x.spec.ts",
            },
          ],
        }}
        redirectTo="/dashboard/flows/new"
        submitLabel="Create flow"
      />,
    );

    expect(html).toContain("Flow env");
    expect(html).toContain("Steps");
    expect(html).toContain("Create flow");
    expect(html).toContain("Wins over");
    expect(html).toContain("Delay before step");
    expect(html).toContain('name="stepDelaySeconds"');
    expect(html).not.toContain('name="delaySeconds"');
    expect(html).toContain("Stage");
    expect(html).toContain('name="stage"');
  });

  it("submits the suite, spec and delay fields on every step row", () => {
    const html = renderToStaticMarkup(
      <FlowStepEditor
        candidates={{
          suites: [{ id: "suite1", key: "demo", name: "Demo", specCount: 1 }],
          specs: [
            {
              id: "cy1",
              suiteId: "suite1",
              name: "Reserve Stock",
              target: "demo · e2e/x.spec.ts",
            },
          ],
        }}
        initialSteps={[
          {
            kind: "spec",
            suiteId: "suite1",
            specId: "cy1",
            nameOverride: null,
            delaySeconds: 0,
          },
          {
            kind: "spec",
            suiteId: null,
            specId: null,
            nameOverride: null,
            delaySeconds: 2,
          },
        ]}
      />,
    );

    const count = (field: string) =>
      html.split(`name="${field}"`).length - 1;
    expect(count("stepKind")).toBe(2);
    expect(count("stepSuiteId")).toBe(2);
    expect(count("stepSpecId")).toBe(2);
    expect(count("stepDelaySeconds")).toBe(2);
    expect(count("stepDatabaseSpecId")).toBe(0);

    expect(html).toContain('name="stepSuiteId" value="suite1"');
    expect(html).toContain('name="stepSpecId" value="cy1"');
    expect(html).toContain('name="stepSpecId" value=""');
    expect(html).toContain('aria-label="Step 1 suite"');
    expect(html).toContain('aria-label="Step 1 spec"');
    expect(html).not.toContain('aria-label="Step 2 spec"');
  });

  it("renders the step controls at the large scale", () => {
    const html = renderToStaticMarkup(
      <FlowStepEditor
        candidates={{
          suites: [{ id: "suite1", key: "demo", name: "Demo", specCount: 1 }],
          specs: [
            {
              id: "cy1",
              suiteId: "suite1",
              name: "Reserve Stock",
              target: "demo · e2e/x.spec.ts",
            },
          ],
        }}
        initialSteps={[
          {
            kind: "spec",
            suiteId: "suite1",
            specId: "cy1",
            nameOverride: null,
            delaySeconds: 1,
          },
        ]}
      />,
    );

    expect(html).toContain('class="min-w-0 flex-1"');
    expect(html).toContain("h-11 px-3 text-[15px]");
    expect(html).toContain("h-11 px-4");
    expect(html).not.toContain("max-w-sm flex-1 text-sm");
  });
});

describe("env editor inside the management forms", () => {
  it("posts the suite env under `env`, one row per variable", () => {
    const html = renderToStaticMarkup(
      <SuiteForm
        action={async () => {}}
        redirectTo="/dashboard/suites/new"
        submitLabel="Create suite"
        suite={{
          id: "p1",
          key: "demo",
          name: "Demo",
          baseUrl: null,
          env: { url_demo: "https://x", tenant_id: "t1" },
          browser: null,
          specPattern: "e2e/**/*.spec.ts",
          description: null,
          metadata: {},
          specCount: 0,
          createdAt: null,
          updatedAt: null,
        }}
      />,
    );

    expect(html).toContain('name="env"');
    expect(html).toContain("url_demo=https://x");
    expect(html).toContain("tenant_id=t1");
    expect(html).toContain('aria-label="Suite env key 1"');
    expect(html).toContain('aria-label="Suite env value 1"');
  });

  it("shares one environment selector across the suite base URL and env", () => {
    const html = renderToStaticMarkup(
      <SuiteForm
        action={async () => {}}
        redirectTo="/dashboard/suites/new"
        submitLabel="Create suite"
        suite={{
          id: "p1",
          key: "demo",
          name: "Demo",
          baseUrl: "https://dev.example.com",
          baseUrlByEnvironment: { staging: "https://staging.example.com" },
          env: { tenant_id: "t1" },
          envByEnvironment: { staging: { tenant_id: "staging" } },
          browser: null,
          specPattern: "e2e/**/*.spec.ts",
          description: null,
          metadata: {},
          specCount: 0,
          createdAt: null,
          updatedAt: null,
        }}
      />,
    );

    expect(html.match(/role="tablist"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Suite environment"');
    expect(html).toContain("Base URL · Dev");
    expect(html).toContain('name="baseUrl"');
    expect(html).toContain('name="baseUrlByEnvironment.staging"');
    expect(html).toContain('name="env"');
    expect(html).toContain('name="envByEnvironment.staging"');
    expect(html).not.toContain('aria-label="Base URL environment"');
  });

  it("posts a Spec's overrides under `specEnv`, not `env`", () => {
    const html = renderToStaticMarkup(
      <SpecForm
        action={async () => {}}
        suites={[
          {
            id: "p1",
            key: "demo",
            name: "Demo",
            baseUrl: "https://demo.example.com",
          },
        ]}
        redirectTo="/dashboard/specs/builder"
        submitLabel="Save spec"
      />,
    );

    expect(html).toContain('name="specEnv"');
    expect(html).not.toContain('name="env"');
    expect(html).not.toContain('name="path"');
    expect(html).not.toContain("BASE_URL=");
    expect(html).toContain("Stage");
    expect(html).toContain('name="stage"');
  });

  it("posts a flow's env and keeps the step editor", () => {
    const html = renderToStaticMarkup(
      <FlowForm
        action={async () => {}}
        candidates={{ suites: [], specs: [] }}
        redirectTo="/dashboard/flows/new"
        submitLabel="Create flow"
        flow={{
          id: "f1",
          key: "checkout",
          name: "Checkout",
          description: null,
          env: { ORDER_NO: "PO-{{RANDTIME}}" },
          steps: [],
          stepCount: 0,
          lastStatus: null,
          lastRunAt: null,
          metadata: {},
          createdBy: null,
          updatedBy: null,
          createdAt: null,
          updatedAt: null,
        }}
      />,
    );

    expect(html).toContain('name="env"');
    expect(html).toContain("ORDER_NO=PO-{{RANDTIME}}");
    expect(html).toContain("{{RANDTIME}}");
    expect(html).toContain("Add step");
  });
});

describe("dashboard figures render on the server", () => {
  const counts = {
    total: 12,
    passed: 9,
    failed: 2,
    errored: 0,
    notExecuted: 1,
    inFlight: 0,
    decided: 11,
  };

  it("draws the run mechanism with its four tiers of labels", () => {
    const html = renderToStaticMarkup(<RunMechanismDiagram />);

    expect(html).toContain("Suite");
    expect(html).toContain(".spec.ts spec");
    expect(html).toContain("Flow");
    expect(html).toContain("Run");
    expect(html).toContain("Flow run");

    expect(html).toContain("Suite env");
    expect(html).toContain("Spec env");
    expect(html).toContain("Flow env");

    expect(html).toContain("Press Run");
    expect(html).toContain("Record");

    expect(html).toContain("<title");
    expect(html).toContain("How suites, specs, flows and runs fit together");
  });

  it("draws an outcome bar with one segment per non-empty bucket", () => {
    const html = renderToStaticMarkup(<OutcomeBar counts={counts} />);

    expect(html.split("<rect").length - 1).toBe(3);
    expect(html).toContain("fill-success-500");
    expect(html).toContain("fill-error-500");
    expect(html).toContain("fill-neutral-300");
  });

  it("labels an empty surface instead of drawing a zero-width bar", () => {
    const html = renderToStaticMarkup(
      <OutcomeBar
        counts={{ ...counts, total: 0, passed: 0, failed: 0, notExecuted: 0, decided: 0 }}
        emptyLabel="Nothing has run yet"
      />,
    );

    expect(html).toContain("Nothing has run yet");
    expect(html).not.toContain("<svg");
  });

  it("writes the counts as words, not only as colour", () => {
    const html = renderToStaticMarkup(<OutcomeLegend counts={counts} />);

    expect(html).toContain("passed");
    expect(html).toContain("failed");
    expect(html).toContain("not executed");
  });

  it("leaves the donut track empty when no run has a verdict", () => {
    const withoutRate = renderToStaticMarkup(<RateDonut rate={null} />);
    const withRate = renderToStaticMarkup(<RateDonut rate={0.75} tone="warn" />);

    expect(withoutRate.split("<circle").length - 1).toBe(1);
    expect(withRate.split("<circle").length - 1).toBe(2);
    expect(withRate).toContain("stroke-warning-500");
  });

  it("gives every activity day a label, including the quiet ones", () => {
    const days = [
      { label: "03/13", counts: { ...counts, total: 0, passed: 0, failed: 0, notExecuted: 0, decided: 0 } },
      { label: "03/14", counts },
      { label: "03/15", counts: { ...counts, total: 1, passed: 1, failed: 0, notExecuted: 0, decided: 1 } },
    ];

    const html = renderToStaticMarkup(<ActivityChart days={days} />);

    expect(html).toContain("03/13");
    expect(html).toContain("03/14");
    expect(html).toContain("03/15");
    expect(html).toContain("Runs per day over the last 3 days");
  });
});

describe("run report evidence", () => {
  const shot = {
    id: "shot-1",
    phase: "step" as const,
    command: "click",
    title: "proceeds to checkout",
    titlePath: ["Checkout", "proceeds to checkout"],
    ordinal: 0,
    contentType: "image/png",
    width: 1280,
    height: 720,
    byteSize: 4,
    capturedAt: "2026-01-01T00:00:00.000Z",
  };

  function renderRun(metadata: Record<string, unknown>): string {
    return renderToStaticMarkup(
      <RunReport
        run={{
          id: "run-1",
          specId: "spec-1",
          specName: "Reserve Stock",
          specPath: "e2e/ReserveStock.spec.ts",
          suiteId: "suite-1",
          suiteKey: "demo",
          status: "passed",
          browser: "chromium",
          totalTests: 1,
          passedTests: 1,
          failedTests: 0,
          pendingTests: 0,
          durationMs: 20,
          failedTestName: null,
          triggeredBy: null,
          startedAt: null,
          finishedAt: null,
          createdAt: null,
          baseUrl: "https://x.example.com",
          env: {},
          exitCode: 0,
          error: null,
          output: null,
          metadata,
          screenshots: [{ ...shot, id: "run-shot" }],
          tests: [
            {
              id: "test-1",
              ordinal: 0,
              title: "Reserves stock",
              fullTitle: "Reserve Stock › Reserves stock",
              state: "passed",
              durationMs: 20,
              errorMessage: null,
              errorStack: null,
              screenshots: [shot],
              console: [
                {
                  kind: "console",
                  level: "log",
                  text: "console evidence",
                  location: null,
                  stack: null,
                  at: null,
                },
              ],
              traces: [
                {
                  id: "trace-1",
                  title: "Reserves stock",
                  titlePath: ["Reserve Stock", "Reserves stock"],
                  ordinal: 0,
                  fileName: "trace.zip",
                  contentType: "application/zip",
                  byteSize: 3,
                  capturedAt: null,
                },
              ],
              requests: [
                {
                  method: "POST",
                  url: "https://x.example.com/v3/reserve-stock",
                  status: 200,
                  durationMs: 12,
                  requestHeaders: null,
                  responseHeaders: null,
                  requestBody: null,
                  responseBody: null,
                  error: null,
                },
              ],
            },
          ],
        }}
      />,
    );
  }

  it("hides screenshots for API and GraphQL runs but keeps other evidence", () => {
    for (const surface of ["api", "graphql"]) {
      const html = renderRun({ specSurface: surface });

      expect(html).not.toContain("Run-level screenshots");
      expect(html).not.toContain("Visual evidence");
      expect(html).not.toContain("/screenshots/shot-1");
      expect(html).not.toContain("/screenshots/run-shot");
      expect(html).toContain("HTTP calls (1)");
      expect(html).toContain("Console and page errors (1)");
      expect(html).toContain("console evidence");
      expect(html).toContain("Playwright trace (1)");
    }
  });

  it("shows screenshots for UI and custom runs", () => {
    for (const metadata of [{ specSurface: "ui" }, {}]) {
      const html = renderRun(metadata);

      expect(html).toContain("Run-level screenshots");
      expect(html).toContain("Visual evidence");
      expect(html).toContain("/screenshots/shot-1");
      expect(html).toContain("/screenshots/run-shot");
    }
  });

  it("shows the request and response headers of every API call", () => {
    const html = renderToStaticMarkup(
      <RunReport
        run={{
          id: "run-1",
          specId: "spec-1",
          specName: "Reserve Stock",
          specPath: "e2e/ReserveStock.spec.ts",
          suiteId: "suite-1",
          suiteKey: "demo",
          status: "failed",
          browser: "chromium",
          totalTests: 1,
          passedTests: 0,
          failedTests: 1,
          pendingTests: 0,
          durationMs: 20,
          failedTestName: "Reserves stock",
          triggeredBy: null,
          startedAt: null,
          finishedAt: null,
          createdAt: null,
          baseUrl: "https://x.example.com",
          env: {},
          exitCode: 1,
          error: null,
          output: null,
          metadata: {},
          screenshots: [],
          tests: [
            {
              id: "test-1",
              ordinal: 0,
              title: "Reserves stock",
              fullTitle: "Reserve Stock › Reserves stock",
              state: "failed",
              durationMs: 20,
              errorMessage: "expected 200, got 500",
              errorStack: null,
              screenshots: [],
              requests: [
                {
                  method: "POST",
                  url: "https://x.example.com/v3/reserve-stock",
                  status: 500,
                  durationMs: 12,
                  requestHeaders: {
                    authorization: "Bearer token",
                    "content-type": "application/json",
                  },
                  responseHeaders: { "content-type": "application/json" },
                  requestBody: '{"sku":"abc"}',
                  responseBody: '{"error":"boom"}',
                  error: null,
                },
              ],
            },
          ],
        }}
      />,
    );

    expect(html).toContain("Request headers");
    expect(html).toContain("authorization");
    expect(html).toContain("Bearer token");
    expect(html).toContain("Response headers");
    expect(html).toContain("content-type");
    expect(html).toContain("Request body");
    expect(html).toContain("Response body");
  });
});

describe("screenshot evidence", () => {
  const shot = {
    id: "shot1",
    phase: "step" as const,
    command: "click",
    title: "proceeds to checkout",
    titlePath: ["Checkout", "proceeds to checkout"],
    ordinal: 0,
    contentType: "image/png",
    width: 1280,
    height: 720,
    byteSize: 4,
    capturedAt: "2026-01-01T00:00:00.000Z",
  };

  it("renders a lazy image that opens the full screenshot", () => {
    const html = renderToStaticMarkup(
      <ScreenshotGallery runId="run-1" screenshots={[shot]} />,
    );

    expect(html).toContain("Screenshots (1)");
    expect(html).toContain("After click");
    expect(html).toContain("/dashboard/runs/run-1/screenshots/shot1");
    expect(html).toContain('loading="lazy"');
  });

  it("labels multiple screenshots for in-page viewer navigation", () => {
    const second = {
      ...shot,
      id: "shot2",
      phase: "failure" as const,
      command: null,
      ordinal: 1,
    };
    const html = renderToStaticMarkup(
      <ScreenshotGallery runId="run-1" screenshots={[shot, second]} />,
    );

    expect(html).toContain("Screenshots (2)");
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain("1/2");
    expect(html).toContain("2/2");
    expect(html).toContain("At the failure");
  });

  it("renders nothing when a run captured no screenshots", () => {
    expect(
      renderToStaticMarkup(<ScreenshotGallery runId="run-1" screenshots={[]} />),
    ).toBe("");
  });
});
