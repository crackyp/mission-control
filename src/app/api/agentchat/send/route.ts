import { NextResponse } from "next/server";
import { NO_STORE, attachmentsFromIds, ensureDm, getAgent, getChat, KEV, markRead, postFromKev, setDraft } from "@/lib/agentchat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Kev's messages from the Agent Chat tab. Body: { chat, text, attachments?: [fileId], replyTo? }.
// chat may be "agent:<id>" to open (or reuse) the DM with that agent.
export async function POST(req: Request) {
  try {
    const body = await req.json();
    let chatId = String(body.chat || "");
    if (chatId.startsWith("agent:")) {
      const id = chatId.slice(6);
      if (!getAgent(id)) throw new Error("unknown agent");
      chatId = ensureDm(id, KEV).id;
    }
    if (!getChat(chatId)) throw new Error("unknown chat");
    const text = String(body.text || "");
    const attachments = attachmentsFromIds(body.attachments);
    if (!text.trim() && !attachments.length) throw new Error("empty message");
    const message = postFromKev(chatId, text, attachments, Number(body.replyTo) || null);
    markRead(chatId);
    if (!body.keepDraft) setDraft(chatId, ""); // the message went out — the stored composer draft is spent
    return NextResponse.json({ message }, { headers: NO_STORE });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
  }
}
