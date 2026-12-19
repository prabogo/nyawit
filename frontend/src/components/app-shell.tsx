"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";

import { navTree, type NavNode, type PortalSection } from "@/lib/nav";
import {
  Layout,
  type BreadcrumbItem,
  type SidebarNavItemData,
  type SidebarSectionData,
  type UserData,
  type UserMenuItem,
} from "./ui";
import {
  DashboardIcon,
  IntegrationIcon,
  LayersIcon,
  SpecIcon,
  EnvironmentIcon,
  RouteIcon,
  WorkflowIcon,
  RunsIcon,
  RepositoryIcon,
  GuideIcon,
  McpIcon,
  IssuesIcon,
} from "./icons";


const SECTION_ICONS: Record<PortalSection, ReactNode> = {
  dashboard: <DashboardIcon />,
  integration: <IntegrationIcon />,
  suites: <LayersIcon />,
  specs: <SpecIcon />,
  environments: <EnvironmentIcon />,
  assets: <RepositoryIcon />,
  runs: <RunsIcon />,
  review: <IssuesIcon />,
  signoffs: <GuideIcon />,
  e2e: <RouteIcon />,
  flows: <WorkflowIcon />,
  "flow-runs": <RunsIcon />,
  mcp: <McpIcon />,
};

export type ShellMenuItem = Pick<UserMenuItem, "label" | "href" | "danger" | "separator">;

export function AppShell({
  children,
  breadcrumb,
  active,
  user,
  menuItems,
  signOutAction,
}: {
  children: ReactNode;
  breadcrumb: BreadcrumbItem[];
  active: string;
  user: { name: string; email?: string };
  menuItems?: ShellMenuItem[];
  signOutAction?: (formData: FormData) => Promise<void>;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [signingOut, setSigningOut] = useState(false);

  const toNavItem = (node: NavNode): SidebarNavItemData => ({
    id: node.id,
    label: node.label,
    icon: SECTION_ICONS[node.id],
    active: node.active,
    onClick: () => router.push(node.href),
    ...(node.children
      ? { children: node.children.map(toNavItem) }
      : {}),
  });

  const sections: SidebarSectionData[] = [
    {
      title: "Quality",
      items: navTree(active).map(toNavItem),
    },
  ];

  const userData: UserData = {
    name: user.name,
    email: user.email,
    menuItems: (menuItems ?? []).map((item) => ({ ...item })),
  };

  return (
    <div className="app-shell h-screen">
      <Layout>
        <Layout.Header
          breadcrumb={breadcrumb}
          user={userData}
          {...(signOutAction
            ? {
                onLogout: () => {
                  setSigningOut(true);
                  formRef.current?.requestSubmit();
                },
                signOutPending: signingOut,
              }
            : {})}
        />
        <Layout.Sidebar
          brand={{
            name: "NYAWIT",
            service: "Nyari Witness",
            href: "/dashboard",
            iconSrc: "/favicon/favicon.svg",
          }}
          sections={sections}
        />
        <Layout.Content maxWidth="2xl">{children}</Layout.Content>
        <Layout.Footer copyright={`© ${new Date().getFullYear()} NYAWIT`} />
      </Layout>

      {signOutAction ? (
        <form ref={formRef} action={signOutAction} className="hidden" aria-hidden>
          <button type="submit" tabIndex={-1} />
        </form>
      ) : null}
    </div>
  );
}
