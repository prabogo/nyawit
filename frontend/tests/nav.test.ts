import { describe, expect, it } from "bun:test";

import {
  breadcrumbFor,
  navTree,
  sectionForPath,
  type PortalSection,
} from "../src/lib/nav";


describe("breadcrumb trails", () => {
  it("makes the dashboard its own crumb", () => {
    expect(breadcrumbFor("dashboard")).toEqual([{ label: "Dashboard" }]);
  });

  it("appends a trailing label to the dashboard", () => {
    expect(breadcrumbFor("dashboard", "Anything")).toEqual([
      { label: "Dashboard", href: "/dashboard" },
      { label: "Anything" },
    ]);
  });

  it("shows integration runs under the Integration group", () => {
    expect(breadcrumbFor("runs")).toEqual([
      { label: "NYAWIT", href: "/dashboard" },
      { label: "Integration", href: "/dashboard/suites" },
      { label: "Integration runs" },
    ]);
  });

  it("keeps a suite name on the trail, unlinked as the current page", () => {
    expect(breadcrumbFor("suites", "Demo")).toEqual([
      { label: "NYAWIT", href: "/dashboard" },
      { label: "Suites", href: "/dashboard/suites" },
      { label: "Demo" },
    ]);
  });

  it("walks the E2E flows hierarchy", () => {
    expect(breadcrumbFor("flow-runs")).toEqual([
      { label: "NYAWIT", href: "/dashboard" },
      { label: "E2E", href: "/dashboard/flows" },
      { label: "Flow runs" },
    ]);
  });

  it("collapses a group crumb that shares its child's URL", () => {
    expect(breadcrumbFor("flows")).toEqual([
      { label: "NYAWIT", href: "/dashboard" },
      { label: "Flows" },
    ]);
  });

  it("leaves only the last crumb unlinked", () => {
    const trail = breadcrumbFor("specs", "Reserve Stock");

    trail.slice(0, -1).forEach((crumb) => expect(crumb.href).toBeTruthy());
    expect(trail[trail.length - 1].href).toBeUndefined();
  });
});

describe("section for a path", () => {
  const cases: [string, PortalSection][] = [
    ["/dashboard", "dashboard"],
    ["/dashboard/suites", "suites"],
    ["/dashboard/suites/new", "suites"],
    ["/dashboard/specs/s1/edit", "specs"],
    ["/dashboard/environments", "environments"],
    ["/dashboard/assets", "assets"],
    ["/dashboard/assets/a1", "assets"],
    ["/dashboard/runs/r1", "runs"],
    ["/dashboard/review", "review"],
    ["/dashboard/cycles/c1", "review"],
    ["/dashboard/signoffs", "signoffs"],
    ["/dashboard/signoffs/s1", "signoffs"],
    ["/dashboard/flows", "flows"],
    ["/dashboard/flows/new", "flows"],
    ["/dashboard/flows/f1/edit", "flows"],
    ["/dashboard/flows/runs", "flow-runs"],
    ["/dashboard/flows/runs/r1", "flow-runs"],
    ["/dashboard/mcp", "mcp"],
  ];

  it.each(cases)("maps %s to %s", (path, section) => {
    expect(sectionForPath(path)).toBe(section);
  });
});

describe("sidebar tree", () => {
  it("groups suites, specs, integration runs, review and sign-offs under Integration", () => {
    const tree = navTree("dashboard");

    expect(tree.map((node) => node.id)).toEqual([
      "dashboard",
      "integration",
      "e2e",
      "assets",
      "environments",
      "mcp",
    ]);
    const integration = tree.find((node) => node.id === "integration");
    expect(integration?.label).toBe("Integration");
    expect(integration?.href).toBe("/dashboard/suites");
    expect(integration?.children?.map((node) => node.id)).toEqual([
      "suites",
      "specs",
      "runs",
      "review",
      "signoffs",
    ]);
    expect(integration?.children?.map((node) => node.label)).toEqual([
      "Suites",
      "Specs",
      "Integration runs",
      "Review",
      "Sign-offs",
    ]);
    expect(integration?.children?.every((node) => !node.children)).toBe(true);
    expect(tree.slice(-3).map((node) => node.id)).toEqual([
      "assets",
      "environments",
      "mcp",
    ]);
    expect(tree.find((node) => node.id === "e2e")?.children?.map((node) => node.label)).toEqual(["Flows", "Flow runs"]);
  });

  it("marks the current integration section and its group active", () => {
    const tree = navTree("runs");
    const integration = tree.find((node) => node.id === "integration");
    const runs = integration?.children?.find((node) => node.id === "runs");

    expect(integration?.active).toBe(true);
    expect(integration?.current).toBe(false);
    expect(runs?.active).toBe(true);
    expect(runs?.current).toBe(true);
    expect(tree.find((node) => node.id === "e2e")?.active).toBe(false);
  });

  it("highlights nothing when the section is unknown", () => {
    const tree = navTree(undefined);

    expect(tree.every((node) => !node.active)).toBe(true);
    expect(tree.find((node) => node.id === "integration")?.children?.every((child) => !child.active)).toBe(true);
    expect(tree.find((node) => node.id === "e2e")?.children?.every((child) => !child.active)).toBe(true);
  });

  it("keeps suite runs and flow runs independent", () => {
    const tree = navTree("flow-runs");
    const integration = tree.find((node) => node.id === "integration");
    const runs = integration?.children?.find((node) => node.id === "runs");

    expect(integration?.active).toBe(false);
    expect(runs?.active).toBe(false);
    expect(tree.find((node) => node.id === "e2e")?.active).toBe(true);
  });

  it("expands the flows group for a flow run report", () => {
    const tree = navTree("flow-runs");
    const e2e = tree.find((node) => node.id === "e2e");

    expect(e2e?.active).toBe(true);
    expect(e2e?.current).toBe(false);
    expect(e2e?.children?.find((node) => node.id === "flow-runs")).toEqual(
      expect.objectContaining({ active: true, current: true }),
    );
  });

  it("expands the flows group for the flow list too", () => {
    const tree = navTree("flows");
    const e2e = tree.find((node) => node.id === "e2e");

    expect(e2e?.active).toBe(true);
    expect(e2e?.current).toBe(false);
    expect(e2e?.children?.find((node) => node.id === "flows")).toEqual(
      expect.objectContaining({ active: true, current: true }),
    );
  });

  it("gives every node a href, so a leaf is always reachable", () => {
    const walk = (nodes: ReturnType<typeof navTree>): string[] =>
      nodes.flatMap((node) => [node.href, ...walk(node.children ?? [])]);

    const hrefs = walk(navTree("dashboard"));
    expect(hrefs).toEqual([
      "/dashboard",
      "/dashboard/suites",
      "/dashboard/suites",
      "/dashboard/specs",
      "/dashboard/runs",
      "/dashboard/review",
      "/dashboard/signoffs",
      "/dashboard/flows",
      "/dashboard/flows",
      "/dashboard/flows/runs",
      "/dashboard/assets",
      "/dashboard/environments",
      "/dashboard/mcp",
    ]);
  });
});
