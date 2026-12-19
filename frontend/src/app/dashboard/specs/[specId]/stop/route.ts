import { NextResponse } from "next/server";

import { cancelSpecRun } from "@/lib/backend";
import { jsonResult, requireRouteToken } from "@/server/route-helpers";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ specId: string }> },
) {
  const access = await requireRouteToken();
  if (!access.ok) {
    return NextResponse.json(
      { error: access.message },
      { status: access.status },
    );
  }

  const { specId } = await params;
  return jsonResult(await cancelSpecRun(access.accessToken, specId));
}
