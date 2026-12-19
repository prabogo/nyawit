import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import type {
  HttpCall,
  Run,
  RunConsoleMessage,
  RunScreenshotPhase,
  RunStatus,
  RunTestState,
} from "./suite-model";

export type EvidenceTest = {
  title: string;
  fullTitle: string | null;
  state: RunTestState;
  durationMs: number | null;
  errorMessage: string | null;
  requests: HttpCall[];
  console?: RunConsoleMessage[];
};

export type EvidenceTrace = {
  id: string;
  title: string | null;
  titlePath: string[] | null;
  fileName: string;
  contentType: string;
  sha256: string | null;
  byteSize: number;
};

export type EvidenceScreenshot = {
  id: string;
  phase: RunScreenshotPhase;
  contentType: string;
  sha256: string | null;
  byteSize: number;
};

export type EvidenceManifest = {
  schema: "nyawit.evidence/v1";
  runId: string;
  specName: string | null;
  specPath: string | null;
  specVersion: number | null;
  suiteKey: string | null;
  baseUrl: string | null;
  browser: string | null;
  playwrightVersion: string | null;
  status: RunStatus;
  counts: {
    total: number;
    passed: number;
    failed: number;
    pending: number;
  };
  startedAt: string | null;
  finishedAt: string | null;
  env: Record<string, string>;
  tests: EvidenceTest[];
  screenshots: EvidenceScreenshot[];
  traces?: EvidenceTrace[];
};

export function buildEvidenceManifest(run: Run): EvidenceManifest {
  return {
    schema: "nyawit.evidence/v1",
    runId: run.id,
    specName: run.specName,
    specPath: run.specPath,
    specVersion: run.specVersion ?? null,
    suiteKey: run.suiteKey,
    baseUrl: run.baseUrl,
    browser: run.browser,
    playwrightVersion: run.playwrightVersion ?? null,
    status: run.status,
    counts: {
      total: run.totalTests,
      passed: run.passedTests,
      failed: run.failedTests,
      pending: run.pendingTests,
    },
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    env: run.env,
    tests: run.tests.map((test) => ({
      title: test.title,
      fullTitle: test.fullTitle,
      state: test.state,
      durationMs: test.durationMs,
      errorMessage: test.errorMessage,
      requests: test.requests,
      ...((test.console?.length ?? 0) > 0 ? { console: test.console } : {}),
    })),
    screenshots: run.screenshots.map((shot) => ({
      id: shot.id,
      phase: shot.phase,
      contentType: shot.contentType,
      sha256: shot.sha256 ?? null,
      byteSize: shot.byteSize,
    })),
    ...((run.traces?.length ?? 0) > 0
      ? {
          traces: (run.traces ?? []).map((trace) => ({
            id: trace.id,
            title: trace.title,
            titlePath: trace.titlePath,
            fileName: trace.fileName,
            contentType: trace.contentType,
            sha256: trace.sha256 ?? null,
            byteSize: trace.byteSize,
          })),
        }
      : {}),
  };
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      const entry = source[key];
      if (entry === undefined) continue;
      out[key] = sortValue(entry);
    }
    return out;
  }
  return value;
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function evidenceDigest(manifest: EvidenceManifest): string {
  return sha256Hex(canonicalJson(manifest));
}

export function sha256Base64(dataBase64: string): string {
  return sha256Hex(Buffer.from(dataBase64, "base64"));
}

export type EvidenceConfig = {
  dir: string;
  keyId: string;
  signingKey: string | null;
};

export type EvidenceSignature = {
  signature: string;
  keyId: string;
  algorithm: "ed25519";
};

export type EvidenceService = {
  enabled: boolean;
  keyId: string;
  algorithm: "ed25519";
  signDigest(digest: string): EvidenceSignature | null;
  verifyDigest(digest: string, signature: string, keyId: string | null): boolean;
  publicKeyPem(): string | null;
};

export function createEvidenceService(config: EvidenceConfig): EvidenceService {
  let privateKey: ReturnType<typeof createPrivateKey> | null = null;
  let publicKeyPem: string | null = null;

  try {
    let material = config.signingKey?.trim() || null;
    if (material && !material.includes("BEGIN") && existsSync(material)) {
      material = readFileSync(material, "utf8").trim();
    }

    if (material) {
      if (material.includes("BEGIN")) {
        privateKey = createPrivateKey(material);
      } else if (existsSync(material)) {
        privateKey = createPrivateKey(readFileSync(material, "utf8").trim());
      } else {
        privateKey = createPrivateKey({
          key: Buffer.from(material, "base64"),
          format: "der",
          type: "pkcs8",
        });
      }
    } else {
      const pair = generateKeyPairSync("ed25519");
      privateKey = pair.privateKey;
      console.warn(
        JSON.stringify({
          level: "warn",
          message:
            "EVIDENCE_SIGNING_KEY is unset; using an ephemeral key (signatures will not verify after a restart)",
          timestamp: new Date().toISOString(),
        }),
      );
    }

    publicKeyPem = createPublicKey(privateKey)
      .export({ type: "spki", format: "pem" })
      .toString();
  } catch (error) {
    console.warn(
      JSON.stringify({
        level: "warn",
        message: "evidence signing disabled: invalid signing key",
        detail: error instanceof Error ? error.message : String(error),
        timestamp: new Date().toISOString(),
      }),
    );
    privateKey = null;
    publicKeyPem = null;
  }

  const enabled = privateKey !== null;

  return {
    enabled,
    keyId: config.keyId,
    algorithm: "ed25519",

    signDigest(digest) {
      if (!privateKey) {
        return null;
      }
      const signature = cryptoSign(null, Buffer.from(digest, "utf8"), privateKey);
      return {
        signature: signature.toString("base64"),
        keyId: config.keyId,
        algorithm: "ed25519",
      };
    },

    verifyDigest(digest, signature, keyId) {
      if (!privateKey) {
        return false;
      }
      if (keyId && keyId !== config.keyId) {
        return false;
      }
      try {
        const publicKey = createPublicKey(privateKey);
        return cryptoVerify(
          null,
          Buffer.from(digest, "utf8"),
          publicKey,
          Buffer.from(signature, "base64"),
        );
      } catch {
        return false;
      }
    },

    publicKeyPem() {
      return publicKeyPem;
    },
  };
}

export type BundleFile = {
  name: string;
  data: Uint8Array;
};

export type BundleScreenshot = {
  id: string;
  contentType: string;
  data: Uint8Array;
};

export type BundleTrace = {
  id: string;
  fileName: string;
  contentType: string;
  data: Uint8Array;
};

export function buildBundleFiles(
  run: Run,
  manifest: EvidenceManifest,
  screenshots: readonly BundleScreenshot[],
  traces: readonly BundleTrace[] = [],
): BundleFile[] {
  const files: BundleFile[] = [];
  const encoder = new TextEncoder();

  files.push({
    name: "manifest.json",
    data: encoder.encode(JSON.stringify(manifest, null, 2)),
  });
  files.push({
    name: "attestation.json",
    data: encoder.encode(
      JSON.stringify(
        {
          schema: "nyawit.attestation/v1",
          algorithm: "ed25519",
          keyId: run.evidenceKeyId ?? null,
          digest: run.evidenceDigest ?? null,
          signature: run.evidenceSignature ?? null,
          signedAt: run.evidenceFrozenAt ?? null,
        },
        null,
        2,
      ),
    ),
  });
  files.push({
    name: "result.json",
    data: encoder.encode(JSON.stringify(manifest.tests, null, 2)),
  });
  files.push({
    name: "http-calls.json",
    data: encoder.encode(
      JSON.stringify(
        manifest.tests.flatMap((test) =>
          test.requests.map((call) => ({ test: test.fullTitle ?? test.title, ...call })),
        ),
        null,
        2,
      ),
    ),
  });

  const consoleMessages = manifest.tests.flatMap((test) =>
    (test.console ?? []).map((message) => ({
      test: test.fullTitle ?? test.title,
      ...message,
    })),
  );
  if (consoleMessages.length > 0) {
    files.push({
      name: "console.json",
      data: encoder.encode(JSON.stringify(consoleMessages, null, 2)),
    });
  }

  for (const trace of traces) {
    if (trace.data.byteLength === 0) {
      continue;
    }
    files.push({
      name: `traces/${sanitise(trace.id)}-${sanitise(trace.fileName)}`,
      data: trace.data,
    });
  }

  for (const shot of screenshots) {
    if (shot.data.byteLength === 0) {
      continue;
    }
    files.push({
      name: `screenshots/${sanitise(shot.id)}${extensionFor(shot.contentType)}`,
      data: shot.data,
    });
  }

  return files;
}

function sanitise(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, "_");
}

function extensionFor(contentType: string): string {
  if (contentType.includes("jpeg")) return ".jpg";
  if (contentType.includes("webp")) return ".webp";
  return ".png";
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const UTF8_FLAG = 0x0800;

export function zipStore(files: readonly BundleFile[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const name = new TextEncoder().encode(file.name);
    const crc = crc32(file.data);
    const size = file.data.byteLength;

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, UTF8_FLAG, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);

    chunks.push(local, file.data);

    const header = new Uint8Array(46 + name.length);
    const cv = new DataView(header.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, UTF8_FLAG, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    header.set(name, 46);

    central.push(header);
    offset += local.byteLength + size;
  }

  const centralSize = central.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const total = new Uint8Array(22);
  const tv = new DataView(total.buffer);
  tv.setUint32(0, 0x06054b50, true);
  tv.setUint16(4, 0, true);
  tv.setUint16(6, 0, true);
  tv.setUint16(8, files.length, true);
  tv.setUint16(10, files.length, true);
  tv.setUint32(12, centralSize, true);
  tv.setUint32(16, offset, true);
  tv.setUint16(20, 0, true);

  const parts = [...chunks, ...central, total];
  const output = new Uint8Array(parts.reduce((sum, chunk) => sum + chunk.byteLength, 0));
  let cursor = 0;
  for (const chunk of parts) {
    output.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return output;
}