export type RecordedStep = {
  action: string;
  strategy: string;
  target: string;
  value: string;
  present: boolean;
  assetId?: string | null;
  endStrategy?: string;
  endTarget?: string;
  delaySeconds?: number;
};

export type RecordingEvents = {
  steps: RecordedStep[];
  pendingFileChooser: boolean;
  done: boolean;
};

type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

export type RecordingRunner = {
  start(input: {
    url: string;
    browser?: string | null;
  }): Promise<Result<{ sessionId: string }>>;
  events(since: number): Promise<Result<RecordingEvents>>;
  setFile(input: {
    assetId: string;
    fileName: string;
    dataBase64: string;
  }): Promise<Result<{ ok: true }>>;
  stop(): Promise<Result<{ steps: RecordedStep[] }>>;
};

export function createRecordingRunner(
  config: { url: string; token: string | null; startTimeoutMs?: number },
  fetchImpl: typeof fetch = fetch,
): RecordingRunner {
  const base = config.url.replace(/\/+$/, "");
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(config.token ? { "x-runner-token": config.token } : {}),
  };
  const startTimeoutMs = config.startTimeoutMs ?? 15 * 60_000;

  async function request<T>(
    path: string,
    body?: unknown,
    timeoutMs = 30_000,
  ): Promise<Result<T>> {
    try {
      const response = await fetchImpl(`${base}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        [key: string]: unknown;
      };

      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          error: payload.error ?? `Runner responded with ${response.status}`,
        };
      }
      return { ok: true, value: payload as T };
    } catch (error) {
      return {
        ok: false,
        status: 502,
        error: error instanceof Error ? `Runner unreachable: ${error.message}` : "Runner unreachable",
      };
    }
  }

  return {
    start(input) {
      return request<{ sessionId: string }>(
        "/record/start",
        {
          url: input.url,
          browser: input.browser ?? null,
        },
        startTimeoutMs,
      );
    },
    events(since) {
      return request<RecordingEvents>(`/record/events?since=${Math.max(0, since)}`);
    },
    setFile(input) {
      return request<{ ok: true }>("/record/file", input);
    },
    stop() {
      return request<{ steps: RecordedStep[] }>("/record/stop", {});
    },
  };
}
