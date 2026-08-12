import { NextRequest, NextResponse } from "next/server";
import { createWorkflow, getWorkflowsForOrg } from "@/lib/fake-db";
import type { WorkflowInput } from "@/lib/types";

export async function GET(request: NextRequest) {
  const orgId = request.nextUrl.searchParams.get("orgId") || "org-a";
  return NextResponse.json({ workflows: getWorkflowsForOrg(orgId) });
}

export async function POST(request: NextRequest) {
  const body = (await request.json()) as WorkflowInput;
  const workflow = createWorkflow(body);
  return NextResponse.json({ workflow }, { status: 201 });
}