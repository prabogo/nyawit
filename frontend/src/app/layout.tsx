import type { Metadata } from "next";
import { cookies } from "next/headers";

import { parseThemeCookie } from "@/lib/theme";
import { ThemeProvider } from "@/components/ui";
import { DesktopTitlebar } from "@/components/desktop-titlebar";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Nyari Witness",
    template: "%s · Nyari Witness",
  },
  description:
    "Quality assurance portal for test planning, execution and reporting.",
  icons: {
    icon: [
      { url: "/favicon/favicon.ico", sizes: "any" },
      { url: "/favicon/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon/favicon-96x96.png", sizes: "96x96", type: "image/png" },
    ],
    shortcut: "/favicon/favicon.ico",
    apple: [
      {
        url: "/favicon/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
  manifest: "/favicon/site.webmanifest",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const cookieStore = await cookies();
  const theme = parseThemeCookie(cookieStore.toString());
  const isDark = theme === "dark";

  return (
    <html
      lang="en"
      className="h-full antialiased"
      data-theme={isDark ? "dark" : undefined}
    >
      <body className="min-h-full bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-50">
        <DesktopTitlebar />
        <ThemeProvider appearance={isDark ? "dark" : "light"}>
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
