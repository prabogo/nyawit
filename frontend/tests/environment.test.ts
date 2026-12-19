import { describe, expect, it } from "bun:test";

import {
  DEFAULT_ENVIRONMENTS,
  defaultEnvironmentKey,
  environmentLabel,
  environmentOptions,
  normaliseEnvironmentKey,
} from "../src/lib/environment";
import { parseEnvByEnvironment, SUITE_FORM_FIELDS } from "../src/lib/suite";

describe("environment helpers", () => {
  it("preselects the default environment", () => {
    expect(defaultEnvironmentKey(DEFAULT_ENVIRONMENTS)).toBe("dev");
    expect(environmentOptions(DEFAULT_ENVIRONMENTS).map((option) => option.value)).toEqual([
      "dev",
      "staging",
      "prod",
    ]);
    expect(environmentLabel("staging", DEFAULT_ENVIRONMENTS)).toBe("Staging");
    expect(environmentLabel("preprod", DEFAULT_ENVIRONMENTS)).toBe("preprod");
  });

  it("normalises custom keys", () => {
    expect(normaliseEnvironmentKey("  Pre Prod! ")).toBe("pre-prod");
  });
});

describe("per-environment form fields", () => {
  it("collects each environment's env block", () => {
    const form = new FormData();
    form.set(SUITE_FORM_FIELDS.env, "tenant=t1");
    form.set("envByEnvironment.staging", "BASE_URL=https://staging.example");
    form.set("envByEnvironment.preprod", "BASE_URL=https://preprod.example");

    expect(parseEnvByEnvironment(form, SUITE_FORM_FIELDS.envByEnvironmentPrefix)).toEqual({
      staging: { BASE_URL: "https://staging.example" },
      preprod: { BASE_URL: "https://preprod.example" },
    });
  });
});