import { fetchAssetContent } from "@/lib/backend";
import {
  requireRouteToken,
  upstreamResponse,
} from "@/server/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ assetId: string }> },
) {
  const access = await requireRouteToken();
  if (!access.ok) {
    return new Response(access.message, { status: access.status });
  }

  const { assetId } = await params;
  const upstream = await fetchAssetContent(access.accessToken, assetId);
  if (!upstream) {
    return new Response("File not found", { status: 404 });
  }

  const response = upstreamResponse(upstream, {
    contentType: "application/octet-stream",
    cacheControl: "private, max-age=300",
    contentDisposition: "attachment",
  });
  const disposition = response.headers.get("content-disposition");
  if (!disposition || !/^attachment\b/i.test(disposition)) {
    response.headers.set(
      "content-disposition",
      disposition ? disposition.replace(/^[^;]+/, "attachment") : "attachment",
    );
  }
  response.headers.set("content-security-policy", "sandbox; default-src 'none'");
  response.headers.set("x-content-type-options", "nosniff");
  return response;
}
