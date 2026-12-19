import type {
  ApiSchemaPair,
  Contract,
  ContractDiff,
  ContractDiffChange,
  DesignManifest,
} from "./contract-model";
import { artifactDigest } from "./contract-artifact";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function typeList(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === "string").sort();
  }
  return [];
}

function isNarrowerType(oldType: unknown, newType: unknown): "same" | "narrower" | "wider" | "changed" {
  const before = typeList(oldType);
  const after = typeList(newType);
  if (before.length === 0 && after.length === 0) return "same";
  if (before.length === 0) return "narrower";
  if (after.length === 0) return "wider";
  const beforeKey = before.join("|");
  const afterKey = after.join("|");
  if (beforeKey === afterKey) return "same";
  const everyBefore = before.every((entry) => after.includes(entry));
  const everyAfter = after.every((entry) => before.includes(entry));
  if (everyBefore && after.length > before.length) return "wider";
  if (everyAfter && after.length < before.length) return "narrower";
  return "changed";
}

function compareConstraint(
  before: unknown,
  after: unknown,
  pointer: string,
  changes: ContractDiffChange[],
  tighter: "higher" | "lower",
  label: string,
): void {
  if (typeof before === "number" && typeof after === "number") {
    if (before !== after) {
      const isTighter = tighter === "higher" ? after > before : after < before;
      changes.push({
        pointer,
        classification: isTighter ? "breaking" : "non-breaking",
        message: `${label} changed from ${before} to ${after}`,
      });
    }
  } else if (before === undefined && after !== undefined) {
    changes.push({
      pointer,
      classification: "breaking",
      message: `${label} ${JSON.stringify(after)} added`,
    });
  } else if (before !== undefined && after === undefined) {
    changes.push({
      pointer,
      classification: "non-breaking",
      message: `${label} removed`,
    });
  }
}

function compareSchema(
  before: unknown,
  after: unknown,
  pointer: string,
  changes: ContractDiffChange[],
  direction: "request" | "response",
  depth = 0,
): void {
  if (depth > 40) {
    return;
  }
  if (!isRecord(before) || !isRecord(after)) {
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changes.push({
        pointer,
        classification: "non-breaking",
        message: "Schema changed",
      });
    }
    return;
  }

  const oldType = before.type;
  const newType = after.type;
  const typeChange = isNarrowerType(oldType, newType);
  if (typeChange === "narrower" || typeChange === "changed") {
    changes.push({
      pointer: `${pointer}/type`,
      classification: "breaking",
      message: `Type changed from ${JSON.stringify(oldType)} to ${JSON.stringify(newType)}`,
    });
  } else if (typeChange === "wider") {
    changes.push({
      pointer: `${pointer}/type`,
      classification: "non-breaking",
      message: `Type widened from ${JSON.stringify(oldType)} to ${JSON.stringify(newType)}`,
    });
  }

  const oldRequired = new Set(Array.isArray(before.required) ? before.required.filter((v): v is string => typeof v === "string") : []);
  const newRequired = new Set(Array.isArray(after.required) ? after.required.filter((v): v is string => typeof v === "string") : []);
  for (const field of newRequired) {
    if (!oldRequired.has(field)) {
      changes.push({
        pointer: `${pointer}/required/${field}`,
        classification: "breaking",
        message: `Required field ${field} added`,
      });
    }
  }
  for (const field of oldRequired) {
    if (!newRequired.has(field)) {
      changes.push({
        pointer: `${pointer}/required/${field}`,
        classification: "non-breaking",
        message: `Required field ${field} removed`,
      });
    }
  }

  const oldProps = isRecord(before.properties) ? before.properties : {};
  const newProps = isRecord(after.properties) ? after.properties : {};
  for (const [field, oldSchema] of Object.entries(oldProps)) {
    if (!(field in newProps)) {
      changes.push({
        pointer: `${pointer}/properties/${field}`,
        classification: direction === "response" ? "breaking" : "non-breaking",
        message: `${direction === "response" ? "Response" : "Request"} field ${field} removed`,
      });
      continue;
    }
    compareSchema(oldSchema, newProps[field], `${pointer}/properties/${field}`, changes, direction, depth + 1);
  }
  for (const field of Object.keys(newProps)) {
    if (field in oldProps) continue;
    if (newRequired.has(field)) continue;
    changes.push({
      pointer: `${pointer}/properties/${field}`,
      classification: "non-breaking",
      message: `Optional field ${field} added`,
    });
  }

  if (Array.isArray(before.enum) && Array.isArray(after.enum)) {
    const oldValues = new Set(before.enum.map((entry) => JSON.stringify(entry)));
    const newValues = new Set(after.enum.map((entry) => JSON.stringify(entry)));
    const removed = [...oldValues].filter((entry) => !newValues.has(entry));
    const added = [...newValues].filter((entry) => !oldValues.has(entry));
    if (removed.length > 0) {
      changes.push({
        pointer: `${pointer}/enum`,
        classification: "breaking",
        message: `Enum values removed: ${removed.join(", ")}`,
      });
    }
    if (added.length > 0) {
      changes.push({
        pointer: `${pointer}/enum`,
        classification: "non-breaking",
        message: `Enum values added: ${added.join(", ")}`,
      });
    }
  }

  compareConstraint(before.minimum, after.minimum, `${pointer}/minimum`, changes, "higher", "minimum");
  compareConstraint(before.maximum, after.maximum, `${pointer}/maximum`, changes, "lower", "maximum");
  compareConstraint(before.minLength, after.minLength, `${pointer}/minLength`, changes, "higher", "minLength");
  compareConstraint(before.maxLength, after.maxLength, `${pointer}/maxLength`, changes, "lower", "maxLength");
  compareConstraint(before.minItems, after.minItems, `${pointer}/minItems`, changes, "higher", "minItems");
  compareConstraint(before.maxItems, after.maxItems, `${pointer}/maxItems`, changes, "lower", "maxItems");

  if (before.additionalProperties !== after.additionalProperties) {
    const wasOpen = before.additionalProperties !== false;
    const isOpen = after.additionalProperties !== false;
    if (wasOpen && !isOpen) {
      changes.push({
        pointer: `${pointer}/additionalProperties`,
        classification: "breaking",
        message: "additionalProperties tightened to false",
      });
    } else if (!wasOpen && isOpen) {
      changes.push({
        pointer: `${pointer}/additionalProperties`,
        classification: "non-breaking",
        message: "additionalProperties relaxed",
      });
    }
  }

  if (before.pattern !== after.pattern && typeof after.pattern === "string") {
    changes.push({
      pointer: `${pointer}/pattern`,
      classification: "breaking",
      message: "Pattern changed",
    });
  }

  if (before.items !== undefined && after.items !== undefined) {
    compareSchema(before.items, after.items, `${pointer}/items`, changes, direction, depth + 1);
  }
}

function compareManifest(before: DesignManifest, after: DesignManifest, changes: ContractDiffChange[]): void {
  const oldIds = new Set(before.testIds ?? []);
  for (const id of after.testIds ?? []) {
    if (!oldIds.has(id)) {
      changes.push({
        pointer: `testIds/${id}`,
        classification: "non-breaking",
        message: `Test id ${id} added`,
      });
    }
  }
  const newIds = new Set(after.testIds ?? []);
  for (const id of oldIds) {
    if (!newIds.has(id)) {
      changes.push({
        pointer: `testIds/${id}`,
        classification: "breaking",
        message: `Test id ${id} removed`,
      });
    }
  }
  const oldStates = new Set(before.states ?? []);
  for (const state of oldStates) {
    if (!(after.states ?? []).includes(state)) {
      changes.push({
        pointer: `states/${state}`,
        classification: "breaking",
        message: `State ${state} removed`,
      });
    }
  }
}

function diffApi(before: ApiSchemaPair, after: ApiSchemaPair, changes: ContractDiffChange[]): void {
  if (JSON.stringify(before.operation) !== JSON.stringify(after.operation)) {
    changes.push({
      pointer: "operation",
      classification: "breaking",
      message: `Operation changed from ${before.operation} to ${after.operation}`,
    });
  }
  compareSchema(before.request?.body, after.request?.body, "request/body", changes, "request");
  const oldStatuses = Object.keys(before.responses ?? {});
  const newStatuses = Object.keys(after.responses ?? {});
  for (const status of oldStatuses) {
    if (!(status in (after.responses ?? {}))) {
      changes.push({
        pointer: `responses/${status}`,
        classification: "breaking",
        message: `Response status ${status} removed`,
      });
    }
  }
  for (const status of newStatuses) {
    if (!(status in (before.responses ?? {}))) {
      changes.push({
        pointer: `responses/${status}`,
        classification: "non-breaking",
        message: `Response status ${status} added`,
      });
      continue;
    }
    compareSchema(
      before.responses[status],
      after.responses[status],
      `responses/${status}`,
      changes,
      "response",
    );
  }
}

export function diffContractArtifacts(before: Contract | null, after: Contract): ContractDiff {
  if (!before) {
    return {
      fromDigest: null,
      toDigest: after.digest,
      status: "non-breaking",
      changes: [],
    };
  }
  const fromDigest = before.approvedDigest ?? before.digest;
  if (fromDigest === after.digest || artifactDigest(before.artifact) === artifactDigest(after.artifact)) {
    return {
      fromDigest,
      toDigest: after.digest,
      status: "identical",
      changes: [],
    };
  }
  const changes: ContractDiffChange[] = [];
  if (before.kind === "api-schema" && after.kind === "api-schema") {
    diffApi(before.artifact as ApiSchemaPair, after.artifact as ApiSchemaPair, changes);
  } else if (before.kind === "ui-mockup" && after.kind === "ui-mockup") {
    const beforeManifest = (before.manifest ?? before.artifact) as DesignManifest;
    const afterManifest = (after.manifest ?? after.artifact) as DesignManifest;
    compareManifest(beforeManifest, afterManifest, changes);
  } else if (JSON.stringify(before.artifact) !== JSON.stringify(after.artifact)) {
    changes.push({
      pointer: "artifact",
      classification: "breaking",
      message: "Artifact changed",
    });
  }
  return {
    fromDigest,
    toDigest: after.digest,
    status: changes.some((change) => change.classification === "breaking")
      ? "breaking"
      : changes.length > 0
        ? "non-breaking"
        : "identical",
    changes,
  };
}
