import { describe, expect, it, mock } from "bun:test";
import { Hono } from "hono";

import {
  blueprintSchema,
  blueprintTest,
} from "../src/lib/spec-blueprint-validation";
import { envRefsInTest } from "../src/lib/spec-blueprint-model";
import { generateSpecSource } from "../src/lib/spec-blueprint-generator";
import { toPascalCase } from "../src/lib/suite-model";
import { suiteRoutes } from "../src/routes/suites";
import type { AppBindings, VerifyToken } from "../src/types";


const transpiler = new Bun.Transpiler({ loader: "ts" });

function payload(overrides: Record<string, unknown> = {}) {
  return {
    suiteId: "p1",
    path: "e2e/Built.spec.ts",
    name: "Built spec",
    description: null,
    env: {
      BASE_URL: "https://app.example.com",
      token_demo: "abc",
      tenant_id: "t1",
    },
    test: {
      type: "api",
      title: "Creates a tenant",
      method: "POST",
      url: "/v3/tenants/$tenant_id",
      headers: [{ name: "authorization", value: "Bearer $token_demo" }],
      body: '{"name":"acme","count":2,"nested":{"ok":true},"list":[1,"two"]}',
      expectedStatus: 201,
      assertions: [
        { path: "body.data.name", op: "eq", value: "acme" },
        { path: "body.data.count", op: "gt", value: "0" },
        { path: "body.data.items[0].id", op: "exists", value: null },
      ],
    },
    ...overrides,
  };
}

function source(input: Record<string, unknown>): string {
  const parsed = blueprintSchema.parse(input);
  const test = blueprintTest(parsed);
  return generateSpecSource({
    name: toPascalCase(parsed.name),
    test,
    specPath: "e2e/BuiltSpec.spec.ts",
  });
}

function expectParseable(text: string): void {
  expect(() => transpiler.transformSync(text)).not.toThrow();
}

const scenario = (steps: Record<string, unknown>[]) =>
  payload({ test: { type: "ui-scenario", steps } });

describe("blueprint generation", () => {
  it("generates an API request with refs, headers and assertions", () => {
    const code = source(payload());

    expectParseable(code);
    expect(code).toContain('import { test, expect, env } from "../qa/fixture"');
    expect(code).toContain('test.describe("BuiltSpec", () => {');
    expect(code).toContain('test("BuiltSpec", async ({ qa }) => {');
    expect(code).toContain('method: "POST"');
    expect(code).toContain('url: "/v3/tenants/" + env("tenant_id")');
    expect(code).toContain('"authorization": "Bearer " + env("token_demo")');
    expect(code).toContain('"count": 2');
    expect(code).toContain('expect(res.status(), "status").toBe(201)');
    expect(code).toContain(
      'expect(body["data"]["name"], "body.data.name").toBe("acme")',
    );
    expect(code).toContain(
      'expect(Number(body["data"]["count"]), "body.data.count").toBeGreaterThan(Number(0))',
    );
    expect(code).toContain(
      'expect(body["data"]["items"][0]["id"], "body.data.items[0].id").not.toBeUndefined()',
    );
  });

  it("defaults the status assertion to any 2xx", () => {
    const input = payload();
    const test = {
      ...(input.test as Record<string, unknown>),
      expectedStatus: null,
    };
    const code = source(payload({ test }));

    expectParseable(code);
    expect(code).toContain('expect(res.status(), "status").toBeGreaterThanOrEqual(200)');
    expect(code).toContain('expect(res.status(), "status").toBeLessThan(300)');
  });

  it("generates a GraphQL request with variables", () => {
    const code = source(
      payload({
        test: {
          type: "graphql",
          title: "Lists tenants",
          url: "/graphql",
          query: "query ($tenant: ID!) { tenant(id: $tenant) { id } }",
          variables: '{"tenant":"$tenant_id"}',
          expectedStatus: 200,
          assertions: [{ path: "body.data.tenant.id", op: "eq", value: "$tenant_id" }],
        },
      }),
    );

    expectParseable(code);
    expect(code).toContain('method: "POST"');
    expect(code).toContain('query: "query ($tenant: ID!) { tenant(id: $tenant) { id } }"');
    expect(code).toContain('"tenant": env("tenant_id")');
    expect(code).toContain(
      'expect(body["data"]["tenant"]["id"], "body.data.tenant.id").toBe(env("tenant_id"))',
    );
  });

  it("records a UI scenario as ordered Playwright actions", () => {
    const code = source(
      scenario([
        { action: "goto", value: "/dashboard", present: true },
        { action: "click", strategy: "testid", target: "user-menu", present: true },
        {
          action: "fill",
          strategy: "testid",
          target: "email",
          value: "qa@example.com",
          present: true,
        },
        { action: "fill", strategy: "testid", target: "password", value: "$token_demo" },
        { action: "press", strategy: "testid", target: "search", value: "Enter" },
        { action: "select", strategy: "label", target: "Country", value: "ID" },
        { action: "check", strategy: "label", target: "Remember me" },
        { action: "expectVisible", strategy: "testid", target: "welcome", present: true },
        { action: "expectVisible", strategy: "testid", target: "spinner", present: false },
        { action: "expectText", target: "Welcome", present: true },
        { action: "expectUrl", value: "/dashboard", present: true },
        { action: "expectTitle", value: "Dashboard", present: true },
      ]),
    );

    expectParseable(code);
    expect(code).toContain('await qa.goto("/dashboard");');
    expect(code).toContain(
      'await qa.click({ strategy: "testid", target: "user-menu" });',
    );
    expect(code).toContain(
      'await qa.fill({ strategy: "testid", target: "email" }, "qa@example.com");',
    );
    expect(code).toContain(
      'await qa.fill({ strategy: "testid", target: "password" }, env("token_demo"));',
    );
    expect(code).toContain(
      'await qa.press({ strategy: "testid", target: "search" }, "Enter");',
    );
    expect(code).toContain(
      'await qa.select({ strategy: "label", target: "Country" }, "ID");',
    );
    expect(code).toContain(
      'await qa.check({ strategy: "label", target: "Remember me" }, true);',
    );
    expect(code).toContain(
      'await qa.expectVisible({ strategy: "testid", target: "welcome" }, true);',
    );
    expect(code).toContain(
      'await qa.expectVisible({ strategy: "testid", target: "spinner" }, false);',
    );
    expect(code).toContain('await qa.expectText("Welcome", true);');
    expect(code).toContain('await qa.expectUrl("/dashboard", true);');
    expect(code).toContain('await qa.expectTitle("Dashboard", true);');
  });

  it("replays a recorded step delay as a wait before the action", () => {
    const code = source(
      scenario([
        { action: "goto", value: "/dashboard", present: true },
        {
          action: "fill",
          strategy: "testid",
          target: "email",
          value: "qa@example.com",
          present: true,
          delaySeconds: 3,
        },
        { action: "click", strategy: "testid", target: "submit", present: true },
      ]),
    );

    expectParseable(code);
    expect(code).toContain("await qa.wait(3);");
    expect(code).not.toContain("await qa.wait(0);");
    const waitIndex = code.indexOf("await qa.wait(3);");
    const fillIndex = code.indexOf('await qa.fill({ strategy: "testid", target: "email" }');
    expect(waitIndex).toBeGreaterThanOrEqual(0);
    expect(fillIndex).toBeGreaterThan(waitIndex);
  });

  it("escapes hostile values instead of emitting code", () => {
    const evil = 'x"); process.exit(1); //` ${process.env.HOME}\n';
    const code = source(
      payload({
        name: evil,
        test: {
          type: "ui-scenario",
          title: evil,
          steps: [
            { action: "goto", strategy: "testid", target: "", value: "/login", present: true },
            { action: "fill", strategy: "css", target: "#email", value: evil, present: true },
            { action: "expectText", strategy: "testid", target: evil, value: "", present: true },
          ],
        },
      }),
    );

    expectParseable(code);
    expect(code).not.toContain(evil);
    expect(code).toContain(JSON.stringify(evil));
  });

  it("keeps a literal $ that is not a reference", () => {
    const code = source(
      payload({
        test: {
          type: "api",
          title: "Prices",
          method: "GET",
          url: "/prices/$5",
          headers: [],
          body: null,
          expectedStatus: 200,
          assertions: [],
        },
      }),
    );

    expectParseable(code);
    expect(code).toContain("await qa.request({");
    expect(code).toContain('url: "/prices/$5"');
  });
});

describe("blueprint validation", () => {
  it("parses the reference payload", () => {
    expect(blueprintSchema.safeParse(payload()).success).toBe(true);
  });

  it("rejects a dynamic token in a test field", () => {
    const test = {
      ...(payload().test as Record<string, unknown>),
      url: "/v3/{{RANDTIME}}",
    };
    const result = blueprintSchema.safeParse(payload({ test }));

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(JSON.stringify(result.error.issues)).toContain("Dynamic values belong in env values");
    }
  });

  it("rejects a body that is not JSON", () => {
    const test = {
      ...(payload().test as Record<string, unknown>),
      body: "{not json",
    };
    expect(blueprintSchema.safeParse(payload({ test })).success).toBe(false);
  });

  it("rejects an assertion without a value where one is required", () => {
    const test = {
      ...(payload().test as Record<string, unknown>),
      assertions: [{ path: "body.id", op: "eq", value: null }],
    };
    expect(blueprintSchema.safeParse(payload({ test })).success).toBe(false);
  });

  it("rejects an empty scenario and a selector step without a target", () => {
    expect(
      blueprintSchema.safeParse(payload({ test: { type: "ui-scenario", steps: [] } }))
        .success,
    ).toBe(false);
    expect(
      blueprintSchema.safeParse(
        scenario([{ action: "click", strategy: "testid", target: "", value: "" }]),
      ).success,
    ).toBe(false);
  });

  it("defaults an omitted step delay to zero and rejects out-of-range delays", () => {
    const parsed = blueprintSchema.parse(
      scenario([{ action: "goto", value: "/" }]),
    );
    const test = blueprintTest(parsed);
    expect(test.type).toBe("ui-scenario");
    if (test.type === "ui-scenario") {
      expect(test.steps[0]?.delaySeconds).toBe(0);
    }

    expect(
      blueprintSchema.safeParse(
        scenario([{ action: "goto", value: "/", delaySeconds: -1 }]),
      ).success,
    ).toBe(false);
    expect(
      blueprintSchema.safeParse(
        scenario([{ action: "goto", value: "/", delaySeconds: 601 }]),
      ).success,
    ).toBe(false);
  });

  it("rejects a name without letters or digits", () => {
    expect(blueprintSchema.safeParse(payload({ name: "!!!" })).success).toBe(false);
  });

  it("collects env references from every ref-bearing field", () => {
    const parsed = blueprintSchema.parse(
      scenario([
        { action: "goto", value: "/$tenant_id/login" },
        { action: "fill", strategy: "css", target: "#user", value: "$user_name" },
        { action: "expectUrl", value: "/$tenant_id", present: true },
      ]),
    );

    expect(envRefsInTest(blueprintTest(parsed)).sort()).toEqual([
      "tenant_id",
      "user_name",
    ]);
  });
});

describe("blueprint route", () => {
  const verifyToken: VerifyToken = mock(async () => ({
    subject: "user-1",
    groups: ["nyawit-admins"],
    claims: {},
  }));

  const suite = {
    id: "p1",
    key: "demo",
    name: "Demo",
    baseUrl: null,
    env: { token_demo: "abc", tenant_id: "t1" },
    browser: null,
    specPattern: "e2e/**/*.spec.ts",
    description: null,
    metadata: {},
    specCount: 0,
    createdAt: null,
    updatedAt: null,
  };

  function appWith(store: Record<string, unknown>) {
    const app = new Hono<AppBindings>();
    app.route("/", suiteRoutes(verifyToken, store as never, {} as never, ["nyawit-admins"]));
    return app;
  }

  function stubStore(overrides: Record<string, unknown> = {}) {
    return {
      getSuite: mock(async (id: string) => (id === "p1" ? suite : null)),
      createSpec: mock(async (input: unknown) => ({
        id: "s1",
        suiteId: "p1",
        path: (input as { path: string }).path,
        name: "Built spec",
        content: (input as { content: string }).content,
      })),
      ...overrides,
    };
  }

  const auth = { authorization: "Bearer test", "content-type": "application/json" };

  it("creates a Playwright spec from a scenario", async () => {
    const store = stubStore();
    const app = appWith(store);
    const response = await app.request("/specs/blueprint", {
      method: "POST",
      headers: auth,
      body: JSON.stringify(payload()),
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as { content: string };
    expect(body.content).toContain('test.describe("BuiltSpec"');
    expect(body.content).toContain('test("BuiltSpec"');

    const input = store.createSpec.mock.calls[0]?.[0] as {
      metadata: Record<string, unknown>;
      content: string;
      name: string;
      path: string;
    };
    expect(input.metadata.builder).toBe("api");
    expect(input.name).toBe("BuiltSpec");
    expect(input.path).toBe("e2e/BuiltSpec.spec.ts");
  });

  it("422s an unknown suite", async () => {
    const app = appWith(stubStore({ getSuite: mock(async () => null) }));
    const response = await app.request("/specs/blueprint", {
      method: "POST",
      headers: auth,
      body: JSON.stringify(payload({ suiteId: "nope" })),
    });

    expect(response.status).toBe(422);
  });

  it("422s an env reference that is not set", async () => {
    const test = {
      ...(payload().test as Record<string, unknown>),
      url: "/v3/$missing_tenant/orders",
    };
    const app = appWith(stubStore());
    const response = await app.request("/specs/blueprint", {
      method: "POST",
      headers: auth,
      body: JSON.stringify(payload({ test })),
    });

    expect(response.status).toBe(422);
    const detail = await response.text();
    expect(detail).toContain("$missing_tenant");
  });

  it("409s a duplicate spec path", async () => {
    const app = appWith(
      stubStore({
        createSpec: mock(async () => {
          const error = new Error("duplicate") as Error & { code: string };
          error.code = "23505";
          throw error;
        }),
      }),
    );
    const response = await app.request("/specs/blueprint", {
      method: "POST",
      headers: auth,
      body: JSON.stringify(payload()),
    });

    expect(response.status).toBe(409);
  });
});
describe("expanded scenario actions", () => {
  it("generates the new interaction and assertion helpers", () => {
    const code = source(
      scenario([
        { action: "goto", value: "/" },
        { action: "dblclick", strategy: "testid", target: "row" },
        { action: "hover", strategy: "text", target: "Menu" },
        { action: "uploadFile", strategy: "label", target: "Receipt", assetId: "asset_1" },
        {
          action: "dragTo",
          strategy: "testid",
          target: "card",
          endStrategy: "testid",
          endTarget: "done",
        },
        { action: "goBack" },
        { action: "goForward" },
        { action: "reload" },
        {
          action: "expectValue",
          strategy: "label",
          target: "Email",
          value: "qa@example.com",
        },
        { action: "expectChecked", strategy: "label", target: "Remember me", present: false },
        { action: "expectCount", strategy: "css", target: ".row", value: "3" },
      ]),
    );

    expectParseable(code);
    expect(code).toContain('await qa.dblclick({ strategy: "testid", target: "row" });');
    expect(code).toContain('await qa.hover({ strategy: "text", target: "Menu" });');
    expect(code).toContain(
      'await qa.uploadAsset({ strategy: "label", target: "Receipt" }, "asset_1");',
    );
    expect(code).toContain(
      'await qa.dragTo({ strategy: "testid", target: "card" }, { strategy: "testid", target: "done" });',
    );
    expect(code).toContain('await qa.goBack();');
    expect(code).toContain('await qa.goForward();');
    expect(code).toContain('await qa.reload();');
    expect(code).toContain(
      'await qa.expectValue({ strategy: "label", target: "Email" }, "qa@example.com", true);',
    );
    expect(code).toContain(
      'await qa.expectChecked({ strategy: "label", target: "Remember me" }, false);',
    );
    expect(code).toContain(
      'await qa.expectCount({ strategy: "css", target: ".row" }, Number("3"));',
    );
  });

  it("rejects an upload step without a library asset", () => {
    const result = blueprintSchema.safeParse(
      scenario([{ action: "uploadFile", strategy: "label", target: "Receipt" }]),
    );
    expect(result.success).toBe(false);
  });

  it("rejects a drag without a destination", () => {
    const result = blueprintSchema.safeParse(
      scenario([{ action: "dragTo", strategy: "testid", target: "card" }]),
    );
    expect(result.success).toBe(false);
  });
});
