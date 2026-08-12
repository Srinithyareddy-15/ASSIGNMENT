import { NextRequest, NextResponse } from "next/server";
import { approveStep } from "@/lib/fake-runner";

export async function POST(request: NextRequest) {
  const body = await request.json();
  const result = approveStep(body.runId, body.stepId, body.userId || "user-a");
  return NextResponse.json(result, { status: result.ok ? 200 : 403 });
}