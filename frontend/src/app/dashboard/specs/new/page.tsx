import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function NewSpecPage({
  searchParams,
}: {
  searchParams: Promise<{ suite?: string }>;
}) {
  const params = await searchParams;
  const query = params.suite
    ? `?suite=${encodeURIComponent(params.suite)}`
    : "";
  redirect(`/dashboard/specs/builder${query}`);
}
