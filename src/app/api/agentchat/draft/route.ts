import { NextResponse } from "next/server";
import { NO_STORE, findDm, getAgent, getDraft, KEV, setDraft } from "@/lib/agentchat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Composer drafts for the Agent Chat tab (Kev 11-27: typed text must survive navigation and
// follow the user across devices, so it lives server-side, keyed per chat).
// "agent:<id>" keys resolve to that DM's id once the DM exists, so the pre-DM and post-DM
// draft share one slot; before the DM exists the raw key is used.
function resolveKey(raw: string): string {
  const key = String(raw || "");
  if (key.startsWith("agent:")) {
    const id = key.slice(6);
    if (getAgent(id) && !id.includes(":")) return findDm(id, KEV) || key;
  }
  return key;
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const key = resolveKey(url.searchParams.get("chat") || "");
    if (!key) return NextResponse.json({ error: "missing chat" }, { status: 400, headers: NO_STORE });
    return NextResponse.json({ text: getDraft(key) }, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500, headers: NO_STORE });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const key = resolveKey(String(body.chat || ""));
    if (!key) return NextResponse.json({ error: "missing chat" }, { status: 400, headers: NO_STORE });
    setDraft(key, String(body.text || ""));
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 400, headers: NO_STORE });
  }
}