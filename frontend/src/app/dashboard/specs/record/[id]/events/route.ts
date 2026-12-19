import { NextResponse } from "next/server";

import { fetchRecording } from "@/lib/backend";
import { jsonResult, requireRouteToken } from "@/server/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const access = await requireRouteToken();
  if (!access.ok) {
    return NextResponse.json(
      { error: access.message },
      { status: access.status },
    );
  }

  const { id } = await params;
  const since = Number(new URL(request.url).searchParams.get("since") ?? 0);
  return jsonResult(
    await fetchRecording(
      access.accessToken,
      id,
      Number.isFinite(since) ? Math.max(0, since) : 0,
    ),
  );
}
