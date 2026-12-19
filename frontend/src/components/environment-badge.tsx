import { Badge } from "./ui";

export function EnvironmentBadge({
  environment,
}: {
  environment: string | null | undefined;
}) {
  return <Badge variant="info">{environment ?? "dev"}</Badge>;
}