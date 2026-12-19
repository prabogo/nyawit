import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { Layout } from "../src/components/ui";
import { navTree } from "../src/lib/nav";

function renderSidebar(active: Parameters<typeof navTree>[0]): string {
  const sections = [
    {
      title: "Quality",
      items: navTree(active).map((node) => ({
        id: node.id,
        label: node.label,
        active: node.active,
        ...(node.children
          ? {
              children: node.children.map((child) => ({
                id: child.id,
                label: child.label,
                active: child.active,
              })),
            }
          : {}),
      })),
    },
  ];

  return renderToStaticMarkup(
    <div>
      <Layout>
        <Layout.Sidebar
          brand={{ name: "NYAWIT", service: "Nyari Witness" }}
          sections={sections}
        />
      </Layout>
    </div>,
  );
}

describe("sidebar renders nested navigation", () => {
  it("expands the Integration group for its sections", () => {
    const html = renderSidebar("runs");

    expect(html).toContain("Integration");
    expect(html).toContain("Suites");
    expect(html).toContain("Specs");
    expect(html).toContain("Integration runs");
    expect(html).toContain("Review");
    expect(html).toContain("Sign-offs");
  });

  it("marks the active group as expandable for assistive technology", () => {
    const html = renderSidebar("flow-runs");

    expect(html).toContain('aria-expanded="true"');
  });

  it("renders the dashboard without expanding any group", () => {
    const html = renderSidebar("dashboard");

    expect(html).toContain("Dashboard");
    expect(html).toContain("Integration");
    expect(html).not.toContain("Specs");
    expect(html).not.toContain("Flows");
  });

  it("expands the E2E group into Flows and Flow runs", () => {
    const html = renderSidebar("flows");

    expect(html).toContain("E2E");
    expect(html).toContain("Flows");
    expect(html).toContain("Flow runs");
  });
});
