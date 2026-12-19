export function isLocalAuthMode(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.AUTH_MODE === "local";
}

export const LOCAL_DEFAULT_USERNAME = "Local user";
