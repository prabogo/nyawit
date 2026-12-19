import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { Combobox } from "../src/components/combobox";

describe("Combobox submit contract", () => {
  const options = [
    { value: "api", label: "API / service" },
    { value: "web", label: "Web app" },
  ];

  it("submits a hidden input with the field name and the selected value", () => {
    const html = renderToStaticMarkup(
      <Combobox name="target" options={options} defaultValue="api" />,
    );

    expect(html).toContain('type="hidden"');
    expect(html).toContain('name="target"');
    expect(html).toContain('value="api"');
  });

  it("defaults to an empty value — the caller decides the fallback", () => {
    const html = renderToStaticMarkup(<Combobox name="target" options={options} />);
    expect(html).toContain('value=""');
  });

  it("submits whatever value was selected, so the server action sees one field", () => {
    const html = renderToStaticMarkup(
      <Combobox name="repositoryId" options={options} defaultValue="web" />,
    );
    expect(html).toContain('name="repositoryId"');
    expect(html).toContain('value="web"');
    expect(html).not.toContain('name="target"');
  });

  it("renders the design system Autocomplete as the picker", () => {
    const html = renderToStaticMarkup(
      <Combobox name="target" options={options} defaultValue="api" label="Target" />,
    );
    expect(html).toContain('data-testid="autocomplete-root"');
  });
});
