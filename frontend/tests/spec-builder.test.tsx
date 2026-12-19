import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import {
  BUILDER_TYPES,
  SCENARIO_ACTIONS,
  buildBlueprintTest,
  emptyBuilderState,
  parseBlueprintForm,
  type BuilderState,
} from "../src/lib/spec-blueprint";
import { BlueprintForm } from "../src/components/spec-builder";


function state(overrides: Partial<BuilderState> = {}): BuilderState {
  return { ...emptyBuilderState(), ...overrides };
}

describe("buildBlueprintTest", () => {
  it("drops blank rows and nulls an empty body and status", () => {
    const built = buildBlueprintTest("api", state({
      api: {
        method: "GET",
        url: "/health",
        headers: [{ name: " ", value: "ignored" }],
        body: "",
        expectedStatus: "",
        assertions: [{ path: " ", op: "eq", value: "x" }],
      },
    }));

    expect(built).toMatchObject({
      type: "api",
      method: "GET",
      url: "/health",
      headers: [],
      body: null,
      expectedStatus: null,
      assertions: [],
    });
  });

  it("keeps headers, typed values and assertions", () => {
    const built = buildBlueprintTest("api", state({
      api: {
        method: "POST",
        url: "/orders/$tenant_id",
        headers: [{ name: "authorization", value: "Bearer $token_app" }],
        body: '{"name":"acme"}',
        expectedStatus: "201",
        assertions: [
          { path: "body.data.id", op: "eq", value: "42" },
          { path: "body.data.deleted", op: "absent", value: "ignored" },
        ],
      },
    }));

    expect(built).toMatchObject({
      headers: [{ name: "authorization", value: "Bearer $token_app" }],
      body: '{"name":"acme"}',
      expectedStatus: 201,
      assertions: [
        { path: "body.data.id", op: "eq", value: "42" },
        { path: "body.data.deleted", op: "absent", value: null },
      ],
    });
  });

  it("nulls empty GraphQL variables", () => {
    const built = buildBlueprintTest("graphql", state({
      graphql: {
        url: "/graphql",
        query: "query { tenants { id } }",
        variables: "  ",
        expectedStatus: "200",
        assertions: [],
      },
    }));

    expect(built).toMatchObject({
      type: "graphql",
      variables: null,
      expectedStatus: 200,
    });
  });

  it("keeps the scenario steps in order", () => {
    const built = buildBlueprintTest("ui-scenario", state({
      scenario: {
        steps: [
          { action: "goto", strategy: "testid", target: "", value: "/", present: true },
          { action: "click", strategy: "testid", target: "Orders", value: "", present: true },
          { action: "expectUrl", strategy: "testid", target: "", value: "/orders", present: true },
        ],
      },
    }));

    expect(built).toEqual({
      type: "ui-scenario",
      steps: [
        { action: "goto", strategy: "testid", target: "", value: "/", present: true },
        { action: "click", strategy: "testid", target: "Orders", value: "", present: true },
        { action: "expectUrl", strategy: "testid", target: "", value: "/orders", present: true },
      ],
    });
  });

  it("keeps a recorded step delay but omits a zero delay", () => {
    const built = buildBlueprintTest("ui-scenario", state({
      scenario: {
        steps: [
          { action: "goto", strategy: "testid", target: "", value: "/", present: true },
          {
            action: "click",
            strategy: "testid",
            target: "Orders",
            value: "",
            present: true,
            delaySeconds: 4,
          },
        ],
      },
    }));

    expect(built.steps).toEqual([
      { action: "goto", strategy: "testid", target: "", value: "/", present: true },
      {
        action: "click",
        strategy: "testid",
        target: "Orders",
        value: "",
        present: true,
        delaySeconds: 4,
      },
    ]);
  });

  it("drops a completely empty step", () => {
    const built = buildBlueprintTest("ui-scenario", state({
      scenario: {
        steps: [
          { action: "click", strategy: "testid", target: " ", value: "", present: true },
        ],
      },
    }));

    expect(built.steps).toEqual([]);
  });
});

describe("parseBlueprintForm", () => {
  it("reads the name and the JSON test payload", () => {
    const form = new FormData();
    form.set("suiteId", "p1");
    form.set("name", "creates an order");
    form.set("specEnv", "BASE_URL=https://app.example.com\ntenant_id={{RANDTIME}}");
    form.set("test", JSON.stringify({ type: "api", method: "GET", url: "/health" }));

    const parsed = parseBlueprintForm(form);

    expect(parsed.suiteId).toBe("p1");
    expect(parsed.name).toBe("CreatesAnOrder");
    expect(parsed.env).toEqual({
      BASE_URL: "https://app.example.com",
      tenant_id: "{{RANDTIME}}",
    });
    expect(parsed.test).toEqual({ type: "api", method: "GET", url: "/health" });
  });

  it("returns null for a malformed test payload", () => {
    const form = new FormData();
    form.set("test", "{not json");

    expect(parseBlueprintForm(form).test).toBeNull();
  });
});

describe("BlueprintForm", () => {
  function render(): string {
    return renderToStaticMarkup(
      <BlueprintForm
        action={async () => {}}
        suites={[{ id: "p1", key: "demo", name: "Demo", baseUrl: "https://app.example.com" }]}
        defaultSuiteId="p1"
        redirectTo="/dashboard/specs/builder"
        submitLabel="Create spec"
      />,
    );
  }

  it("offers every recorder type without a spec env on create", () => {
    const html = render();

    for (const entry of BUILDER_TYPES) {
      expect(html).toContain(entry.label);
    }
    expect(html).toContain("Create spec");
    expect(html).toContain('name="test"');
    expect(html).toContain('name="name"');
    expect(html).not.toContain('name="specEnv"');
    expect(html).not.toContain("Spec env");
    expect(html).not.toContain('name="path"');
    expect(html).not.toContain("Test name");
  });

  it("shows the spec env editor only when editing", () => {
    const html = renderToStaticMarkup(
      <BlueprintForm
        action={async () => {}}
        suites={[{ id: "p1", key: "demo", name: "Demo", baseUrl: "https://app.example.com" }]}
        defaultSuiteId="p1"
        redirectTo="/dashboard/specs/builder?spec=s1"
        submitLabel="Save scenario"
        specId="s1"
        initialName="Checkout"
        initialEnv={{ TENANT_ID: "acme" }}
      />,
    );

    expect(html).toContain('name="specEnv"');
    expect(html).toContain("Spec env");
    expect(html).toContain('aria-label="Spec env key 1"');
    expect(html).toContain('value="TENANT_ID"');
  });

  it("starts on the UI scenario recorder", () => {
    const html = render();

    expect(html).toContain("Scenario steps");
    expect(html).toContain("Add step");
    for (const action of SCENARIO_ACTIONS) {
      expect(html).toContain(action.label);
    }
  });
});
