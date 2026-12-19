import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { RecordForm, startUrlForSuite } from "../src/components/record-form";

const suites = [
  {
    id: "p1",
    key: "demo",
    name: "Demo",
    baseUrl: "https://demo.example.com",
  },
  { id: "n1", key: "ned", name: "NED", baseUrl: null },
];

describe("startUrlForSuite", () => {
  it("uses the suite base URL, falling back to https://", () => {
    expect(startUrlForSuite(suites[0])).toBe("https://demo.example.com");
    expect(startUrlForSuite(suites[1])).toBe("https://");
    expect(startUrlForSuite(undefined)).toBe("https://");
  });

  it("falls back to a per-environment base URL", () => {
    expect(
      startUrlForSuite({
        id: "n2",
        key: "n2",
        name: "N2",
        baseUrl: null,
        baseUrlByEnvironment: { staging: "https://staging.example.com" },
      }),
    ).toBe("https://staging.example.com");
  });

  it("prefers the selected environment's base URL over the shared one", () => {
    const suite = {
      id: "n3",
      key: "n3",
      name: "N3",
      baseUrl: "https://shared.example.com",
      baseUrlByEnvironment: { staging: "https://staging.example.com" },
    };

    expect(startUrlForSuite(suite, "staging")).toBe("https://staging.example.com");
    expect(startUrlForSuite(suite, "prod")).toBe("https://shared.example.com");
  });
});

const environments = [
  { id: "env_dev", key: "dev", name: "Dev", isDefault: true },
  { id: "env_staging", key: "staging", name: "Staging", isDefault: false },
].map((environment) => ({
  ...environment,
  description: null,
  createdAt: null,
  updatedAt: null,
}));

describe("RecordForm", () => {
  it("prefills the start URL from the selected suite base URL", () => {
    const html = renderToStaticMarkup(
      <RecordForm
        action={async () => {}}
        suites={suites}
        defaultSuiteId="p1"
      />,
    );

    expect(html).toContain('name="suiteId"');
    expect(html).toContain('value="https://demo.example.com"');
    expect(html).toContain(">Shared<");
  });

  it("starts blank with https:// when no suite is selected", () => {
    const html = renderToStaticMarkup(
      <RecordForm
        action={async () => {}}
        suites={suites}
        defaultSuiteId={null}
      />,
    );

    expect(html).toContain('value="https://"');
  });

  it("prefills from the selected environment's base URL", () => {
    const html = renderToStaticMarkup(
      <RecordForm
        action={async () => {}}
        suites={[
          {
            id: "p1",
            key: "demo",
            name: "Demo",
            baseUrl: "https://demo.example.com",
            baseUrlByEnvironment: { staging: "https://staging.example.com" },
          },
        ]}
        defaultSuiteId="p1"
        environments={environments}
        defaultEnvironment="staging"
      />,
    );

    expect(html).toContain('name="environment"');
    expect(html).toContain('value="staging"');
    expect(html).toContain('value="https://staging.example.com"');
  });
});
