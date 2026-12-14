import { NextResponse } from "next/server";
import { NO_STORE, deleteChat, getChat, resumeChat, upsertGroup } from "@/lib/agentchat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Group management. Body: { action: "save", id?, title, members, prompt, mode, maxHops }
//                         | { action: "resume", id }   (reset the agent-to-agent hop counter)
//                         | { action: "delete", id }
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const action = String(body.action || "save");
    if (action === "save") {
      const title = String(body.title || "").trim();
      if (!title) throw new Error("title required");
      const members = Array.isArray(body.members) ? body.members.map(String) : [];
      const chat = upsertGroup({
        id: body.id ? String(body.id) : undefined, title, members, prompt: String(body.prompt || ""),
        mode: "mention", maxHops: Number(body.maxHops ?? 300),
      });
      return NextResponse.json({ id: chat.id }, { headers: NO_STORE });
    }
    const id = String(body.id || "");
    if (!getChat(id)) throw new Error("unknown chat");
    if (action === "resume") resumeChat(id);
    else if (action === "delete") deleteChat(id);
    else throw new Error("unknown action");
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
  }
}
