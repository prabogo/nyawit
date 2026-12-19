import { fetchRunScreenshot } from "@/lib/backend";
import {
  requireRouteToken,
  upstreamResponse,
} from "@/server/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ runId: string; shotId: string }> },
) {
  const access = await requireRouteToken();
  if (!access.ok) {
    return new Response(access.message, { status: access.status });
  }

  const { runId, shotId } = await params;
  const upstream = await fetchRunScreenshot(access.accessToken, runId, shotId);
  if (!upstream) {
    return new Response("Screenshot not found", { status: 404 });
  }

  return upstreamResponse(upstream, {
    contentType: "image/png",
    cacheControl: "private, max-age=3600",
  });
}
