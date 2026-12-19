import { describe, expect, it } from "bun:test";

import { highlightSource, tokenizeSource } from "../src/lib/highlight";


const SAMPLE = `test("reserves stock", async ({ qa }) => {
  // POST the payload
  await qa.goto(\`\${env("url_demo")}/v3/reserve-stock\`)
  expect(200).toBe(200)
})
`;

function kindsFor(source: string, value: string): string[] {
  return tokenizeSource(source)
    .filter((token) => token.value === value)
    .map((token) => token.kind);
}

describe("tokenizeSource", () => {
  it("reproduces the input exactly", () => {
    const joined = tokenizeSource(SAMPLE)
      .map((token) => token.value)
      .join("");
    expect(joined).toBe(SAMPLE);
  });

  it("is lossless on awkward input, including unterminated literals", () => {
    const cases = [
      "",
      "   ",
      "const x = 'unterminated",
      'const y = "unterminated\nnext line',
      "/* open comment",
      "let r = /[a-z]+/gi",
      "a / b / c",
      "const t = `multi\nline ${x}`",
      "const n = 0xFFn + 1_000 + .5e-3",
      "cy.get('.x').should('be.visible')",
      "emoji 🎉 and ünïcode",
    ];
    for (const source of cases) {
      expect(
        tokenizeSource(source)
          .map((token) => token.value)
          .join(""),
      ).toBe(source);
    }
  });

  it("classifies the pieces a Spec is made of", () => {
    expect(kindsFor(SAMPLE, "test")).toEqual(["function"]);
    expect(kindsFor(SAMPLE, "// POST the payload")).toEqual(["comment"]);
    expect(kindsFor(SAMPLE, '"reserves stock"')).toEqual(["string"]);
    expect(kindsFor(SAMPLE, "qa")).toEqual(["plain", "plain"]);
    expect(kindsFor(SAMPLE, "goto")).toEqual(["property"]);
    expect(kindsFor(SAMPLE, "expect")).toEqual(["function"]);
  });

  it("colours keywords and literals differently from names", () => {
    const source = "const ready = true; class A extends B {}";
    expect(kindsFor(source, "const")).toEqual(["keyword"]);
    expect(kindsFor(source, "class")).toEqual(["keyword"]);
    expect(kindsFor(source, "true")).toEqual(["literal"]);
    expect(kindsFor(source, "ready")).toEqual(["plain"]);
  });

  it("colours numbers, including hex and separators", () => {
    expect(kindsFor("const a = 200", "200")).toEqual(["number"]);
    expect(kindsFor("const a = 0xFF", "0xFF")).toEqual(["number"]);
    expect(kindsFor("const a = 1_000", "1_000")).toEqual(["number"]);
  });

  it("only reads a slash as a regex where an expression can start", () => {
    expect(kindsFor("return /abc/.test(x)", "/abc/")).toEqual(["regex"]);
    expect(kindsFor("const half = total / 2", "/")).toEqual(["punctuation"]);
    expect(kindsFor("if (a) / b", "/")).toEqual(["punctuation"]);
  });

  it("treats a dotted name as a property, not a call", () => {
    const source = "Spec.env('x').toString()";
    expect(kindsFor(source, "env")).toEqual(["property"]);
    expect(kindsFor(source, "toString")).toEqual(["property"]);
    expect(kindsFor(source, "Spec")).toEqual(["plain"]);
  });

  it("reads a leading slash as a regex, because nothing precedes it", () => {
    expect(kindsFor("/^abc$/.test(x)", "/^abc$/")).toEqual(["regex"]);
  });

  it("handles escapes inside strings and regular expressions", () => {
    expect(kindsFor("const s = 'a\\'b'", "'a\\'b'")).toEqual(["string"]);
    expect(kindsFor("const r = /a\\/b/g", "/a\\/b/g")).toEqual(["regex"]);
  });

  it("does not treat a character class slash as the end of a regex", () => {
    expect(kindsFor("const r = /[/]/gi", "/[/]/gi")).toEqual(["regex"]);
  });

  it("falls back to punctuation for an unterminated regex", () => {
    expect(kindsFor("return /abc", "/")).toEqual(["punctuation"]);
  });
});

describe("highlightSource", () => {
  it("splits into one entry per source line", () => {
    expect(highlightSource("a\nb\nc")).toHaveLength(3);
    expect(highlightSource("a\n")).toHaveLength(2);
  });

  it("gives an empty script one (empty) line to hang the caret on", () => {
    expect(highlightSource("")).toEqual([[]]);
  });

  it("keeps consecutive newlines as the right number of lines", () => {
    expect(highlightSource("\n\n")).toHaveLength(3);
  });

  it("splits a multi-line template literal across lines without losing text", () => {
    const source = "const t = `one\ntwo`\nconst u = 1";
    const lines = highlightSource(source);

    expect(lines).toHaveLength(3);
    expect(lines.map((line) => line.map((token) => token.value).join("")).join("\n")).toBe(
      source,
    );
    expect(lines[0]!.some((token) => token.kind === "template")).toBe(true);
    expect(lines[1]!.some((token) => token.kind === "template")).toBe(true);
  });
});
