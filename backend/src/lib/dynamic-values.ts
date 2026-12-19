export type DynamicValueToken = {
  name: string;
  aliases: readonly string[];
  label: string;
  example: string;
  description: string;
  length?: { default: number; min: number; max: number };
};

export const DYNAMIC_VALUE_TOKENS: readonly DynamicValueToken[] = [
  {
    name: "RANDTIME",
    aliases: ["TIMESTAMP", "EPOCHMS"],
    label: "Time (ms)",
    example: "1735689600123",
    description:
      "A time-based unique number in milliseconds. The everyday choice for an order or tenant id that must not repeat.",
  },
  {
    name: "EPOCH",
    aliases: ["UNIX", "EPOCHSEC"],
    label: "Time (s)",
    example: "1735689600",
    description: "Seconds since the epoch — for a column stored in seconds.",
  },
  {
    name: "NOW",
    aliases: ["ISO", "ISO8601"],
    label: "Now (ISO)",
    example: "2025-01-01T00:00:00.123Z",
    description: "The current instant as an ISO-8601 string in UTC.",
  },
  {
    name: "UTC",
    aliases: [],
    label: "Now (compact)",
    example: "20250101T000000Z",
    description: "The current instant as `YYYYMMDDTHHmmssZ` — safe in a filename or a URL.",
  },
  {
    name: "DATE",
    aliases: [],
    label: "Today",
    example: "2025-01-01",
    description: "Today's date in UTC, `YYYY-MM-DD`.",
  },
  {
    name: "TIME",
    aliases: [],
    label: "Clock (UTC)",
    example: "000000",
    description: "The current UTC time as `HHmmss`.",
  },
  {
    name: "UUID",
    aliases: ["GUID"],
    label: "UUID",
    example: "8c1f0a52-6f1e-4a1c-9d3a-2f5f0b7c9e11",
    description: "A random version-4 UUID.",
  },
  {
    name: "RANDOM",
    aliases: ["RANDINT", "RANDNUM"],
    label: "Random digits",
    example: "481920",
    description:
      "Random digits. `{{RANDINT:8}}` chooses the length; without one it is 6.",
    length: { default: 6, min: 1, max: 32 },
  },
  {
    name: "RANDSTR",
    aliases: ["RANDALNUM", "RANDTEXT"],
    label: "Random text",
    example: "k3n8qv2p",
    description:
      "Random lowercase letters and digits. `{{RANDSTR:12}}` chooses the length; without one it is 8.",
    length: { default: 8, min: 1, max: 64 },
  },
  {
    name: "RANDHEX",
    aliases: [],
    label: "Random hex",
    example: "4f9a1c07",
    description: "Random lowercase hexadecimal. `{{RANDHEX:16}}` chooses the length.",
    length: { default: 8, min: 1, max: 64 },
  },
  {
    name: "RANDALPHA",
    aliases: ["RANDLETTERS"],
    label: "Random letters",
    example: "qxmjtbwr",
    description: "Random lowercase letters. `{{RANDALPHA:5}}` chooses the length.",
    length: { default: 8, min: 1, max: 64 },
  },
];

export const DYNAMIC_TOKEN_SOURCE = String.raw`\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*([A-Za-z0-9_-]+)\s*)?\}\}`;

export function dynamicTokenMatcher(): RegExp {
  return new RegExp(DYNAMIC_TOKEN_SOURCE, "g");
}

const TOKENS_BY_NAME: ReadonlyMap<string, DynamicValueToken> = new Map(
  DYNAMIC_VALUE_TOKENS.flatMap((token) =>
    [token.name, ...token.aliases].map((name) => [name.toUpperCase(), token] as const),
  ),
);

export function dynamicValueToken(name: string): DynamicValueToken | null {
  return TOKENS_BY_NAME.get(name.trim().toUpperCase()) ?? null;
}

export function isDynamicValueName(name: string): boolean {
  return dynamicValueToken(name) !== null;
}

const DIGITS = "0123456789";
const ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789";
const HEX = "0123456789abcdef";
const ALPHA = "abcdefghijklmnopqrstuvwxyz";

function pick(alphabet: string, length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) {
    out += alphabet[byte % alphabet.length];
  }
  return out;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function compactStamp(now: Date): string {
  return (
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`
  );
}

export type ResolveOptions = {
  now?: Date;
};

export function resolveDynamicValue(
  name: string,
  argument: string | null = null,
  options: ResolveOptions = {},
): string | null {
  const token = dynamicValueToken(name);
  if (!token) {
    return null;
  }

  const now = options.now ?? new Date();

  let length = token.length?.default ?? 0;
  if (argument !== null) {
    const problem = dynamicValueProblem(token.name, argument);
    if (problem !== null) {
      return null;
    }
    length = Number(argument);
  }

  switch (token.name) {
    case "RANDTIME":
      return String(now.getTime());
    case "EPOCH":
      return String(Math.floor(now.getTime() / 1000));
    case "NOW":
      return now.toISOString();
    case "UTC":
      return compactStamp(now);
    case "DATE":
      return now.toISOString().slice(0, 10);
    case "TIME":
      return now.toISOString().slice(11, 19).replace(/:/g, "");
    case "UUID":
      return crypto.randomUUID();
    case "RANDOM":
      return pick(DIGITS, length);
    case "RANDSTR":
      return pick(ALNUM, length);
    case "RANDHEX":
      return pick(HEX, length);
    case "RANDALPHA":
      return pick(ALPHA, length);
    default:
      return null;
  }
}

export function dynamicValueProblem(name: string, argument: string | null = null): string | null {
  const token = dynamicValueToken(name);
  if (!token) {
    return `"${name}" is not a dynamic value`;
  }
  if (argument === null) {
    return null;
  }
  if (!token.length) {
    return `${token.name} takes no argument — write {{${token.name}}}`;
  }
  if (!/^\d+$/.test(argument)) {
    return `${token.name} needs a number after the colon, e.g. {{${token.name}:${token.length.default}}}`;
  }
  const requested = Number(argument);
  if (requested < token.length.min || requested > token.length.max) {
    return `${token.name} takes a length between ${token.length.min} and ${token.length.max}`;
  }
  return null;
}

export type DynamicValueResolver = {
  resolve(name: string, argument?: string | null): string | null;
  resolveIn(source: string): string;
};

export function createDynamicValueResolver(
  options: ResolveOptions = {},
): DynamicValueResolver {
  const memo = new Map<string, string>();

  function resolve(name: string, argument: string | null = null): string | null {
    const token = dynamicValueToken(name);
    if (!token) {
      return null;
    }

    const key = `${token.name}:${argument ?? ""}`;
    const cached = memo.get(key);
    if (cached !== undefined) {
      return cached;
    }

    const value = resolveDynamicValue(token.name, argument, options);
    if (value === null) {
      return null;
    }

    memo.set(key, value);
    return value;
  }

  return {
    resolve,
    resolveIn(source: string): string {
      if (!source.includes("{{")) {
        return source;
      }
      return source.replace(
        dynamicTokenMatcher(),
        (placeholder, name: string, argument: string | null) =>
          resolve(name, argument ?? null) ?? placeholder,
      );
    },
  };
}

export function resolveDynamicValues(source: string, options: ResolveOptions = {}): string {
  return createDynamicValueResolver(options).resolveIn(source);
}

export function resolveEnvValues(
  env: Record<string, string>,
  options: ResolveOptions = {},
  resolver: DynamicValueResolver = createDynamicValueResolver(options),
): Record<string, string> {
  const resolved: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    resolved[key] = resolver.resolveIn(value);
  }
  return resolved;
}

export type DynamicValueHit = {
  token: string;
  name: string;
  argument: string | null;
  known: boolean;
};

export function dynamicValuesIn(source: string): DynamicValueHit[] {
  const hits: DynamicValueHit[] = [];
  for (const match of source.matchAll(dynamicTokenMatcher())) {
    const token = match[0];
    const name = match[1]!;
    const argument = match[2] ?? null;
    hits.push({
      token,
      name,
      argument,
      known: resolveDynamicValue(name, argument) !== null,
    });
  }
  return hits;
}

export function envDynamicValues(env: Record<string, string>): string[] {
  const names = new Set<string>();
  for (const value of Object.values(env)) {
    for (const hit of dynamicValuesIn(value)) {
      names.add(hit.name.toUpperCase());
    }
  }
  return [...names].sort();
}

export function dynamicValueViolation(value: string): string | null {
  if (!value.includes("{{")) {
    return null;
  }

  for (const match of value.matchAll(dynamicTokenMatcher())) {
    const token = match[0];
    const name = match[1]!;
    const argument = match[2] ?? null;
    const definition = dynamicValueToken(name);
    if (!definition || argument === null) {
      continue;
    }

    if (!definition.length) {
      return `${token} — ${definition.name} takes no argument, write {{${definition.name}}}`;
    }
    if (!/^\d+$/.test(argument)) {
      return `${token} needs a number after the colon, e.g. {{${definition.name}:${definition.length.default}}}`;
    }
    const requested = Number(argument);
    if (requested < definition.length.min || requested > definition.length.max) {
      return `${token} — ${definition.name} takes a length between ${definition.length.min} and ${definition.length.max}`;
    }
  }

  return null;
}
