import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { EnvEditor, addEnvRow, envRowsFrom, patchEnvRow, removeEnvRow, serializeEnvRows } from "../src/components/env-editor";
import { EnvTable } from "../src/components/env-display";
import {
  isDynamicValueName,
  dynamicValuesIn,
  DYNAMIC_VALUE_TOKENS,
} from "../src/lib/dynamic-values";


describe("env editor rows stay independent", () => {
  it("gives an added row an id no existing row has", () => {
    const seeded = envRowsFrom({ a: "1", b: "2" });
    const added = addEnvRow(seeded);
    const ids = added.map((row) => row.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps every id unique across repeated adds and removes", () => {
    let rows = envRowsFrom({});
    for (let index = 0; index < 5; index += 1) {
      rows = addEnvRow(rows);
      rows = removeEnvRow(rows, rows[rows.length - 1]!.id);
      rows = addEnvRow(rows);
    }

    const ids = rows.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("edits only the row it names", () => {
    const rows = addEnvRow(envRowsFrom({ a: "1" }));
    const [first, second] = rows;

    const patched = patchEnvRow(rows, second!.id, { value: "changed" });

    expect(patched[0]!.value).toBe("1");
    expect(patched[1]!.value).toBe("changed");
    expect(patched[0]!.value).not.toBe("changed");
    expect(first!.id).not.toBe(second!.id);
  });

  it("serialises the rows that were actually edited", () => {
    const rows = addEnvRow(envRowsFrom({ tenant_id: "t1" }));
    let next = patchEnvRow(rows, rows[1]!.id, { key: "location", value: "LOC01" });
    next = patchEnvRow(next, rows[0]!.id, { value: "t2" });

    expect(serializeEnvRows(next)).toBe("tenant_id=t2\nlocation=LOC01");
  });

  it("seeds a locked key and never offers to remove it", () => {
    const html = renderToStaticMarkup(
      <EnvEditor
        name="specEnv"
        label="Spec env"
        defaultValue={{ BASE_URL: "https://suite.example.com" }}
        lockedKeys={["BASE_URL"]}
      />,
    );

    expect(html).toContain("BASE_URL=https://suite.example.com");
    expect(html).toContain('readOnly=""');
    expect(html).not.toContain('aria-label="Remove BASE_URL"');
  });

  it("seeds a locked key even when the stored map omits it", () => {
    const html = renderToStaticMarkup(
      <EnvEditor name="specEnv" label="Spec env" lockedKeys={["BASE_URL"]} />,
    );

    expect(html).toContain('value="BASE_URL"');
  });

  it("keeps one blank row after the last row is removed", () => {
    const rows = envRowsFrom({ only: "1" });
    const remaining = removeEnvRow(rows, rows[0]!.id);

    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.key).toBe("");
    expect(remaining[0]!.id).not.toBe(rows[0]!.id);
  });
});

describe("env editor serialisation", () => {
  it("joins rows into the block the server parsers read", () => {
    expect(
      serializeEnvRows([
        { key: "url_demo", value: "https://x" },
        { key: "tenant_id", value: "t1" },
      ]),
    ).toBe("url_demo=https://x\ntenant_id=t1");
  });

  it("drops a row with a blank key, like a line without `=`", () => {
    expect(
      serializeEnvRows([
        { key: "A", value: "1" },
        { key: "   ", value: "ignored" },
      ]),
    ).toBe("A=1");
  });

  it("keeps everything after the first `=` inside a value", () => {
    expect(serializeEnvRows([{ key: "TOKEN", value: "abc=def" }])).toBe("TOKEN=abc=def");
  });

  it("submits a hidden input under the form field it was given", () => {
    const html = renderToStaticMarkup(
      <EnvEditor
        name="specEnv"
        label="Spec env"
        defaultValue={{ location_code: "LOC01" }}
      />,
    );

    expect(html).toContain('type="hidden"');
    expect(html).toContain('name="specEnv"');
    expect(html).toContain("location_code=LOC01");
  });

  it("renders one key input and one value input per variable, plus the add button", () => {
    const html = renderToStaticMarkup(
      <EnvEditor
        name="env"
        label="Spec env"
        defaultValue={{ url_demo: "https://x", tenant_id: "t1" }}
      />,
    );

    expect(html).toContain('aria-label="Spec env key 1"');
    expect(html).toContain('aria-label="Spec env value 1"');
    expect(html).toContain('aria-label="Spec env key 2"');
    expect(html).toContain("Add variable");
  });

  it("starts with one empty row rather than an empty editor", () => {
    const html = renderToStaticMarkup(<EnvEditor name="env" label="Env" />);

    expect(html).toContain('aria-label="Env key 1"');
    expect(html).toContain("0 variables");
  });

  it("offers every dynamic token as an insert chip", () => {
    const html = renderToStaticMarkup(<EnvEditor name="env" label="Env" />);

    for (const token of DYNAMIC_VALUE_TOKENS) {
      expect(html).toContain(`aria-label="Insert {{${token.name}}}"`);
    }
  });

  it("labels the insert panel and what it acts on", () => {
    const html = renderToStaticMarkup(<EnvEditor name="env" label="Env" />);

    expect(html).toContain("Dynamic value");
    expect(html).toContain("inserted at the cursor");
  });

  it("leaves a valid token uncaptioned under its row", () => {
    const html = renderToStaticMarkup(
      <EnvEditor name="env" label="Env" defaultValue={{ ORDER_NO: "PO-{{RANDTIME}}" }} />,
    );

    expect(html).not.toContain("new on every run");
  });

  it("still explains a token that cannot resolve", () => {
    const html = renderToStaticMarkup(
      <EnvEditor name="env" label="Env" defaultValue={{ N: "{{RANDINT:0}}" }} />,
    );

    expect(html).toContain("between 1 and 32");
  });
});

describe("dynamic value inspection", () => {
  it("recognises a token by name or alias", () => {
    expect(isDynamicValueName("RANDTIME")).toBe(true);
    expect(isDynamicValueName("randint")).toBe(true);
    expect(isDynamicValueName("TENANT_ID")).toBe(false);
  });

  it("names a problem without treating an unknown token as one", () => {
    const [known] = dynamicValuesIn("{{RANDINT:0}}");
    expect(known!.problem).toContain("between 1 and 32");

    const [unknown] = dynamicValuesIn("{{NOPE}}");
    expect(unknown!.token_).toBeNull();
    expect(unknown!.problem).toBeNull();
  });
});

describe("read-only env display", () => {
  it("renders one row per variable, sorted", () => {
    const html = renderToStaticMarkup(<EnvTable env={{ b: "2", a: "1" }} />);

    expect(html.indexOf(">a<")).toBeLessThan(html.indexOf(">b<"));
  });

  it("marks a blank value instead of showing nothing", () => {
    const html = renderToStaticMarkup(<EnvTable env={{ token_demo: "" }} />);
    expect(html).toContain("blank");
  });

  it("explains a dynamic value beneath it", () => {
    const html = renderToStaticMarkup(<EnvTable env={{ ORDER_NO: "PO-{{RANDTIME}}" }} />);

    expect(html).toContain("PO-{{RANDTIME}}");
    expect(html).toContain("New on every run");
  });

  it("renders nothing for an empty map", () => {
    expect(renderToStaticMarkup(<EnvTable env={{}} />)).toBe("");
  });
});

describe("secret env masking", () => {
  it("never renders a sensitive value unmasked", () => {
    const html = renderToStaticMarkup(
      <EnvTable env={{ API_TOKEN: "super-secret", tenant_id: "t1" }} />,
    );

    expect(html).not.toContain("super-secret");
    expect(html).toContain("[REDACTED]");
    expect(html).toContain("tenant_id");
  });

  it("masks sensitive defaults before they can round-trip", () => {
    const rows = envRowsFrom({ API_TOKEN: "super-secret", url: "https://x" });
    expect(rows.find((row) => row.key === "API_TOKEN")?.value).toBe("[REDACTED]");
    expect(rows.find((row) => row.key === "url")?.value).toBe("https://x");
  });
});
