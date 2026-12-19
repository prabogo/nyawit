"use client";

import { useState, type ReactNode } from "react";

import {
  ASSERTION_OPS,
  BUILDER_TYPES,
  HTTP_METHODS,
  MAX_SCENARIO_DELAY_SECONDS,
  SCENARIO_ACTIONS,
  SELECTOR_STRATEGIES,
  buildBlueprintTest,
  emptyBuilderState,
  emptyScenarioRow,
  type AssertionRow,
  type BuilderState,
  type BuilderType,
  type HeaderRow,
  type ScenarioRow,
} from "@/lib/spec-blueprint";
import { Button, Input, Textarea } from "./ui";
import { Combobox } from "./combobox";
import { Field } from "./management";
import { SubmitButton } from "./submit-button";
import { EnvEditor } from "./env-editor";


const SELECTOR_ACTIONS = new Set([
  "click",
  "dblclick",
  "hover",
  "fill",
  "press",
  "select",
  "check",
  "uncheck",
  "uploadFile",
  "dragTo",
  "expectVisible",
  "expectValue",
  "expectChecked",
  "expectCount",
]);

const VALUE_ACTIONS = new Set([
  "goto",
  "fill",
  "press",
  "select",
  "expectValue",
  "expectCount",
  "expectUrl",
  "expectTitle",
]);

const EXPECTATION_ACTIONS = new Set([
  "expectVisible",
  "expectText",
  "expectValue",
  "expectChecked",
  "expectUrl",
  "expectTitle",
]);

function actionLabel(value: string): string {
  return SCENARIO_ACTIONS.find((entry) => entry.value === value)?.label ?? value;
}

function valueLabel(action: string): string {
  switch (action) {
    case "goto":
      return "URL or path";
    case "press":
      return "Key";
    case "select":
      return "Option value";
    case "expectValue":
      return "Expected value";
    case "expectCount":
      return "Expected count";
    case "expectUrl":
      return "URL contains";
    case "expectTitle":
      return "Title contains";
    default:
      return "Value";
  }
}

export function BlueprintForm({
  action,
  suites,
  assets,
  defaultSuiteId,
  redirectTo,
  submitLabel,
  specId,
  initialName,
  initialScenario,
  initialEnv,
}: {
  action: (formData: FormData) => Promise<void>;
  suites: readonly { id: string; key: string; name: string; baseUrl?: string | null }[];
  assets?: readonly { id: string; name: string; fileName: string }[];
  defaultSuiteId?: string | null;
  redirectTo: string;
  submitLabel: string;
  specId?: string;
  initialName?: string;
  initialScenario?: readonly ScenarioRow[];
  initialEnv?: Record<string, string>;
}) {
  const envDefault: Record<string, string> = { ...(initialEnv ?? {}) };

  const [type, setType] = useState<BuilderType>("ui-scenario");
  const [name, setName] = useState(initialName ?? "");
  const [state, setState] = useState<BuilderState>(() => {
    const base = emptyBuilderState();
    return initialScenario && initialScenario.length > 0
      ? { ...base, scenario: { steps: [...initialScenario] } }
      : base;
  });

  const test = buildBlueprintTest(type, state);

  const patch = <K extends keyof BuilderState>(key: K, value: Partial<BuilderState[K]>) =>
    setState((current) => ({ ...current, [key]: { ...current[key], ...value } }));

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="redirectTo" value={redirectTo} />
      {specId ? <input type="hidden" name="specId" value={specId} /> : null}
      <input type="hidden" name="test" value={JSON.stringify(test)} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Suite" hint="Which suite this spec belongs to.">
          <Combobox
            name="suiteId"
            options={suites.map((suite) => ({
              value: suite.id,
              label: `${suite.name} (${suite.key})`,
            }))}
            defaultValue={defaultSuiteId ?? ""}
            disabled={Boolean(specId)}
            required
            ariaLabel="Suite"
            searchPlaceholder="Search suites…"
          />
        </Field>

        <Field
          label="Name"
          hint="Used for the name, file path and test title, e.g. My spec."
        >
          <ControlledInput
            name="name"
            value={name}
            onChange={setName}
            placeholder="Spec name"
            required
          />
        </Field>
      </div>

      <Field
        label="Type"
        hint="A recorded UI scenario generates Playwright automatically."
      >
        <Combobox
          options={BUILDER_TYPES}
          value={type}
          onChange={(next) => setType(next as BuilderType)}
          ariaLabel="Test type"
          searchPlaceholder="Search types…"
        />
      </Field>

      {type === "api" ? (
        <ApiSection state={state.api} onPatch={(value) => patch("api", value)} />
      ) : null}
      {type === "graphql" ? (
        <GraphqlSection state={state.graphql} onPatch={(value) => patch("graphql", value)} />
      ) : null}
      {type === "ui-scenario" ? (
        <ScenarioSection
          state={state.scenario}
          assets={assets ?? []}
          onPatch={(value) => patch("scenario", value)}
        />
      ) : null}

      {specId ? (
        <EnvEditor
          name="specEnv"
          label="Spec env"
          hint="The suite base URL is used unless this spec sets BASE_URL."
          defaultValue={envDefault}
          placeholderKey="KEY"
          placeholderValue="value"
          addLabel="Add variable"
        />
      ) : null}

      <Field label="Description">
        <ControlledTextarea name="description" rows={2} placeholder="Optional notes." />
      </Field>

      <SubmitButton pendingLabel="Saving…">{submitLabel}</SubmitButton>
    </form>
  );
}

function ControlledInput({
  name,
  value,
  defaultValue,
  onChange,
  placeholder,
  required,
}: {
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <Input
      className="mt-1.5"
      name={name}
      value={value}
      defaultValue={defaultValue}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      placeholder={placeholder}
      required={required}
    />
  );
}

function ControlledTextarea({
  name,
  value,
  defaultValue,
  onChange,
  placeholder,
  rows,
}: {
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  rows?: number;
}) {
  return (
    <Textarea
      className="mt-1.5 font-mono text-xs"
      name={name}
      value={value}
      defaultValue={defaultValue}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      placeholder={placeholder}
      rows={rows ?? 4}
    />
  );
}

function Section({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-4 rounded-xl border border-neutral-200 p-4 dark:border-neutral-800">
      {children}
    </div>
  );
}

function RowGroup({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
        {label}
      </p>
      {hint ? (
        <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{hint}</p>
      ) : null}
      <div className="mt-2 space-y-2">{children}</div>
    </div>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick}>
      {label}
    </Button>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label={label}
      title="Remove this row"
      onClick={onClick}
    >
      ✕
    </Button>
  );
}

function ApiSection({
  state,
  onPatch,
}: {
  state: BuilderState["api"];
  onPatch: (patch: Partial<BuilderState["api"]>) => void;
}) {
  const patchHeader = (index: number, patch: Partial<HeaderRow>) =>
    onPatch({
      headers: state.headers.map((row, at) => (at === index ? { ...row, ...patch } : row)),
    });
  const patchAssertion = (index: number, patch: Partial<AssertionRow>) =>
    onPatch({
      assertions: state.assertions.map((row, at) => (at === index ? { ...row, ...patch } : row)),
    });

  return (
    <Section>
      <div className="grid gap-3 sm:grid-cols-[8rem_1fr_8rem]">
        <Field label="Method">
          <Combobox
            options={HTTP_METHODS.map((method) => ({ value: method, label: method }))}
            value={state.method}
            onChange={(next) => onPatch({ method: next })}
            ariaLabel="HTTP method"
            searchPlaceholder="Search methods…"
          />
        </Field>
        <Field
          label="URL"
          hint="Use $KEY to read an env value, e.g. /api/orders/$tenant_id."
        >
          <ControlledInput
            placeholder="URL"
            value={state.url}
            onChange={(url) => onPatch({ url })}
          />
        </Field>
        <Field label="Status" hint="Blank accepts any 2xx.">
          <ControlledInput
            placeholder="Status"
            value={state.expectedStatus}
            onChange={(expectedStatus) => onPatch({ expectedStatus })}
          />
        </Field>
      </div>

      <RowGroup
        label="Headers"
        hint="A name and value pair, e.g. authorization: Bearer $token_app."
      >
        {state.headers.map((row, index) => (
          <Row key={index}>
            <Input
              aria-label={`Header name ${index + 1}`}
              placeholder="Header name"
              value={row.name}
              onChange={(event) => patchHeader(index, { name: event.target.value })}
              size="sm"
              className="min-w-0 flex-1"
            />
            <Input
              aria-label={`Header value ${index + 1}`}
              placeholder="Header value"
              value={row.value}
              onChange={(event) => patchHeader(index, { value: event.target.value })}
              size="sm"
              className="min-w-0 flex-[2]"
            />
            <RemoveButton
              label={`Remove header ${index + 1}`}
              onClick={() => onPatch({ headers: state.headers.filter((_, at) => at !== index) })}
            />
          </Row>
        ))}
        <AddButton
          label="Add header"
          onClick={() => onPatch({ headers: [...state.headers, { name: "", value: "" }] })}
        />
      </RowGroup>

      <Field
        label="Body"
        hint={'Optional JSON, e.g. { "name": "acme" }. Use $KEY inside a string value.'}
      >
        <ControlledTextarea
          placeholder="JSON"
          value={state.body}
          onChange={(body) => onPatch({ body })}
        />
      </Field>

      <AssertionRows
        rows={state.assertions}
        onAdd={() => onPatch({ assertions: [...state.assertions, { path: "", op: "eq", value: "" }] })}
        onPatch={patchAssertion}
        onRemove={(index) =>
          onPatch({ assertions: state.assertions.filter((_, at) => at !== index) })
        }
      />
    </Section>
  );
}

function GraphqlSection({
  state,
  onPatch,
}: {
  state: BuilderState["graphql"];
  onPatch: (patch: Partial<BuilderState["graphql"]>) => void;
}) {
  const patchAssertion = (index: number, patch: Partial<AssertionRow>) =>
    onPatch({
      assertions: state.assertions.map((row, at) => (at === index ? { ...row, ...patch } : row)),
    });

  return (
    <Section>
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <Field
          label="Endpoint"
          hint="Use $KEY to read an env value, e.g. /graphql."
        >
          <ControlledInput
            placeholder="Endpoint"
            value={state.url}
            onChange={(url) => onPatch({ url })}
          />
        </Field>
        <Field label="Status" hint="Blank accepts any 2xx.">
          <ControlledInput
            placeholder="Status"
            value={state.expectedStatus}
            onChange={(expectedStatus) => onPatch({ expectedStatus })}
          />
        </Field>
      </div>

      <Field
        label="Query"
        hint={'Variables carry the dynamic values, e.g. query ($id: ID!) { tenant(id: $id) { id } }.'}
      >
        <ControlledTextarea
          rows={6}
          placeholder="GraphQL query"
          value={state.query}
          onChange={(query) => onPatch({ query })}
        />
      </Field>

      <Field
        label="Variables"
        hint={'Optional JSON, e.g. { "id": "$tenant_id" }. Use $KEY inside a string value.'}
      >
        <ControlledTextarea
          rows={3}
          placeholder="JSON"
          value={state.variables}
          onChange={(variables) => onPatch({ variables })}
        />
      </Field>

      <AssertionRows
        rows={state.assertions}
        onAdd={() => onPatch({ assertions: [...state.assertions, { path: "", op: "eq", value: "" }] })}
        onPatch={patchAssertion}
        onRemove={(index) =>
          onPatch({ assertions: state.assertions.filter((_, at) => at !== index) })
        }
      />
    </Section>
  );
}

function AssertionRows({
  rows,
  onAdd,
  onPatch,
  onRemove,
}: {
  rows: readonly AssertionRow[];
  onAdd: () => void;
  onPatch: (index: number, patch: Partial<AssertionRow>) => void;
  onRemove: (index: number) => void;
}) {
  return (
    <RowGroup label="Assertions" hint="Path is a JSON path, e.g. body.data.id.">
      {rows.map((row, index) => (
        <Row key={index}>
          <Input
            aria-label={`Assertion path ${index + 1}`}
            placeholder="JSON path"
            value={row.path}
            onChange={(event) => onPatch(index, { path: event.target.value })}
            size="sm"
            className="min-w-0 flex-1"
          />
          <Combobox
            options={ASSERTION_OPS}
            value={row.op}
            onChange={(next) => onPatch(index, { op: next })}
            ariaLabel={`Assertion operator ${index + 1}`}
            searchPlaceholder="Search operators…"
            size="sm"
          />
          <Input
            aria-label={`Assertion value ${index + 1}`}
            placeholder="Value"
            value={row.value}
            onChange={(event) => onPatch(index, { value: event.target.value })}
            size="sm"
            className="min-w-0 flex-1"
          />
          <RemoveButton label={`Remove assertion ${index + 1}`} onClick={() => onRemove(index)} />
        </Row>
      ))}
      <AddButton label="Add assertion" onClick={onAdd} />
    </RowGroup>
  );
}

function ScenarioSection({
  state,
  assets,
  onPatch,
}: {
  state: BuilderState["scenario"];
  assets: readonly { id: string; name: string; fileName: string }[];
  onPatch: (patch: Partial<BuilderState["scenario"]>) => void;
}) {
  const patchStep = (index: number, patch: Partial<ScenarioRow>) =>
    onPatch({
      steps: state.steps.map((row, at) => (at === index ? { ...row, ...patch } : row)),
    });

  const move = (index: number, delta: number) => {
    const next = [...state.steps];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    const [entry] = next.splice(index, 1);
    if (entry) next.splice(target, 0, entry);
    onPatch({ steps: next });
  };

  return (
    <Section>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Record the journey in order. Each step becomes a Playwright action.
      </p>

      <RowGroup label="Scenario steps">
        {state.steps.map((row, index) => (
          <Row key={index}>
            <span className="w-6 text-center text-xs text-neutral-400">{index + 1}</span>

            <Combobox
              options={SCENARIO_ACTIONS}
              value={row.action}
              onChange={(next) => patchStep(index, { action: next })}
              ariaLabel={`Step action ${index + 1}`}
              searchPlaceholder="Search actions…"
              size="sm"
            />

            <div className="w-20 shrink-0">
              <Input
                type="number"
                min={0}
                max={MAX_SCENARIO_DELAY_SECONDS}
                inputMode="numeric"
                aria-label={`Step delay ${index + 1}`}
                title="Seconds to wait before this step"
                placeholder="Seconds"
                value={row.delaySeconds ? String(row.delaySeconds) : ""}
                onChange={(event) => {
                  const parsed = Number(event.target.value);
                  patchStep(index, {
                    delaySeconds:
                      event.target.value.trim() === "" || !Number.isFinite(parsed)
                        ? undefined
                        : Math.min(
                            MAX_SCENARIO_DELAY_SECONDS,
                            Math.max(0, Math.round(parsed)),
                          ),
                  });
                }}
                size="sm"
              />
            </div>

            {SELECTOR_ACTIONS.has(row.action) ? (
              <>
                <Combobox
                  options={SELECTOR_STRATEGIES}
                  value={row.strategy}
                  onChange={(next) => patchStep(index, { strategy: next })}
                  ariaLabel={`Step strategy ${index + 1}`}
                  searchPlaceholder="Search strategies…"
                  size="sm"
                />
                <Input
                  aria-label={`Step target ${index + 1}`}
                  placeholder="Selector"
                  value={row.target}
                  onChange={(event) => patchStep(index, { target: event.target.value })}
                  size="sm"
                  className="min-w-0 flex-1"
                />
              </>
            ) : null}

            {row.action === "dragTo" ? (
              <>
                <Combobox
                  options={SELECTOR_STRATEGIES}
                  value={row.endStrategy ?? "testid"}
                  onChange={(next) => patchStep(index, { endStrategy: next })}
                  ariaLabel={`Step end strategy ${index + 1}`}
                  searchPlaceholder="Search strategies…"
                  size="sm"
                />
                <Input
                  aria-label={`Step end target ${index + 1}`}
                  placeholder="Drop target"
                  value={row.endTarget ?? ""}
                  onChange={(event) => patchStep(index, { endTarget: event.target.value })}
                  size="sm"
                  className="min-w-0 flex-1"
                />
              </>
            ) : null}

            {row.action === "uploadFile" ? (
              <Combobox
                options={assets.map((asset) => ({
                  value: asset.id,
                  label: `${asset.name} (${asset.fileName})`,
                }))}
                value={row.assetId ?? ""}
                onChange={(next) => patchStep(index, { assetId: next })}
                allowEmpty
                emptyLabel="No file"
                ariaLabel={`Step asset ${index + 1}`}
                searchPlaceholder="Search files…"
                size="sm"
                className="min-w-0 flex-1"
              />
            ) : null}

            {row.action === "expectText" ? (
              <Input
                aria-label={`Step text ${index + 1}`}
                placeholder="Text on the page"
                value={row.target}
                onChange={(event) => patchStep(index, { target: event.target.value })}
                size="sm"
                className="min-w-0 flex-1"
              />
            ) : null}

            {VALUE_ACTIONS.has(row.action) ? (
              <Input
                aria-label={`Step value ${index + 1}`}
                placeholder={valueLabel(row.action)}
                value={row.value}
                onChange={(event) => patchStep(index, { value: event.target.value })}
                size="sm"
                className="min-w-0 flex-1"
              />
            ) : null}

            {EXPECTATION_ACTIONS.has(row.action) ? (
              <label className="flex items-center gap-1 text-xs text-neutral-600 dark:text-neutral-300">
                <input
                  type="checkbox"
                  checked={row.present}
                  onChange={(event) => patchStep(index, { present: event.target.checked })}
                />
                Present
              </label>
            ) : null}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Move step ${index + 1} up`}
              title="Move up"
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              ↑
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Move step ${index + 1} down`}
              title="Move down"
              disabled={index === state.steps.length - 1}
              onClick={() => move(index, 1)}
            >
              ↓
            </Button>
            <RemoveButton
              label={`Remove step ${index + 1}`}
              onClick={() => onPatch({ steps: state.steps.filter((_, at) => at !== index) })}
            />
          </Row>
        ))}
        <AddButton
          label="Add step"
          onClick={() => onPatch({ steps: [...state.steps, emptyScenarioRow()] })}
        />
      </RowGroup>

      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        Use $KEY in a value to read an env variable. {actionLabel("goto")} starts the
        journey; expectations make it a test.
      </p>
    </Section>
  );
}
