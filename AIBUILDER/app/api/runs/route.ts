import { NextRequest, NextResponse } from "next/server";
import { startFakeRun } from "@/lib/fake-runner";

export async function POST(request: NextRequest) {
  const body = await request.json();
  const result = startFakeRun(body.workflowId, body.userId || "user-a");
  return NextResponse.json(result, { status: result.ok ? 200 : 403 });
}