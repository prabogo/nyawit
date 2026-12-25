import type {
  HttpCall,
  Suite,
  Run,
  RunConsoleMessage,
  RunTest,
  RunTrace,
  Spec,
} from "@/lib/backend";
import { runTraceUrl, runTraceViewerUrl } from "@/lib/backend";
import {
  SUITE_FORM_FIELDS,
  describeHttpCall,
  formatBody,
  formatDuration,
  isProblemCall,
  runShowsScreenshots,
} from "@/lib/suite";
import { Card as UiCard, CardBody, CardHeader, CardTitle } from "./ui";
import { Combobox } from "./combobox";
import { Field, SelectInput, TextArea, TextInput } from "./management";
import { SubmitButton } from "./submit-button";
import {
  DEFAULT_STAGE,
  stageDescription,
  stageOptions,
} from "@/lib/stage";
import { EnvironmentEnvEditor } from "./environment-env-editor";
import { SuiteEnvironmentEditor } from "./suite-environment-editor";
import { DEFAULT_ENVIRONMENTS, type Environment } from "@/lib/environment";
import { EnvTable } from "./env-display";
import { SourceEditor } from "./source-editor";
import { RunTestStateBadge } from "./suite-badges";
import { ScreenshotGallery } from "./screenshots";


export function SuiteForm({
  action,
  suite,
  environments,
  redirectTo,
  submitLabel,
  layout = "stacked",
}: {
  action: (formData: FormData) => Promise<void>;
  suite?: Suite;
  environments?: readonly Environment[];
  redirectTo: string;
  submitLabel: string;
  layout?: "stacked" | "split";
}) {
  const split = layout === "split";
  const environmentOptions = environments ?? DEFAULT_ENVIRONMENTS;

  const fields = (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Key" hint="Unique short handle, e.g. my-suite.">
          <TextInput
            name="key"
            defaultValue={suite?.key}
            placeholder="Key"
            required
          />
        </Field>
        <Field label="Name" hint="Shown in the portal, e.g. My suite.">
          <TextInput
            name="name"
            defaultValue={suite?.name}
            placeholder="Name"
            required
          />
        </Field>
      </div>

      <Field
        label="Browser"
        hint="Optional, e.g. chromium. Defaults to the runner's."
      >
        <TextInput
          name="browser"
          defaultValue={suite?.browser}
          placeholder="Browser"
        />
      </Field>
    </>
  );

  const env = (
    <SuiteEnvironmentEditor
      suite={suite}
      environments={environmentOptions}
    />
  );

  const description = (
    <Field label="Description">
      <TextArea
        name="description"
        rows={split ? 8 : 3}
        defaultValue={suite?.description}
        placeholder="Optional notes."
      />
    </Field>
  );

  return (
    <form action={action} className="space-y-4">
      {suite ? <input type="hidden" name="suiteId" value={suite.id} /> : null}
      <input type="hidden" name="redirectTo" value={redirectTo} />

      {split ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
          <div className="space-y-4">
            {fields}
            {description}
          </div>
          <div>{env}</div>
        </div>
      ) : (
        <div className="space-y-4">
          {fields}
          {env}
          {description}
        </div>
      )}

      <SubmitButton>{submitLabel}</SubmitButton>
    </form>
  );
}

export function SpecForm({
  action,
  suites,
  spec,
  environments,
  defaultSuiteId,
  redirectTo,
  submitLabel,
}: {
  action: (formData: FormData) => Promise<void>;
  suites: readonly { id: string; key: string; name: string; baseUrl?: string | null }[];
  spec?: Spec;
  environments?: readonly Environment[];
  defaultSuiteId?: string | null;
  redirectTo: string;
  submitLabel: string;
}) {
  const environmentOptions = environments ?? DEFAULT_ENVIRONMENTS;
  const envDefault: Record<string, string> = { ...(spec?.env ?? {}) };
  const envByEnvironmentDefault: Record<string, Record<string, string>> = {};
  for (const environment of environmentOptions) {
    envByEnvironmentDefault[environment.key] = {
      ...(spec?.envByEnvironment?.[environment.key] ?? {}),
    };
  }

  return (
    <form action={action} className="space-y-4">
      {spec ? <input type="hidden" name="specId" value={spec.id} /> : null}
      <input type="hidden" name="redirectTo" value={redirectTo} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Suite" hint="Which suite this script belongs to.">
          <Combobox
            name="suiteId"
            options={suites.map((suite) => ({
              value: suite.id,
              label: `${suite.name} (${suite.key})`,
            }))}
            defaultValue={spec?.suiteId ?? defaultSuiteId ?? ""}
            required
            ariaLabel="Suite"
            searchPlaceholder="Search suites…"
          />
        </Field>

        <Field
          label="Name"
          hint="Used for the name and file path, e.g. My spec."
        >
          <TextInput
            name="name"
            defaultValue={spec?.name}
            placeholder="Spec name"
            required
          />
        </Field>
      </div>

      <Field
        label="Stage"
        hint={stageDescription(spec?.stage ?? DEFAULT_STAGE)}
      >
        <SelectInput
          name={SUITE_FORM_FIELDS.stage}
          options={stageOptions()}
          defaultValue={spec?.stage ?? DEFAULT_STAGE}
          searchPlaceholder="Search stages…"
        />
      </Field>

      <Field
        label="Source"
        hint="The full spec file. Its env values come from the spec env, over the suite env, under a flow env."
      >
        <SourceEditor
          name="content"
          label="Source"
          rows={20}
          defaultValue={spec?.content}
          placeholder="Spec source"
          info={
            <div className="space-y-1">
              <p>
                To use env values in your spec, import{" "}
                <code className="font-mono">env</code> from the fixture and call{" "}
                <code className="font-mono">env(&quot;KEY&quot;)</code>. Keys come from the
                spec env, over the suite env, under a flow env.
              </p>
              <pre className="overflow-x-auto rounded bg-info-100 px-2 py-1 font-mono text-[11px] leading-4 text-info-900 dark:bg-info-900/30 dark:text-info-100">
                {`import { test, expect, env } from "../qa/fixture"\n\nqa.goto(env("KEY")) // resolves the KEY for this run`}
              </pre>
              <p>
                To upload a file from the library, copy its ID from the Files page
                and pass it to <code className="font-mono">qa.uploadAsset</code>:
              </p>
              <pre className="overflow-x-auto rounded bg-info-100 px-2 py-1 font-mono text-[11px] leading-4 text-info-900 dark:bg-info-900/30 dark:text-info-100">
                {`await qa.uploadAsset('input[type="file"]', "asset_...")`}
              </pre>
            </div>
          }
        />
      </Field>

      <EnvironmentEnvEditor
        name={SUITE_FORM_FIELDS.specEnv}
        perEnvironmentName={SUITE_FORM_FIELDS.specEnvByEnvironmentPrefix.slice(0, -1)}
        environments={environmentOptions}
        label="Spec env"
        hint="Overrides the suite env for this spec. The suite base URL is used unless this spec sets BASE_URL. A flow env overrides both."
        defaultValue={envDefault}
        defaultByEnvironment={envByEnvironmentDefault}
        placeholderKey="KEY"
        placeholderValue="value"
        addLabel="Add override"
      />

      <Field label="Description">
        <TextArea
          name="description"
          rows={2}
          defaultValue={spec?.description}
          placeholder="Optional notes."
        />
      </Field>

      <SubmitButton>{submitLabel}</SubmitButton>
    </form>
  );
}

export function RunTestResult({
  test,
  runId,
  showScreenshots = true,
}: {
  test: RunTest;
  runId: string;
  showScreenshots?: boolean;
}) {
  const failing = test.state === "failed";

  return (
    <li
      className={`rounded-xl border p-4 ${
        failing
          ? "border-error-200 bg-error-50/60 dark:border-error-900/60 dark:bg-error-900/10"
          : "border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            {test.fullTitle ?? test.title}
          </p>
          {test.fullTitle && test.fullTitle !== test.title ? (
            <p className="mt-0.5 font-mono text-xs text-neutral-500 dark:text-neutral-400">
              {test.title}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <RunTestStateBadge state={test.state} />
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            {formatDuration(test.durationMs)}
          </span>
        </div>
      </div>

      {showScreenshots && test.screenshots && test.screenshots.length > 0 ? (
        <div className="mt-3">
          <ScreenshotGallery
            runId={runId}
            screenshots={test.screenshots}
            title="Visual evidence"
          />
        </div>
      ) : null}

      {test.console && test.console.length > 0 ? (
        <div className="mt-3">
          <ConsoleMessages messages={test.console} />
        </div>
      ) : null}

      {test.traces && test.traces.length > 0 ? (
        <div className="mt-3">
          <TraceList runId={runId} traces={test.traces} />
        </div>
      ) : null}

      {test.errorMessage ? (
        <pre className="mt-3 overflow-x-auto whitespace-pre-wrap rounded-lg bg-error-100/70 p-3 font-mono text-xs text-error-900 dark:bg-error-900/30 dark:text-error-200">
          {test.errorMessage}
        </pre>
      ) : null}

      {test.requests.length > 0 ? (
        <div className="mt-3 space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
            HTTP calls ({test.requests.length})
          </p>
          {test.requests.map((call, index) => (
            <HttpCall key={`${call.url}-${index}`} call={call} />
          ))}
        </div>
      ) : null}

      {test.errorStack ? (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-neutral-500 hover:underline dark:text-neutral-400">
            Stack trace
          </summary>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded-lg bg-neutral-100 p-3 font-mono text-xs text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
            {test.errorStack}
          </pre>
        </details>
      ) : null}
    </li>
  );
}

function headerEntries(
  headers: Record<string, string> | null | undefined,
): [string, string][] {
  if (!headers) {
    return [];
  }
  return Object.entries(headers).sort(([a], [b]) => a.localeCompare(b));
}

function HeaderList({
  label,
  headers,
}: {
  label: string;
  headers: Record<string, string> | null | undefined;
}) {
  const entries = headerEntries(headers);
  if (entries.length === 0) {
    return null;
  }

  return (
    <div>
      <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
        {label}
      </p>
      <dl className="mt-1 overflow-hidden rounded border border-neutral-200 bg-white text-xs dark:border-neutral-800 dark:bg-neutral-900">
        {entries.map(([name, value]) => (
          <div
            key={name}
            className="grid gap-1 px-2 py-1 sm:grid-cols-[minmax(8rem,14rem)_1fr] sm:gap-3"
          >
            <dt className="break-all font-mono text-neutral-500 dark:text-neutral-400">
              {name}
            </dt>
            <dd className="break-all font-mono text-neutral-800 dark:text-neutral-200">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const CONSOLE_TONE: Record<string, string> = {
  error: "bg-error-100 text-error-800 dark:bg-error-900/40 dark:text-error-200",
  warning: "bg-warning-100 text-warning-800 dark:bg-warning-900/40 dark:text-warning-200",
  info: "bg-primary-100 text-primary-800 dark:bg-primary-900/40 dark:text-primary-200",
  debug: "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300",
};

export function ConsoleMessages({ messages }: { messages: readonly RunConsoleMessage[] }) {
  return (
    <details className="rounded-lg border border-neutral-200 bg-neutral-50 p-2 dark:border-neutral-800 dark:bg-neutral-800/40">
      <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
        Console and page errors ({messages.length})
      </summary>
      <ul className="mt-2 space-y-2">
        {messages.map((message, index) => {
          const label = message.kind === "pageerror" ? "page error" : message.level;
          const tone =
            message.kind === "pageerror"
              ? CONSOLE_TONE.error
              : CONSOLE_TONE[message.level] ?? CONSOLE_TONE.debug;
          return (
            <li key={`${message.at ?? index}-${index}`} className="text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-medium ${tone}`}>
                  {label}
                </span>
                {message.location ? (
                  <span className="break-all font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                    {message.location}
                  </span>
                ) : null}
              </div>
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-white p-2 font-mono text-[11px] text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
                {message.text}
              </pre>
              {message.stack ? (
                <details className="mt-1">
                  <summary className="cursor-pointer text-[11px] text-neutral-500 hover:underline dark:text-neutral-400">
                    Stack
                  </summary>
                  <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded bg-white p-2 font-mono text-[11px] text-neutral-700 dark:bg-neutral-900 dark:text-neutral-300">
                    {message.stack}
                  </pre>
                </details>
              ) : null}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export function TraceList({
  runId,
  traces,
}: {
  runId: string;
  traces: readonly RunTrace[];
}) {
  return (
    <details className="rounded-lg border border-primary-200 bg-primary-50/60 p-2 dark:border-primary-900/60 dark:bg-primary-900/20">
      <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-primary-700 dark:text-primary-300">
        Playwright trace ({traces.length})
      </summary>
      <ul className="mt-2 space-y-2">
        {traces.map((trace) => (
          <li key={trace.id} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono text-neutral-700 dark:text-neutral-300">
              {trace.fileName}
            </span>
            <a
              href={runTraceViewerUrl(runId, trace.id)}
              target="_blank"
              rel="noreferrer"
              className="rounded bg-primary-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-primary-700"
            >
              Open embedded trace
            </a>
            <a
              href={runTraceUrl(runId, trace.id)}
              className="rounded border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              Download trace
            </a>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {trace.capturedAt
                ? new Date(trace.capturedAt).toLocaleString()
                : "captured at failure"}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function HttpCall({ call }: { call: HttpCall }) {
  const problem = isProblemCall(call);
  const requestBody = formatBody(call.requestBody);
  const responseBody = formatBody(call.responseBody);

  return (
    <details
      className={`rounded-lg border p-2 ${
        problem
          ? "border-error-200 bg-error-50 dark:border-error-900/60 dark:bg-error-900/10"
          : "border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-800/40"
      }`}
    >
      <summary className="cursor-pointer font-mono text-xs text-neutral-700 dark:text-neutral-300">
        {describeHttpCall(call)}
        {call.durationMs !== null ? (
          <span className="ml-2 text-neutral-500 dark:text-neutral-400">
            {formatDuration(call.durationMs)}
          </span>
        ) : null}
      </summary>

      <div className="mt-2 space-y-2">
        <p className="break-all font-mono text-xs text-neutral-600 dark:text-neutral-400">
          {call.url}
        </p>

        {call.error ? (
          <p className="text-xs text-error-700 dark:text-error-300">{call.error}</p>
        ) : null}

        <HeaderList label="Request headers" headers={call.requestHeaders} />

        {requestBody ? (
          <div>
            <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
              Request body
            </p>
            <pre className="mt-1 max-h-64 overflow-auto rounded bg-white p-2 font-mono text-xs text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
              {requestBody}
            </pre>
          </div>
        ) : null}

        <HeaderList label="Response headers" headers={call.responseHeaders} />

        {responseBody ? (
          <div>
            <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
              Response body
            </p>
            <pre className="mt-1 max-h-64 overflow-auto rounded bg-white p-2 font-mono text-xs text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
              {responseBody}
            </pre>
          </div>
        ) : null}
      </div>
    </details>
  );
}

export function RunReport({ run }: { run: Run }) {
  const showScreenshots = runShowsScreenshots(run);
  const allScreenshots = run.screenshots ?? [];
  const ownedScreenshotIds = new Set(
    run.tests.flatMap((test) =>
      (test.screenshots ?? []).map((shot) => shot.id),
    ),
  );
  const runLevelScreenshots = allScreenshots.filter(
    (shot) => !ownedScreenshotIds.has(shot.id),
  );
  const allTraces = run.traces ?? [];
  const ownedTraceIds = new Set(
    run.tests.flatMap((test) => (test.traces ?? []).map((trace) => trace.id)),
  );
  const runLevelTraces = allTraces.filter((trace) => !ownedTraceIds.has(trace.id));

  return (
    <div className="space-y-6">
      {run.error ? (
        <div className="rounded-2xl border border-warning-200 bg-warning-50 p-4 dark:border-warning-900/60 dark:bg-warning-900/20">
          <p className="text-sm font-medium text-warning-800 dark:text-warning-200">
            {run.status === "unavailable" ? "Nothing ran" : "The runner reported a problem"}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-warning-700 dark:text-warning-300">
            {run.error}
          </p>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Tests" value={String(run.totalTests)} />
        <Stat label="Passed" value={String(run.passedTests)} tone="ok" />
        <Stat label="Failed" value={String(run.failedTests)} tone="bad" />
        <Stat label="Duration" value={formatDuration(run.durationMs)} />
      </div>

      {showScreenshots && runLevelScreenshots.length > 0 ? (
        <ScreenshotGallery
          runId={run.id}
          screenshots={runLevelScreenshots}
          title="Run-level screenshots"
        />
      ) : null}

      {runLevelTraces.length > 0 ? (
        <TraceList runId={run.id} traces={runLevelTraces} />
      ) : null}

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          Test results
        </h2>
        {run.tests.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-neutral-300 bg-neutral-50 p-6 text-center text-sm text-neutral-600 dark:border-neutral-700 dark:bg-neutral-900/40 dark:text-neutral-400">
            No test result was recorded. The output below explains why.
          </p>
        ) : (
          <ul className="space-y-3">
            {run.tests.map((test) => (
              <RunTestResult
                key={test.id}
                test={test}
                runId={run.id}
                showScreenshots={showScreenshots}
              />
            ))}
          </ul>
        )}
      </section>

      {run.output ? (
        <details className="rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
          <summary className="cursor-pointer text-sm font-medium text-neutral-700 dark:text-neutral-300">
            Runner output
          </summary>
          <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-neutral-950 p-3 font-mono text-xs text-neutral-200">
            {run.output}
          </pre>
        </details>
      ) : null}

      <UiCard variant="filled">
        <CardHeader>
          <CardTitle className="text-sm font-medium text-neutral-600 dark:text-neutral-300">
            Run detail
          </CardTitle>
        </CardHeader>
        <CardBody className="space-y-1 text-xs text-neutral-500 dark:text-neutral-400">
          <p>
            Browser: <span className="font-mono">{run.browser ?? "runner default"}</span>
          </p>
          <p>
            Base URL: <span className="font-mono">{run.baseUrl ?? "not set"}</span>
          </p>
          <p>Exit code: {run.exitCode === null ? "—" : run.exitCode}</p>
          <p>Triggered by: {run.triggeredBy ?? "unknown"}</p>
          {Object.keys(run.env).length > 0 ? (
            <details className="pt-2">
              <summary className="cursor-pointer hover:underline">
                Env the run used ({Object.keys(run.env).length} keys)
              </summary>
              <div className="mt-2">
                <EnvTable env={run.env} />
              </div>
            </details>
          ) : null}
        </CardBody>
      </UiCard>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "ok" | "bad";
}) {
  const colour =
    tone === "ok"
      ? "text-success-700 dark:text-success-400"
      : tone === "bad"
        ? "text-error-700 dark:text-error-400"
        : "text-neutral-900 dark:text-neutral-100";

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
      <p className="text-xs uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
        {label}
      </p>
      <p className={`mt-1 text-2xl font-semibold ${colour}`}>{value}</p>
    </div>
  );
}

export function InlineActionForm({
  action,
  fields,
  label,
}: {
  action: (formData: FormData) => Promise<void>;
  fields: Record<string, string>;
  label: string;
}) {
  return (
    <form action={action}>
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <SubmitButton variant="outline">{label}</SubmitButton>
    </form>
  );
}
