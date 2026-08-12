import { NextRequest, NextResponse } from "next/server";
import { startFakeRun } from "@/lib/fake-runner";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ workflowId: string }> }
) {
  const { workflowId } = await params;
  const body = await request.json().catch(() => ({}));
  const result = startFakeRun(workflowId, "user-a", { trigger: "webhook", payload: body });
  return NextResponse.json(result, { status: result.ok ? 200 : 403 });
}