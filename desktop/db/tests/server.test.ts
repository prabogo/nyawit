import { describe, expect, it, spyOn } from "bun:test";

type Listener = (...args: unknown[]) => void;

describe("desktop database server", () => {
  it("starts the socket server and shuts down once on signals", async () => {
    const originalPath = process.env.DB_PATH;
    const originalPort = process.env.DB_PORT;
    const originalHost = process.env.DB_HOST;
    process.env.DB_PATH = "memory://";
    process.env.DB_PORT = "0";
    process.env.DB_HOST = "127.0.0.1";

    const handlers: Record<string, Listener[]> = {};
    const originalOn = process.on.bind(process);
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    let resolveExit: (code: number | undefined) => void = () => {};
    const exited = new Promise<number | undefined>((resolve) => {
      resolveExit = resolve;
    });
    const exitSpy = spyOn(process, "exit").mockImplementation((code?: number) => {
      resolveExit(code);
      return undefined as never;
    });
    const onSpy = spyOn(process, "on").mockImplementation(((
      event: string | symbol,
      listener: Listener,
    ) => {
      const key = String(event);
      if (key === "SIGTERM" || key === "SIGINT") {
        (handlers[key] ??= []).push(listener);
        return process;
      }
      return originalOn(event as never, listener as never);
    }) as typeof process.on);

    try {
      const { main } = await import("../server");
      await main();

      expect(logSpy).toHaveBeenCalledTimes(1);
      const first = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<
        string,
        unknown
      >;
      expect(first.message).toBe("nyawit-desktop-db listening");
      expect(first.host).toBe("127.0.0.1");
      expect(first.port).toBe(0);
      expect(first.path).toBe("memory://");

      (handlers.SIGTERM ?? [])[0]?.();
      expect(await exited).toBe(0);
      expect(logSpy).toHaveBeenCalledTimes(2);
      const second = JSON.parse(String(logSpy.mock.calls[1]?.[0])) as Record<
        string,
        unknown
      >;
      expect(second.message).toBe("Received SIGTERM, closing database");

      (handlers.SIGINT ?? [])[0]?.();
      (handlers.SIGTERM ?? [])[0]?.();
      await Promise.resolve();
      expect(exitSpy).toHaveBeenCalledTimes(1);
    } finally {
      onSpy.mockRestore();
      exitSpy.mockRestore();
      logSpy.mockRestore();
      if (originalPath === undefined) delete process.env.DB_PATH;
      else process.env.DB_PATH = originalPath;
      if (originalPort === undefined) delete process.env.DB_PORT;
      else process.env.DB_PORT = originalPort;
      if (originalHost === undefined) delete process.env.DB_HOST;
      else process.env.DB_HOST = originalHost;
    }
  });
});
