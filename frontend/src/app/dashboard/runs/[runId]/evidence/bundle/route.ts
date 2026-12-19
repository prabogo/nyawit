import { fetchRunEvidenceBundle } from "@/lib/backend";
import {
  requireRouteToken,
  upstreamResponse,
} from "@/server/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ runId: string }> },
) {
  const access = await requireRouteToken();
  if (!access.ok) {
    return new Response(access.message, { status: access.status });
  }

  const { runId } = await params;
  const upstream = await fetchRunEvidenceBundle(access.accessToken, runId);
  if (!upstream) {
    return new Response("Evidence bundle not found", { status: 404 });
  }

  return upstreamResponse(upstream, {
    contentType: "application/zip",
    contentDisposition: `attachment; filename="nyawit-${runId}.zip"`,
    forwardHeaders: ["x-evidence-digest"],
    cacheControl: "private, max-age=300",
  });
}
