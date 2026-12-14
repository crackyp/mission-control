import { NextResponse } from "next/server";
import { NO_STORE, broadcast, db, getAgent, newToken } from "@/lib/agentchat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Agent roster. Body: { action: "create", id, name, box, profile }  -> returns the new token once
//                    | { action: "update", id, name?, color?, enabled? }
//                    | { action: "rotate", id }                       -> returns a fresh token
//                    | { action: "delete", id }   -> removes the agent, its DMs, and its group memberships
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const action = String(body.action || "");
    const id = String(body.id || "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(id) || id === "kev" || id === "system") throw new Error("bad agent id");
    if (action === "create") {
      if (getAgent(id)) throw new Error("agent exists");
      const token = newToken();
      db().prepare("INSERT INTO agents (id, name, box, profile, token, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, String(body.name || id), String(body.box || ""), String(body.profile || "default"), token, Date.now());
      broadcast({ type: "agents" });
      return NextResponse.json({ id, token }, { headers: NO_STORE });
    }
    const agent = getAgent(id);
    if (!agent) throw new Error("unknown agent");
    if (action === "update") {
      db().prepare("UPDATE agents SET name = ?, color = ?, enabled = ? WHERE id = ?").run(
        String(body.name ?? agent.name), String(body.color ?? agent.color),
        body.enabled === undefined ? agent.enabled : body.enabled ? 1 : 0, id);
      broadcast({ type: "agents" });
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }
    if (action === "delete") {
      const d = db();
      d.exec("BEGIN");
      try {
        const chats = d.prepare("SELECT id, kind, members FROM chats").all() as { id: string; kind: string; members: string }[];
        for (const c of chats) {
          const members = JSON.parse(c.members) as string[];
          if (!members.includes(id)) continue;
          if (c.kind === "dm") {
            d.prepare("DELETE FROM deliveries WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)").run(c.id);
            d.prepare("DELETE FROM messages WHERE chat_id = ?").run(c.id);
            d.prepare("DELETE FROM reads WHERE chat_id = ?").run(c.id);
            d.prepare("DELETE FROM chats WHERE id = ?").run(c.id);
          } else {
            d.prepare("UPDATE chats SET members = ? WHERE id = ?").run(JSON.stringify(members.filter((m) => m !== id)), c.id);
          }
        }
        d.prepare("DELETE FROM deliveries WHERE agent_id = ?").run(id);
        d.prepare("DELETE FROM agent_models WHERE agent_id = ?").run(id);
        d.prepare("DELETE FROM agents WHERE id = ?").run(id);
        d.exec("COMMIT");
      } catch (e) { d.exec("ROLLBACK"); throw e; }
      broadcast({ type: "agents" });
      broadcast({ type: "chats" });
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }
    if (action === "rotate") {
      const token = newToken();
      db().prepare("UPDATE agents SET token = ? WHERE id = ?").run(token, id);
      return NextResponse.json({ id, token }, { headers: NO_STORE });
    }
    throw new Error("unknown action");
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: message }, { status: 400, headers: NO_STORE });
  }
}
