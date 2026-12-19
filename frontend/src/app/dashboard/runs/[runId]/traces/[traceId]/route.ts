import { fetchRunTrace } from "@/lib/backend";
import {
  requireRouteToken,
  upstreamResponse,
} from "@/server/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ runId: string; traceId: string }> },
) {
  const access = await requireRouteToken();
  if (!access.ok) {
    return new Response(access.message, { status: access.status });
  }

  const { runId, traceId } = await params;
  const upstream = await fetchRunTrace(access.accessToken, runId, traceId);
  if (!upstream) {
    return new Response("Trace not found", { status: 404 });
  }

  return upstreamResponse(upstream, {
    contentType: "application/zip",
    cacheControl: "private, max-age=3600",
  });
}
