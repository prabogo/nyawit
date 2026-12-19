import { describe, expect, it } from "bun:test";

import {
  envDynamicValues,
  dynamicValueViolation,
  dynamicValuesIn,
  isDynamicValueName,
  resolveDynamicValue,
  resolveDynamicValues,
  resolveEnvValues,
} from "../src/lib/dynamic-values";


const NOW = new Date("2025-01-01T00:00:00.123Z");

describe("dynamic value resolution", () => {
  it("resolves a time-based number from the given clock", () => {
    expect(resolveDynamicValue("RANDTIME", null, { now: NOW })).toBe("1735689600123");
  });

  it("resolves every time shape from the same clock", () => {
    const options = { now: NOW };

    expect(resolveDynamicValue("EPOCH", null, options)).toBe("1735689600");
    expect(resolveDynamicValue("NOW", null, options)).toBe("2025-01-01T00:00:00.123Z");
    expect(resolveDynamicValue("UTC", null, options)).toBe("20250101T000000Z");
    expect(resolveDynamicValue("DATE", null, options)).toBe("2025-01-01");
    expect(resolveDynamicValue("TIME", null, options)).toBe("000000");
  });

  it("honours an alias", () => {
    expect(resolveDynamicValue("TIMESTAMP", null, { now: NOW })).toBe("1735689600123");
    expect(resolveDynamicValue("guid", null, { now: NOW })).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("gives a random body the requested length and the right alphabet", () => {
    expect(resolveDynamicValue("RANDINT", "4")).toMatch(/^\d{4}$/);
    expect(resolveDynamicValue("RANDSTR", "12")).toMatch(/^[a-z0-9]{12}$/);
    expect(resolveDynamicValue("RANDHEX", "16")).toMatch(/^[0-9a-f]{16}$/);
    expect(resolveDynamicValue("RANDALPHA", "5")).toMatch(/^[a-z]{5}$/);
  });

  it("defaults the random body length when no argument is given", () => {
    expect(resolveDynamicValue("RANDINT")).toMatch(/^\d{6}$/);
    expect(resolveDynamicValue("RANDSTR")).toMatch(/^[a-z0-9]{8}$/);
  });

  it("refuses an argument the token does not take, instead of guessing", () => {
    expect(resolveDynamicValue("UUID", "4")).toBeNull();
    expect(resolveDynamicValue("NOW", "2")).toBeNull();
    expect(resolveDynamicValue("RANDINT", "0")).toBeNull();
    expect(resolveDynamicValue("RANDINT", "999")).toBeNull();
    expect(resolveDynamicValue("RANDINT", "abc")).toBeNull();
  });

  it("returns null for a name that is not a dynamic value", () => {
    expect(resolveDynamicValue("TENANT_ID")).toBeNull();
    expect(isDynamicValueName("TENANT_ID")).toBe(false);
    expect(isDynamicValueName("randtime")).toBe(true);
  });
});

describe("resolving inside a string", () => {
  it("keeps the literal text around a token", () => {
    expect(resolveDynamicValues("PO-{{RANDTIME}}", { now: NOW })).toBe(
      "PO-1735689600123",
    );
  });

  it("resolves several tokens in one value", () => {
    const value = resolveDynamicValues("{{DATE}}-{{RANDINT:3}}", { now: NOW });
    expect(value).toMatch(/^2025-01-01-\d{3}$/);
  });

  it("leaves an unknown token exactly as written", () => {
    expect(resolveDynamicValues("PO-{{NOPE}}", { now: NOW })).toBe("PO-{{NOPE}}");
    expect(resolveDynamicValues("{{TENANT_ID}}", { now: NOW })).toBe("{{TENANT_ID}}");
  });

  it("leaves a malformed token exactly as written", () => {
    expect(resolveDynamicValues("PO-{{RANDINT:x}}")).toBe("PO-{{RANDINT:x}}");
    expect(resolveDynamicValues("PO-{{UUID:9}}")).toBe("PO-{{UUID:9}}");
    expect(resolveDynamicValues("PO-{{RANDINT")).toBe("PO-{{RANDINT");
  });

  it("is a no-op when there is nothing to resolve", () => {
    expect(resolveDynamicValues("plain text")).toBe("plain text");
  });
});

describe("resolving an env map", () => {
  it("resolves values and leaves keys untouched", () => {
    const env = resolveEnvValues(
      { ORDER_NO: "PO-{{RANDTIME}}", tenant_id: "tenant-01" },
      { now: NOW },
    );

    expect(env).toEqual({ ORDER_NO: "PO-1735689600123", tenant_id: "tenant-01" });
  });

  it("resolves the same token in two keys to the same value", () => {
    const env = resolveEnvValues(
      { ORDER_NO: "PO-{{RANDTIME}}", LOOKUP: "{{RANDTIME}}" },
      { now: NOW },
    );

    expect(env.ORDER_NO!.slice(3)).toBe(env.LOOKUP!);
  });
});

describe("inspecting an env map", () => {
  it("lists the tokens in a string, tagging the known ones", () => {
    const hits = dynamicValuesIn("PO-{{RANDTIME}}-{{NOPE}}");

    expect(hits.map((hit) => hit.token)).toEqual(["{{RANDTIME}}", "{{NOPE}}"]);
    expect(hits[0]!.name).toBe("RANDTIME");
    expect(hits[0]!.known).toBe(true);
    expect(hits[1]!.known).toBe(false);
  });

  it("flags a known token with a bad argument as unknown", () => {
    const [hit] = dynamicValuesIn("{{RANDINT:0}}");

    expect(hit!.name).toBe("RANDINT");
    expect(hit!.known).toBe(false);
  });

  it("names the distinct dynamic values an env map uses, sorted", () => {
    expect(
      envDynamicValues({
        a: "{{RANDTIME}}",
        b: "PO-{{RANDTIME}}",
        c: "{{UUID}}",
        d: "plain",
      }),
    ).toEqual(["RANDTIME", "UUID"]);
  });
});

describe("the save-time check", () => {
  it("accepts a bare token and a well-formed argument", () => {
    expect(dynamicValueViolation("PO-{{RANDTIME}}")).toBeNull();
    expect(dynamicValueViolation("{{RANDINT:4}}")).toBeNull();
    expect(dynamicValueViolation("plain")).toBeNull();
  });

  it("accepts an unknown token, because an env value is free text", () => {
    expect(dynamicValueViolation('{"id":"{{ROW_ID}}"}')).toBeNull();
  });

  it("names a known token's bad argument", () => {
    expect(dynamicValueViolation("{{RANDINT:0}}")).toContain("between 1 and 32");
    expect(dynamicValueViolation("{{UUID:4}}")).toContain("takes no argument");
    expect(dynamicValueViolation("{{RANDINT:abc}}")).toContain("needs a number");
  });
});
