export type Environment = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  createdAt: string | null;
  updatedAt: string | null;
};

export type EnvironmentOption = { value: string; label: string };

export const DEFAULT_ENVIRONMENT_KEY = "dev";

export const DEFAULT_ENVIRONMENTS: Environment[] = [
  {
    id: "env_dev",
    key: "dev",
    name: "Dev",
    description: null,
    isDefault: true,
    createdAt: null,
    updatedAt: null,
  },
  {
    id: "env_staging",
    key: "staging",
    name: "Staging",
    description: null,
    isDefault: false,
    createdAt: null,
    updatedAt: null,
  },
  {
    id: "env_prod",
    key: "prod",
    name: "Prod",
    description: null,
    isDefault: false,
    createdAt: null,
    updatedAt: null,
  },
];

export function normaliseEnvironmentKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function environmentOptions(
  environments: readonly Environment[],
): EnvironmentOption[] {
  return environments.map((environment) => ({
    value: environment.key,
    label: environment.name,
  }));
}

export function environmentLabel(
  key: string | null | undefined,
  environments: readonly Environment[],
): string {
  if (!key) {
    return "Unknown";
  }
  return (
    environments.find((environment) => environment.key === key)?.name ?? key
  );
}

export function defaultEnvironmentKey(
  environments: readonly Environment[],
): string {
  return (
    environments.find((environment) => environment.isDefault)?.key ??
    environments[0]?.key ??
    DEFAULT_ENVIRONMENT_KEY
  );
}