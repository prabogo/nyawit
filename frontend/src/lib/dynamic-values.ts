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
    description: "A time-based unique number in milliseconds. The everyday choice for an id that must not repeat.",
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
    description: "The current instant as YYYYMMDDTHHmmssZ — safe in a filename or a URL.",
  },
  {
    name: "DATE",
    aliases: [],
    label: "Today",
    example: "2025-01-01",
    description: "Today's date in UTC, YYYY-MM-DD.",
  },
  {
    name: "TIME",
    aliases: [],
    label: "Clock (UTC)",
    example: "000000",
    description: "The current UTC time as HHmmss.",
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
    description: "Random digits; {{RANDINT:8}} chooses the length.",
    length: { default: 6, min: 1, max: 32 },
  },
  {
    name: "RANDSTR",
    aliases: ["RANDALNUM", "RANDTEXT"],
    label: "Random text",
    example: "k3n8qv2p",
    description: "Random lowercase letters and digits; {{RANDSTR:12}} chooses the length.",
    length: { default: 8, min: 1, max: 64 },
  },
  {
    name: "RANDHEX",
    aliases: [],
    label: "Random hex",
    example: "4f9a1c07",
    description: "Random lowercase hexadecimal; {{RANDHEX:16}} chooses the length.",
    length: { default: 8, min: 1, max: 64 },
  },
  {
    name: "RANDALPHA",
    aliases: ["RANDLETTERS"],
    label: "Random letters",
    example: "qxmjtbwr",
    description: "Random lowercase letters; {{RANDALPHA:5}} chooses the length.",
    length: { default: 8, min: 1, max: 64 },
  },
];

export const DYNAMIC_TOKEN_SOURCE = String.raw`\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*([A-Za-z0-9_-]+)\s*)?\}\}`;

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

export type DynamicValueHit = {
  token: string;
  name: string;
  argument: string | null;
  token_: DynamicValueToken | null;
  problem: string | null;
};

function problemWith(definition: DynamicValueToken, token: string, argument: string | null): string | null {
  if (argument === null) {
    return null;
  }
  if (!definition.length) {
    return `${definition.name} takes no argument — write {{${definition.name}}}`;
  }
  if (!/^\d+$/.test(argument)) {
    return `needs a number after the colon, e.g. {{${definition.name}:${definition.length.default}}}`;
  }
  const requested = Number(argument);
  if (requested < definition.length.min || requested > definition.length.max) {
    return `${definition.name} takes a length between ${definition.length.min} and ${definition.length.max}`;
  }
  return null;
}

export function dynamicValuesIn(value: string): DynamicValueHit[] {
  const hits: DynamicValueHit[] = [];

  for (const match of value.matchAll(new RegExp(DYNAMIC_TOKEN_SOURCE, "g"))) {
    const token = match[0];
    const name = match[1]!;
    const argument = match[2] ?? null;
    const definition = dynamicValueToken(name);

    hits.push({
      token,
      name,
      argument,
      token_: definition,
      problem: definition ? problemWith(definition, token, argument) : null,
    });
  }

  return hits;
}
