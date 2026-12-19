export const DEFAULT_PORTAL_GROUPS = ["nyawit-admins"];

export function parseGroups(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((group) => group.trim())
    .filter(Boolean);
}

export function resolvePortalGroups(value = process.env.PORTAL_GROUPS): string[] {
  const configured = parseGroups(value);
  return configured.length > 0 ? configured : [...DEFAULT_PORTAL_GROUPS];
}

export function isPortalMember(
  groups: readonly string[] | undefined,
  required: readonly string[] = resolvePortalGroups(),
): boolean {
  return (groups ?? []).some((group) => required.includes(group));
}
