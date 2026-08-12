import { NextResponse } from "next/server";
import { DEMO_USERS } from "@/lib/fake-db";

export async function GET() {
  return NextResponse.json({
    user: DEMO_USERS[0],
    organizations: [
      { id: "org-a", name: "Acme AI", role: "owner", callsUsed: 18, callsAllowed: 100 },
      { id: "org-b", name: "Beta Labs", role: "viewer", callsUsed: 8, callsAllowed: 50 }
    ]
  });
}