import { parseEnvBlock, toPascalCase } from "./suite";


export type BuilderType = "api" | "graphql" | "ui-scenario";

export const BUILDER_TYPES: readonly { value: BuilderType; label: string }[] = [
  { value: "api", label: "REST API" },
  { value: "graphql", label: "GraphQL" },
  { value: "ui-scenario", label: "UI scenario" },
];

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;

export const SELECTOR_STRATEGIES: readonly { value: string; label: string }[] = [
  { value: "testid", label: "Test id" },
  { value: "label", label: "Label" },
  { value: "placeholder", label: "Placeholder" },
  { value: "text", label: "Text" },
  { value: "id", label: "Id" },
  { value: "css", label: "CSS selector" },
];

export const ASSERTION_OPS: readonly { value: string; label: string }[] = [
  { value: "eq", label: "equals" },
  { value: "ne", label: "not equals" },
  { value: "contains", label: "contains" },
  { value: "exists", label: "exists" },
  { value: "absent", label: "absent" },
  { value: "matches", label: "matches regex" },
  { value: "gt", label: "greater than" },
  { value: "lt", label: "less than" },
];

export const SCENARIO_ACTIONS: readonly { value: string; label: string }[] = [
  { value: "goto", label: "Navigate" },
  { value: "click", label: "Click" },
  { value: "dblclick", label: "Double click" },
  { value: "hover", label: "Hover" },
  { value: "fill", label: "Fill" },
  { value: "press", label: "Press key" },
  { value: "select", label: "Select option" },
  { value: "check", label: "Check" },
  { value: "uncheck", label: "Uncheck" },
  { value: "uploadFile", label: "Upload file" },
  { value: "dragTo", label: "Drag to" },
  { value: "goBack", label: "Go back" },
  { value: "goForward", label: "Go forward" },
  { value: "reload", label: "Reload" },
  { value: "expectVisible", label: "Expect visible" },
  { value: "expectText", label: "Expect text" },
  { value: "expectValue", label: "Expect value" },
  { value: "expectChecked", label: "Expect checked" },
  { value: "expectCount", label: "Expect count" },
  { value: "expectUrl", label: "Expect URL" },
  { value: "expectTitle", label: "Expect title" },
];

export const MAX_SCENARIO_DELAY_SECONDS = 600;

export type HeaderRow = { name: string; value: string };
export type AssertionRow = { path: string; op: string; value: string };
export type ScenarioRow = {
  action: string;
  strategy: string;
  target: string;
  value: string;
  present: boolean;
  assetId?: string;
  endStrategy?: string;
  endTarget?: string;
  delaySeconds?: number;
};

export type ApiState = {
  method: string;
  url: string;
  headers: HeaderRow[];
  body: string;
  expectedStatus: string;
  assertions: AssertionRow[];
};

export type GraphqlState = {
  url: string;
  query: string;
  variables: string;
  expectedStatus: string;
  assertions: AssertionRow[];
};

export type ScenarioState = { steps: ScenarioRow[] };

export type BuilderState = {
  api: ApiState;
  graphql: GraphqlState;
  scenario: ScenarioState;
};

export function emptyBuilderState(): BuilderState {
  return {
    api: {
      method: "GET",
      url: "/",
      headers: [],
      body: "",
      expectedStatus: "200",
      assertions: [],
    },
    graphql: {
      url: "/graphql",
      query: "",
      variables: "",
      expectedStatus: "200",
      assertions: [],
    },
    scenario: {
      steps: [{ action: "goto", strategy: "testid", target: "", value: "/", present: true }],
    },
  };
}

export function emptyScenarioRow(): ScenarioRow {
  return { action: "click", strategy: "testid", target: "", value: "", present: true };
}

export function buildBlueprintTest(
  type: BuilderType,
  state: BuilderState,
): Record<string, unknown> {
  switch (type) {
    case "api":
      return {
        type,
        method: state.api.method,
        url: state.api.url,
        headers: state.api.headers
          .filter((row) => row.name.trim() !== "")
          .map((row) => ({ name: row.name.trim(), value: row.value })),
        body: state.api.body.trim() === "" ? null : state.api.body,
        expectedStatus: numberOrNull(state.api.expectedStatus),
        assertions: state.api.assertions
          .filter((row) => row.path.trim() !== "")
          .map(assertionPayload),
      };
    case "graphql":
      return {
        type,
        url: state.graphql.url,
        query: state.graphql.query,
        variables: state.graphql.variables.trim() === "" ? null : state.graphql.variables,
        expectedStatus: numberOrNull(state.graphql.expectedStatus),
        assertions: state.graphql.assertions
          .filter((row) => row.path.trim() !== "")
          .map(assertionPayload),
      };
    case "ui-scenario":
      return {
        type,
        steps: state.scenario.steps
          .filter((row) => row.action === "goto" || row.target.trim() !== "" || row.value.trim() !== "")
          .map((row) => ({
            action: row.action,
            strategy: row.strategy,
            target: row.target,
            value: row.value,
            present: row.present,
            ...(row.action === "uploadFile" ? { assetId: row.assetId ?? null } : {}),
            ...(row.action === "dragTo"
              ? {
                  endStrategy: row.endStrategy ?? "testid",
                  endTarget: row.endTarget ?? "",
                }
              : {}),
            ...(row.delaySeconds && row.delaySeconds > 0
              ? { delaySeconds: row.delaySeconds }
              : {}),
          })),
      };
  }
}

function assertionPayload(row: AssertionRow): Record<string, unknown> {
  const value = row.value.trim();
  return {
    path: row.path.trim(),
    op: row.op,
    value: row.op === "exists" || row.op === "absent" || value === "" ? null : row.value,
  };
}

function numberOrNull(value: string): number | null {
  const parsed = Number(value);
  return value.trim() !== "" && Number.isFinite(parsed) ? parsed : null;
}

export type BlueprintFormValues = {
  suiteId: string;
  name: string;
  description: string | null;
  env: Record<string, string>;
  test: Record<string, unknown> | null;
};

export function parseBlueprintForm(form: FormData): BlueprintFormValues {
  return {
    suiteId: text(form, "suiteId") ?? "",
    name: toPascalCase(text(form, "name") ?? ""),
    description: text(form, "description"),
    env: parseEnvBlock(text(form, "specEnv")),
    test: parseTest(text(form, "test")),
  };
}

function parseTest(raw: string | null): Record<string, unknown> | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function text(form: FormData, key: string): string | null {
  const value = form.get(key);
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}
