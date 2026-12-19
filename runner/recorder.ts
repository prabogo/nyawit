import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadPlaywright } from "./browser-setup";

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

const MAX_RECORDED_DELAY_SECONDS = 600;

export type RecorderOptions = {
  display?: string;
  enabled: boolean;
  timeoutSeconds: number;
  maxSteps: number;
  ensureBrowser?: (browser: string) => Promise<void>;
  loadPlaywright?: () => ReturnType<typeof loadPlaywright>;
};

type Session = {
  id: string;
  browser: any;
  context: any;
  page: any;
  steps: RecordedStep[];
  pendingChooser: any | null;
  fileDir: string | null;
  startedAt: number;
  lastActivity: number;
  lastStepAt: number;
  timer: ReturnType<typeof setInterval>;
};

export type StartInput = {
  url: string;
  browser?: string | null;
  timeoutSeconds?: number;
  maxSteps?: number;
};

export type Recorder = {
  readonly active: boolean;
  start(input: StartInput): Promise<{ ok: true; id: string } | { ok: false; status: number; error: string }>;
  events(since: number): { steps: RecordedStep[]; pendingFileChooser: boolean; done: boolean };
  setFile(input: {
    fileName: string;
    dataBase64: string;
    assetId: string;
  }): Promise<{ ok: true } | { ok: false; status: number; error: string }>;
  stop(): Promise<{ steps: RecordedStep[] }>;
  shutdown(): Promise<void>;
};

const RECORDER_SCRIPT = `(() => {
  const send = (step) => {
    try { window.__qaRecord(step) } catch (error) { /* the page is not ours */ }
  }
  const cssEscape = (value) => String(value).replace(/["\\\\]/g, "\\\\$&")
  const cssPath = (el) => {
    const parts = []
    let node = el
    while (node && node.nodeType === 1 && parts.length < 6) {
      let part = node.tagName.toLowerCase()
      if (node.id) { parts.unshift('#' + cssEscape(node.id)); break }
      const parent = node.parentElement
      if (parent) {
        const siblings = Array.from(parent.children).filter((child) => child.tagName === node.tagName)
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')'
      }
      parts.unshift(part)
      node = node.parentElement
    }
    return parts.join(' > ')
  }
  const selectorFor = (el) => {
    if (!el || el.nodeType !== 1) return { strategy: 'css', target: '' }
    const testid = el.getAttribute('data-testid') || el.getAttribute('data-test-id')
    if (testid) return { strategy: 'testid', target: testid }
    const aria = el.getAttribute('aria-label')
    if (aria) return { strategy: 'label', target: aria }
    if (el.id) return { strategy: 'id', target: el.id }
    const placeholder = el.getAttribute('placeholder')
    if (placeholder) return { strategy: 'placeholder', target: placeholder }
    const name = el.getAttribute('name')
    if (name) return { strategy: 'css', target: '[name="' + cssEscape(name) + '"]' }
    const text = (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ')
    if (text && text.length <= 80) return { strategy: 'text', target: text }
    return { strategy: 'css', target: cssPath(el) }
  }
  const isFileInput = (el) => el && el.tagName === 'INPUT' && el.type === 'file'
  // Sent immediately: a delayed timer would be destroyed by a link navigation.
  // The runner coalesces an identical repeat when a double-click follows.
  document.addEventListener('click', (event) => {
    const el = event.target
    if (isFileInput(el)) return
    const selector = selectorFor(el)
    if (!selector.target) return
    send({ action: 'click', strategy: selector.strategy, target: selector.target, value: '', present: true })
  }, true)
  document.addEventListener('dblclick', (event) => {
    const el = event.target
    if (isFileInput(el)) return
    const selector = selectorFor(el)
    if (!selector.target) return
    send({ action: 'dblclick', strategy: selector.strategy, target: selector.target, value: '', present: true })
  }, true)
  document.addEventListener('change', (event) => {
    const el = event.target
    if (!el || isFileInput(el)) return
    const selector = selectorFor(el)
    if (!selector.target) return
    if (el.tagName === 'SELECT') {
      send({ action: 'select', strategy: selector.strategy, target: selector.target, value: String(el.value), present: true })
      return
    }
    if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
      send({ action: el.checked ? 'check' : 'uncheck', strategy: selector.strategy, target: selector.target, value: '', present: true })
      return
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      send({ action: 'fill', strategy: selector.strategy, target: selector.target, value: String(el.value), present: true })
    }
  }, true)
  document.addEventListener('keydown', (event) => {
    const keys = ['Enter', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
    if (!keys.includes(event.key)) return
    const selector = selectorFor(event.target)
    if (!selector.target) return
    send({ action: 'press', strategy: selector.strategy, target: selector.target, value: event.key, present: true })
  }, true)
})()`;

export function createRecorder(options: RecorderOptions): Recorder {
  let session: Session | null = null;

  async function cleanup(current: Session | null): Promise<RecordedStep[]> {
    if (!current) return [];
    clearInterval(current.timer);
    await current.context?.close().catch(() => undefined);
    await current.browser?.close().catch(() => undefined);
    if (current.fileDir) {
      await rm(current.fileDir, { recursive: true, force: true }).catch(() => undefined);
    }
    return current.steps;
  }

  function acceptStep(current: Session, rawStep: RecordedStep): void {
    if (current.steps.length >= options.maxSteps) return;

    const now = Date.now();
    const pausedSeconds =
      current.steps.length === 0
        ? 0
        : Math.min(
            MAX_RECORDED_DELAY_SECONDS,
            Math.max(0, Math.round((now - current.lastStepAt) / 1000)),
          );
    const step: RecordedStep = { ...rawStep, delaySeconds: pausedSeconds };

    if (step.action === "dblclick") {
      const removed: number[] = [];
      while (current.steps.length > 0) {
        const trailing = current.steps[current.steps.length - 1]!;
        if (trailing.action !== "click" || trailing.target !== step.target) break;
        removed.push(trailing.delaySeconds ?? 0);
        current.steps.pop();
      }
      if (removed.length > 0) {
        step.delaySeconds = Math.min(
          MAX_RECORDED_DELAY_SECONDS,
          Math.max(step.delaySeconds ?? 0, ...removed),
        );
      }
    } else if (current.steps.length > 0) {
      const last = current.steps[current.steps.length - 1]!;
      if (
        step.action !== "click" &&
        last.action === step.action &&
        last.target === step.target &&
        last.value === step.value
      ) {
        return;
      }
    }

    current.steps.push(step);
    current.lastStepAt = now;
    current.lastActivity = now;
  }

  return {
    get active() {
      return session !== null;
    },

    async start(input) {
      if (!options.enabled) {
        return { ok: false, status: 404, error: "Recording is disabled on this runner" };
      }
      if (session) {
        return { ok: false, status: 409, error: "A recording session is already active" };
      }

      let parsed: URL;
      try {
        parsed = new URL(input.url);
      } catch {
        return { ok: false, status: 422, error: "Recording URL must be an http(s) URL" };
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { ok: false, status: 422, error: "Recording URL must be an http(s) URL" };
      }

      const browserName = input.browser?.trim() || "chromium";
      try {
        await options.ensureBrowser?.(browserName);
      } catch (error) {
        return {
          ok: false,
          status: 503,
          error: `The ${browserName} browser is not ready: ${
            error instanceof Error ? error.message : String(error)
          }`,
        };
      }

      const launch = await (options.loadPlaywright ?? loadPlaywright)();
      const browserType = launch[browserName];
      if (!browserType) {
        return {
          ok: false,
          status: 422,
          error: `Unsupported browser: ${browserName}`,
        };
      }

      let browser: any;
      try {
        browser = await browserType.launch({
          headless: false,
          args: ["--no-sandbox", "--disable-dev-shm-usage"],
          env: {
            ...process.env,
            ...(options.display ? { DISPLAY: options.display } : {}),
          },
        });
      } catch (error) {
        return {
          ok: false,
          status: 422,
          error: error instanceof Error ? error.message : "Could not launch a browser",
        };
      }

      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      const timeoutSeconds = Math.min(
        input.timeoutSeconds ?? options.timeoutSeconds,
        options.timeoutSeconds,
      );

      const current: Session = {
        id: `rec_${crypto.randomUUID()}`,
        browser,
        context,
        page,
        steps: [],
        pendingChooser: null,
        fileDir: null,
        startedAt: Date.now(),
        lastActivity: Date.now(),
        lastStepAt: Date.now(),
        timer: setInterval(() => undefined, 60_000),
      };

      await context.exposeBinding("__qaRecord", (_source: unknown, step: RecordedStep) => {
        acceptStep(current, step);
      });
      await context.addInitScript(RECORDER_SCRIPT);

      page.on("filechooser", (chooser: any) => {
        current.pendingChooser = chooser;
        current.lastActivity = Date.now();
      });

      session = current;
      const record = (step: RecordedStep) => acceptStep(current, step);
      record({
        action: "goto",
        strategy: "testid",
        target: "",
        value: parsed.toString(),
        present: true,
      });

      try {
        await page.goto(parsed.toString(), { waitUntil: "domcontentloaded" });
      } catch (error) {
        await cleanup(current);
        session = null;
        return {
          ok: false,
          status: 422,
          error: error instanceof Error ? error.message : "Could not open the URL",
        };
      }

      current.lastStepAt = Date.now();
      current.lastActivity = Date.now();

      clearInterval(current.timer);
      current.timer = setInterval(() => {
        if (!session) return;
        const idle = Date.now() - session.lastActivity;
        if (idle > timeoutSeconds * 1000) {
          void (async () => {
            const finished = session;
            session = null;
            if (finished) await cleanup(finished);
          })();
        }
      }, 5_000);

      return { ok: true, id: current.id };
    },

    events(since) {
      if (!session) {
        return { steps: [], pendingFileChooser: false, done: true };
      }
      return {
        steps: session.steps.slice(Math.max(0, since)),
        pendingFileChooser: session.pendingChooser !== null,
        done: false,
      };
    },

    async setFile(input) {
      if (!session) {
        return { ok: false, status: 409, error: "No active recording session" };
      }
      const chooser = session.pendingChooser;
      if (!chooser) {
        return { ok: false, status: 409, error: "No file chooser is waiting" };
      }

      try {
        const element = chooser.element();
        const selector = element
          ? await element
              .evaluate((node: any) => {
                const testid = node.getAttribute?.("data-testid");
                if (testid) return { strategy: "testid", target: testid };
                const aria = node.getAttribute?.("aria-label");
                if (aria) return { strategy: "label", target: aria };
                if (node.id) return { strategy: "id", target: node.id };
                const name = node.getAttribute?.("name");
                if (name) return { strategy: "css", target: `[name="${name}"]` };
                return { strategy: "css", target: "input[type=file]" };
              })
              .catch(() => ({ strategy: "css", target: "input[type=file]" }))
          : { strategy: "css", target: "input[type=file]" };

        session.fileDir = session.fileDir ?? (await mkdtemp(join(tmpdir(), "qa-record-")));
        const fileName = input.fileName.replace(/[^A-Za-z0-9._-]+/g, "-") || "upload.bin";
        const filePath = join(session.fileDir, fileName);
        await writeFile(filePath, Buffer.from(input.dataBase64, "base64"));
        await chooser.setFiles(filePath);
        session.pendingChooser = null;

        acceptStep(session, {
          action: "uploadFile",
          strategy: selector.strategy,
          target: selector.target,
          value: fileName,
          present: true,
          assetId: input.assetId,
        });
        return { ok: true };
      } catch (error) {
        session.pendingChooser = null;
        return {
          ok: false,
          status: 422,
          error: error instanceof Error ? error.message : "Could not attach the file",
        };
      }
    },

    async stop() {
      const finished = session;
      session = null;
      return { steps: await cleanup(finished) };
    },

    async shutdown() {
      const finished = session;
      session = null;
      await cleanup(finished);
    },
  };
}
