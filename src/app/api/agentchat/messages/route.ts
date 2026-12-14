import { NextResponse } from "next/server";
import { NO_STORE, getChat, markRead, messagesFor } from "@/lib/agentchat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET ?chat=<id>[&before=<messageId>][&limit=n] — newest page by default; marks the chat read.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const chat = url.searchParams.get("chat") || "";
  if (!getChat(chat)) return NextResponse.json({ error: "unknown chat" }, { status: 404, headers: NO_STORE });
  const before = Number(url.searchParams.get("before")) || null;
  const limit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit") || 150)));
  const messages = messagesFor(chat, before, limit);
  if (!before) markRead(chat);
  return NextResponse.json({ messages, hasMore: messages.length === limit }, { headers: NO_STORE });
}
