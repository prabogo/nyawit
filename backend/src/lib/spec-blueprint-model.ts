export const BLUEPRINT_TYPES = ["api", "graphql", "ui-scenario"] as const;

export type BlueprintType = (typeof BLUEPRINT_TYPES)[number];

export const BLUEPRINT_TYPE_LABELS: Record<BlueprintType, string> = {
  api: "REST API",
  graphql: "GraphQL",
  "ui-scenario": "UI scenario",
};

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export const SELECTOR_STRATEGIES = [
  "testid",
  "label",
  "placeholder",
  "text",
  "id",
  "css",
] as const;
export type SelectorStrategy = (typeof SELECTOR_STRATEGIES)[number];

export const ASSERTION_OPS = [
  "eq",
  "ne",
  "contains",
  "exists",
  "absent",
  "matches",
  "gt",
  "lt",
] as const;
export type AssertionOp = (typeof ASSERTION_OPS)[number];

export const SCENARIO_ACTIONS = [
  "goto",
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
  "goBack",
  "goForward",
  "reload",
  "expectVisible",
  "expectText",
  "expectValue",
  "expectChecked",
  "expectCount",
  "expectUrl",
  "expectTitle",
] as const;
export type ScenarioAction = (typeof SCENARIO_ACTIONS)[number];

export const SCENARIO_ACTION_LABELS: Record<ScenarioAction, string> = {
  goto: "Navigate",
  click: "Click",
  dblclick: "Double click",
  hover: "Hover",
  fill: "Fill",
  press: "Press key",
  select: "Select option",
  check: "Check",
  uncheck: "Uncheck",
  uploadFile: "Upload file",
  dragTo: "Drag to",
  goBack: "Go back",
  goForward: "Go forward",
  reload: "Reload",
  expectVisible: "Expect visible",
  expectText: "Expect text",
  expectValue: "Expect value",
  expectChecked: "Expect checked",
  expectCount: "Expect count",
  expectUrl: "Expect URL",
  expectTitle: "Expect title",
};

export const MAX_SCENARIO_DELAY_SECONDS = 600;

export const BLUEPRINT_LIMITS = {
  titleChars: 160,
  urlChars: 2_000,
  queryChars: 20_000,
  bodyChars: 16_000,
  targetChars: 200,
  steps: 50,
  checks: 30,
  assertions: 20,
  headers: 20,
} as const;

export const ENV_REF_SOURCE = String.raw`\$([A-Za-z_][A-Za-z0-9_]*)`;

export function envRefsIn(value: string): string[] {
  const names: string[] = [];
  for (const match of value.matchAll(new RegExp(ENV_REF_SOURCE, "g"))) {
    names.push(match[1]!);
  }
  return names;
}

export type HeaderRow = { name: string; value: string };

export type ValueAssertion = {
  path: string;
  op: AssertionOp;
  value: string | null;
};

export type ScenarioStep = {
  action: ScenarioAction;
  strategy: SelectorStrategy;
  target: string;
  value: string;
  present: boolean;
  assetId?: string | null;
  endStrategy?: SelectorStrategy;
  endTarget?: string;
  delaySeconds?: number;
};

export type ApiTest = {
  type: "api";
  title: string;
  method: HttpMethod;
  url: string;
  headers: HeaderRow[];
  body: string | null;
  expectedStatus: number | null;
  assertions: ValueAssertion[];
};

export type GraphqlTest = {
  type: "graphql";
  title: string;
  url: string;
  query: string;
  variables: string | null;
  expectedStatus: number | null;
  assertions: ValueAssertion[];
};

export type UiScenarioTest = {
  type: "ui-scenario";
  title: string;
  steps: ScenarioStep[];
};

export type BlueprintTest = ApiTest | GraphqlTest | UiScenarioTest;

export function envRefsInTest(test: BlueprintTest): string[] {
  const values: string[] = [];

  switch (test.type) {
    case "api":
    case "graphql": {
      values.push(test.url);
      if (test.type === "api") {
        for (const header of test.headers) {
          values.push(header.value);
        }
        if (test.body !== null) values.push(test.body);
      } else if (test.variables !== null) {
        values.push(test.variables);
      }
      for (const entry of test.assertions) {
        if (entry.value !== null) values.push(entry.value);
      }
      break;
    }
    case "ui-scenario": {
      for (const step of test.steps) {
        values.push(step.value);
      }
      break;
    }
  }

  const names = new Set<string>();
  for (const value of values) {
    for (const name of envRefsIn(value)) {
      names.add(name);
    }
  }
  return [...names];
}

export function assetIdsInTest(test: BlueprintTest): string[] {
  if (test.type !== "ui-scenario") {
    return [];
  }
  const ids = new Set<string>();
  for (const step of test.steps) {
    const id = step.assetId?.trim();
    if (step.action === "uploadFile" && id) {
      ids.add(id);
    }
  }
  return [...ids];
}

export function assetIdsInMetadata(metadata: Record<string, unknown>): string[] {
  const value = metadata.assets;
  if (!Array.isArray(value)) {
    return [];
  }
  return [
    ...new Set(value.filter((entry): entry is string => typeof entry === "string")),
  ];
}

export function isBlueprintType(value: string): value is BlueprintType {
  return (BLUEPRINT_TYPES as readonly string[]).includes(value);
}
