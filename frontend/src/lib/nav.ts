import type { BreadcrumbItem } from "@/components/ui";

export type PortalSection =
  | "dashboard"
  | "integration"
  | "suites"
  | "specs"
  | "environments"
  | "assets"
  | "runs"
  | "review"
  | "signoffs"
  | "e2e"
  | "flows"
  | "flow-runs"
  | "mcp";

type SectionInfo = {
  label: string;
  href: string;
  parent?: PortalSection;
};

const SECTIONS: Record<PortalSection, SectionInfo> = {
  dashboard: { label: "Dashboard", href: "/dashboard" },
  integration: { label: "Integration", href: "/dashboard/suites" },
  suites: {
    label: "Suites",
    href: "/dashboard/suites",
    parent: "integration",
  },
  specs: { label: "Specs", href: "/dashboard/specs", parent: "integration" },
  environments: { label: "Environments", href: "/dashboard/environments" },
  assets: { label: "Files", href: "/dashboard/assets" },
  runs: {
    label: "Integration runs",
    href: "/dashboard/runs",
    parent: "integration",
  },
  review: { label: "Review", href: "/dashboard/review", parent: "integration" },
  signoffs: {
    label: "Sign-offs",
    href: "/dashboard/signoffs",
    parent: "integration",
  },
  e2e: { label: "E2E", href: "/dashboard/flows" },
  flows: { label: "Flows", href: "/dashboard/flows", parent: "e2e" },
  "flow-runs": {
    label: "Flow runs",
    href: "/dashboard/flows/runs",
    parent: "e2e",
  },
  mcp: { label: "MCP", href: "/dashboard/mcp" },
};

const NAV_ORDER: readonly PortalSection[] = [
  "dashboard",
  "integration",
  "suites",
  "specs",
  "runs",
  "review",
  "signoffs",
  "e2e",
  "flows",
  "flow-runs",
  "assets",
  "environments",
  "mcp",
];

export type NavNode = {
  id: PortalSection;
  label: string;
  href: string;
  active: boolean;
  current: boolean;
  children?: NavNode[];
};

export function navTree(active?: PortalSection | string | null): NavNode[] {
  const node = (section: PortalSection): NavNode => {
    const info = SECTIONS[section];
    const children = NAV_ORDER.filter(
      (candidate) => SECTIONS[candidate].parent === section,
    ).map(node);

    return {
      id: section,
      label: info.label,
      href: info.href,
      current: section === active,
      active: section === active || children.some((child) => child.active),
      ...(children.length > 0 ? { children } : {}),
    };
  };

  return NAV_ORDER.filter((section) => SECTIONS[section].parent === undefined).map(
    node,
  );
}

export function breadcrumbFor(
  section: PortalSection,
  trailing?: string,
): BreadcrumbItem[] {
  if (section === "dashboard") {
    return trailing
      ? [
          { label: "Dashboard", href: "/dashboard" },
          { label: trailing },
        ]
      : [{ label: "Dashboard" }];
  }

  const chain: SectionInfo[] = [];
  for (
    let current: PortalSection | undefined = section;
    current !== undefined;
    current = SECTIONS[current].parent
  ) {
    const info = SECTIONS[current];
    if (chain[0]?.href !== info.href) chain.unshift(info);
  }

  const trail: BreadcrumbItem[] = [
    { label: "NYAWIT", href: "/dashboard" },
    ...chain.map((entry) => ({ label: entry.label, href: entry.href })),
  ];

  if (trailing) {
    trail.push({ label: trailing });
  } else {
    const last = trail[trail.length - 1];
    trail[trail.length - 1] = { label: last.label };
  }

  return trail;
}

export function sectionForPath(pathname: string): PortalSection {
  if (pathname.startsWith("/dashboard/suites")) return "suites";
  if (pathname.startsWith("/dashboard/specs")) return "specs";
  if (pathname.startsWith("/dashboard/environments")) return "environments";
  if (pathname.startsWith("/dashboard/assets")) return "assets";
  if (pathname.startsWith("/dashboard/runs")) return "runs";
  if (pathname.startsWith("/dashboard/review")) return "review";
  if (pathname.startsWith("/dashboard/cycles")) return "review";
  if (pathname.startsWith("/dashboard/signoffs")) return "signoffs";
  if (pathname.startsWith("/dashboard/flows/runs")) return "flow-runs";
  if (pathname.startsWith("/dashboard/flows")) return "flows";
  if (pathname.startsWith("/dashboard/mcp")) return "mcp";
  return "dashboard";
}
