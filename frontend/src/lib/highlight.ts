export type SourceTokenKind =
  | "comment"
  | "string"
  | "template"
  | "regex"
  | "number"
  | "keyword"
  | "literal"
  | "function"
  | "property"
  | "punctuation"
  | "plain";

export type SourceToken = { kind: SourceTokenKind; value: string };

export type SourceLine = SourceToken[];

const KEYWORDS = new Set([
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "export",
  "extends",
  "finally",
  "for",
  "from",
  "function",
  "get",
  "if",
  "import",
  "in",
  "instanceof",
  "let",
  "new",
  "of",
  "return",
  "set",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

const LITERALS = new Set(["true", "false", "null", "undefined", "NaN", "Infinity"]);

const REGEX_AFTER_KEYWORDS = new Set([
  "await",
  "case",
  "delete",
  "do",
  "else",
  "in",
  "instanceof",
  "new",
  "of",
  "return",
  "throw",
  "typeof",
  "void",
  "yield",
]);

const NUMBER_PATTERN =
  /^(?:0[xX][\dA-Fa-f_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?)n?/;

const IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]*/;

const WHITESPACE_PATTERN = /^[ \t\r\n]+/;

const PUNCTUATION = new Set("{}()[];,.<>+-*/%=!&|^~?:".split(""));

function canStartRegex(previous: SourceToken | null): boolean {
  if (!previous) {
    return true;
  }
  if (previous.kind === "keyword") {
    return REGEX_AFTER_KEYWORDS.has(previous.value);
  }
  if (previous.kind === "punctuation") {
    return previous.value !== ")" && previous.value !== "]" && previous.value !== "}";
  }
  return false;
}

function isCallSite(source: string, from: number): boolean {
  let index = from;
  while (index < source.length && " \t\r\n".includes(source[index]!)) {
    index += 1;
  }
  return source[index] === "(";
}

export function tokenizeSource(source: string): SourceToken[] {
  const tokens: SourceToken[] = [];
  const state: { previous: SourceToken | null } = { previous: null };
  let index = 0;

  const push = (kind: SourceTokenKind, value: string) => {
    tokens.push({ kind, value });
    state.previous = tokens[tokens.length - 1]!;
  };

  while (index < source.length) {
    const char = source[index]!;
    const rest = source.slice(index);

    const whitespace = WHITESPACE_PATTERN.exec(rest)?.[0];
    if (whitespace) {
      tokens.push({ kind: "plain", value: whitespace });
      index += whitespace.length;
      continue;
    }

    if (char === "/" && source[index + 1] === "/") {
      const end = source.indexOf("\n", index);
      const value = source.slice(index, end === -1 ? source.length : end);
      push("comment", value);
      index += value.length;
      continue;
    }
    if (char === "/" && source[index + 1] === "*") {
      const end = source.indexOf("*/", index + 2);
      const stop = end === -1 ? source.length : end + 2;
      const value = source.slice(index, stop);
      push("comment", value);
      index = stop;
      continue;
    }

    if (char === "'" || char === '"' || char === "`") {
      let cursor = index + 1;
      while (cursor < source.length) {
        const current = source[cursor]!;
        if (current === "\\") {
          cursor += 2;
          continue;
        }
        if (current === char) {
          cursor += 1;
          break;
        }
        if (current === "\n" && char !== "`") {
          break;
        }
        cursor += 1;
      }
      const value = source.slice(index, Math.min(cursor, source.length));
      push(char === "`" ? "template" : "string", value);
      index += value.length;
      continue;
    }

    if (char === "/" && canStartRegex(state.previous)) {
      let cursor = index + 1;
      let inClass = false;
      let closed = false;
      while (cursor < source.length) {
        const current = source[cursor]!;
        if (current === "\\") {
          cursor += 2;
          continue;
        }
        if (current === "\n") {
          break;
        }
        if (current === "[") {
          inClass = true;
        } else if (current === "]") {
          inClass = false;
        } else if (current === "/" && !inClass) {
          cursor += 1;
          closed = true;
          break;
        }
        cursor += 1;
      }
      if (closed) {
        while (cursor < source.length && /[a-z]/i.test(source[cursor]!)) {
          cursor += 1;
        }
        const value = source.slice(index, cursor);
        push("regex", value);
        index = cursor;
        continue;
      }
    }

    const number = NUMBER_PATTERN.exec(rest)?.[0];
    if (number && (/[0-9]/.test(char) || char === ".")) {
      push("number", number);
      index += number.length;
      continue;
    }

    const identifier = IDENTIFIER_PATTERN.exec(rest)?.[0];
    if (identifier) {
      const previous = state.previous;
      const afterDot =
        previous !== null && previous.kind === "punctuation" && previous.value === ".";

      let kind: SourceTokenKind = "plain";
      if (LITERALS.has(identifier)) {
        kind = "literal";
      } else if (KEYWORDS.has(identifier)) {
        kind = "keyword";
      } else if (afterDot) {
        kind = "property";
      } else if (isCallSite(source, index + identifier.length)) {
        kind = "function";
      }

      push(kind, identifier);
      index += identifier.length;
      continue;
    }

    push(PUNCTUATION.has(char) ? "punctuation" : "plain", char);
    index += 1;
  }

  return tokens;
}

export function highlightSource(source: string): SourceLine[] {
  const lines: SourceLine[] = [[]];

  for (const token of tokenizeSource(source)) {
    const parts = token.value.split("\n");
    parts.forEach((part, position) => {
      if (position > 0) {
        lines.push([]);
      }
      if (part.length > 0) {
        lines[lines.length - 1]!.push({ kind: token.kind, value: part });
      }
    });
  }

  return lines;
}
