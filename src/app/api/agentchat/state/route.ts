import { NextResponse } from "next/server";
import { NO_STORE, uiState } from "@/lib/agentchat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    return NextResponse.json(uiState(), { headers: NO_STORE });
  } catch (e) {
    console.error("agentchat state:", e);
    return NextResponse.json({ error: String(e) }, { status: 500, headers: NO_STORE });
  }
}
