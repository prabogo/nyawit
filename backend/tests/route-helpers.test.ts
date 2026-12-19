import { describe, expect, it } from "bun:test";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import {
  actor,
  duplicateError,
  hideEnv,
  parseBody,
  readJson,
  readOptionalJson,
} from "../src/lib/route-helpers";
import { describeIssues, envSchema, optionalText, stageSchema } from "../src/lib/validation-shared";

describe("route helpers", () => {
  it("reads JSON and rejects invalid JSON", async () => {
    expect(await readJson({ req: { json: async () => ({ ok: true }) } })).toEqual({
      ok: true,
    });
    let thrown: unknown;
    try {
      await readJson({
        req: {
          json: async () => {
            throw new SyntaxError("bad");
          },
        },
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(HTTPException);
  });

  it("reads optional JSON with an empty fallback", async () => {
    expect(await readOptionalJson({ req: { text: async () => "  " } })).toEqual({});
    expect(await readOptionalJson({ req: { text: async () => '{"a":1}' } })).toEqual({
      a: 1,
    });
    let thrown: unknown;
    try {
      await readOptionalJson({ req: { text: async () => "not-json" } });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(HTTPException);
  });

  it("parses bodies and reports validation issues", () => {
    const schema = z.object({ name: z.string().min(1) });
    expect(parseBody(schema, { name: "ok" })).toEqual({ name: "ok" });
    expect(() => parseBody(schema, { name: "" })).toThrow(HTTPException);
  });

  it("returns the actor subject", () => {
    expect(
      actor({
        get: () => ({
          subject: "user-1",
          groups: [],
          claims: {},
        }),
      }),
    ).toBe("user-1");
  });

  it("maps unique violations to duplicate errors and rethrows others", () => {
    const conflict = duplicateError({ code: "23505" }, "key", "demo", "Already exists");
    expect(conflict.status).toBe(409);
    expect(conflict.message).toBe("key: Already exists (demo)");

    const original = new Error("other");
    expect(() => duplicateError(original, "key", "demo", "Already exists")).toThrow(original);
  });

  it("masks env maps and leaves objects without env untouched", () => {
    expect(hideEnv({ name: "plain" })).toEqual({ name: "plain" });
    const masked = hideEnv({
      name: "suite",
      env: { token: "secret", tenant: "t1" },
      envByEnvironment: { prod: { token: "prod-secret" } },
    });
    expect(masked.env.token).not.toBe("secret");
    expect(masked.envByEnvironment.prod?.token).not.toBe("prod-secret");
    expect(masked.envByEnvironment.prod?.token).toBe("[REDACTED]");
  });
});

describe("shared validation schemas", () => {
  it("handles blank, null and omitted optional text", () => {
    expect(optionalText.parse("  ")).toBeNull();
    expect(optionalText.parse(" value ")).toBe("value");
    expect(optionalText.parse(null)).toBeNull();
    expect(optionalText.parse(undefined)).toBeNull();
  });

  it("reports dynamic value violations in env keys", () => {
    const result = envSchema.safeParse({ KEY: "{{RANDINT:0}}" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["KEY"]);
    expect(describeIssues(result.error!)).toContain("KEY:");
  });

  it("stringifies valid env values", () => {
    expect(envSchema.parse({ KEY: "value", COUNT: 2, FLAG: true })).toEqual({
      KEY: "value",
      COUNT: "2",
      FLAG: "true",
    });
  });

  it("uses the default stage and describes root issues", () => {
    expect(stageSchema.parse(undefined)).toBe("green");
    const error = new z.ZodError([{ code: "custom", message: "root problem", path: [] }]);
    expect(describeIssues(error)).toBe("root problem");
  });
});
