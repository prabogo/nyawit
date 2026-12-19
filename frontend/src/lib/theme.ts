export type ThemeName = "light" | "dark";

export function parseThemeCookie(cookieHeader: string): ThemeName {
  const match = /(?:^|;\s*)theme=([^;]+)/.exec(cookieHeader);
  return match?.[1] === "dark" ? "dark" : "light";
}
