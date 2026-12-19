import { describe, expect, it, spyOn } from "bun:test";

import { main } from "../verify";

type Dependencies = NonNullable<Parameters<typeof main>[0]>;
type Client = ReturnType<Dependencies["createClient"]>;

type ClientBehavior = {
  missingTable?: string;
  missingShotPath?: boolean;
  suiteTenant?: string | null;
  reconnectName?: string;
  reconnectEnv?: { tenant: string } | null;
  reconnectIds?: string[];
  closeError?: Error;
};

type DepsOptions = {
  clientBehaviors?: ClientBehavior[];
  serverError?: Error;
  dbError?: Error;
  applied?: string[];
};

function makeClient(behavior: ClientBehavior): Client {
  const query = async (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<unknown> => {
    const sql = strings.join("");
    if (sql.includes("to_regclass")) {
      const value = values[0];
      const table = typeof value === "string" ? value : "";
      if (behavior.missingTable && table.endsWith(behavior.missingTable)) {
        return [{ name: null }];
      }
      return [{ name: table.replace("public.", "") }];
    }
    if (sql.includes("information_schema.columns")) {
      return [{ name: behavior.missingShotPath ? null : "storage_path" }];
    }
    if (sql.includes("INSERT INTO suites")) {
      return [];
    }
    if (sql.includes("env->>'tenant' AS tenant")) {
      return [
        {
          tenant:
            behavior.suiteTenant === undefined ? "qa" : behavior.suiteTenant,
        },
      ];
    }
    if (sql.includes("INSERT INTO schema_migrations")) {
      return [];
    }
    if (sql.includes("SELECT name FROM suites")) {
      return [{ name: behavior.reconnectName ?? "PGlite" }];
    }
    if (sql.includes("AS env")) {
      return [
        {
          env:
            behavior.reconnectEnv === undefined
              ? { tenant: "reconnect" }
              : behavior.reconnectEnv,
        },
      ];
    }
    if (sql.includes("jsonb_array_elements_text")) {
      return (behavior.reconnectIds ?? ["a", "b"]).map((value) => ({ value }));
    }
    return [];
  };
  const close = async () => {
    if (behavior.closeError) {
      throw behavior.closeError;
    }
  };
  return Object.assign(query, { close }) as unknown as Client;
}

function makeDeps(options: DepsOptions = {}): Dependencies {
  const behaviors = options.clientBehaviors ?? [{}];
  let index = 0;
  return {
    createTempDir: async () => "/tmp/fake-nyawit",
    removeTempDir: async () => {},
    createDatabase: () => ({
      close: async () => {
        if (options.dbError) {
          throw options.dbError;
        }
      },
    }),
    createServer: () => ({
      start: async () => {},
      stop: async () => {
        if (options.serverError) {
          throw options.serverError;
        }
      },
      getServerConn: () => "127.0.0.1:12345",
    }),
    createClient: () => {
      const behavior = behaviors[Math.min(index, behaviors.length - 1)] ?? {};
      index++;
      return makeClient(behavior);
    },
    applyMigrations: async () => ({
      applied: options.applied ?? ["001", "002"],
    }),
  };
}

async function expectFailure(
  behaviors: ClientBehavior[],
  message: string,
): Promise<void> {
  const logSpy = spyOn(console, "log").mockImplementation(() => {});
  try {
    let failure: unknown;
    try {
      await main(makeDeps({ clientBehaviors: behaviors }));
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain(message);
  } finally {
    logSpy.mockRestore();
  }
}

describe("desktop database verifier", () => {
  it("verifies a real PGlite database and migrations", async () => {
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    try {
      await main();
      const lines = logSpy.mock.calls.map((call) => String(call[0]));
      expect(lines.some((line) => line.startsWith("applied "))).toBe(true);
      expect(lines).toContain("pglite migration compatibility: OK");
    } finally {
      logSpy.mockRestore();
    }
  });

  it("swallows client close, server stop and database close failures", async () => {
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    try {
      await main(
        makeDeps({
          clientBehaviors: [{ closeError: new Error("client close failed") }],
          serverError: new Error("server stop failed"),
          dbError: new Error("database close failed"),
        }),
      );
      const lines = logSpy.mock.calls.map((call) => String(call[0]));
      expect(lines).toContain("applied 2 migrations");
      expect(lines).toContain("pglite migration compatibility: OK");
    } finally {
      logSpy.mockRestore();
    }
  });

  it("reports a missing table after migration", async () => {
    await expectFailure([{ missingTable: "suites" }], "Missing table after migration: suites");
  });

  it("reports a missing screenshot storage path", async () => {
    await expectFailure(
      [{ missingShotPath: true }],
      "Missing run_screenshots.storage_path after migration",
    );
  });

  it("reports a failed JSONB round-trip", async () => {
    await expectFailure([{ suiteTenant: "other" }], "JSONB round-trip failed");
  });

  it("reports a failed token-style query after reconnect", async () => {
    await expectFailure(
      [{}, { reconnectName: "Wrong" }],
      "Token-style query failed after reconnect",
    );
  });

  it("reports a failed JSONB round-trip after reconnect", async () => {
    await expectFailure(
      [{}, { reconnectEnv: { tenant: "wrong" } }],
      "JSONB round-trip failed after reconnect",
    );
  });

  it("reports a failed JSONB array round-trip after reconnect", async () => {
    await expectFailure(
      [{}, { reconnectIds: ["only-one"] }],
      "JSONB array round-trip failed after reconnect",
    );
  });
});
