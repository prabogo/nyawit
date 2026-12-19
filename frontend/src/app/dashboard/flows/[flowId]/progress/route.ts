import { NextResponse } from "next/server";

import { fetchE2eFlowProgress } from "@/lib/flow-api";
import { jsonResult, requireRouteToken } from "@/server/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ flowId: string }> },
) {
  const access = await requireRouteToken();
  if (!access.ok) {
    return NextResponse.json(
      { error: access.message },
      { status: access.status },
    );
  }

  const { flowId } = await params;
  return jsonResult(await fetchE2eFlowProgress(access.accessToken, flowId));
}
