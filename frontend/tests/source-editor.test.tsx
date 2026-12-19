import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { SourceEditor } from "../src/components/source-editor";

describe("SourceEditor", () => {
  const source = 'cy.visit("/")\n// note\nlet x = 1';

  it("renders a textarea with the form field name and the whole value", () => {
    const html = renderToStaticMarkup(
      <SourceEditor name="content" defaultValue={source} />,
    );

    expect(html).toContain("<textarea");
    expect(html).toContain('name="content"');
    expect(html).toContain("cy.visit(&quot;/&quot;)");
  });

  it("colours the source in a layer that cannot be submitted or read out", () => {
    const html = renderToStaticMarkup(
      <SourceEditor name="content" defaultValue={source} label="Source" />,
    );

    expect(html).toContain("<pre");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("text-success-700");
    expect(html).toContain("text-neutral-400");
    expect(html).toContain("text-primary-600");
    expect(html.match(/name="content"/g)).toHaveLength(1);
  });

  it("renders line numbers for every line", () => {
    const html = renderToStaticMarkup(
      <SourceEditor name="content" defaultValue={source} />,
    );

    expect(html).toContain(">1</div>");
    expect(html).toContain(">3</div>");
  });

  it("uses the placeholder only on the textarea, never as content", () => {
    const html = renderToStaticMarkup(
      <SourceEditor name="content" placeholder="Spec source" />,
    );

    expect(html).toContain('placeholder="Spec source"');
    expect(html).not.toContain(">Spec source<");
  });
});
