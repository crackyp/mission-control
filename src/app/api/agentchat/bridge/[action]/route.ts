import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import { join } from "path";
import {
  NO_STORE, ackDeliveries, attachmentsFromIds, bearer, deleteFromAgent, editFromAgent, filesDir, hello,
  pendingEvents, postFromAgent, recordFile, recordModel, rosterFor, setModelChoices, setStatus, touch, waitForDelivery,
} from "@/lib/agentchat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The Hermes "missioncontrol" platform plugin's side of Agent Chat. Every call carries the agent's
// own token (Authorization: Bearer mca_...); the token decides who is speaking.

const MAX_UPLOAD = 100 * 1024 * 1024;

function err(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

export async function GET(req: Request, { params }: { params: { action: string } }) {
  const agent = bearer(req);
  if (!agent) return err("bad token", 401);
  if (params.action !== "poll") return err("not found", 404);
  const url = new URL(req.url);
  const ack = Number(url.searchParams.get("ack") || 0);
  const wait = Math.max(0, Math.min(30, Number(url.searchParams.get("wait") || 25)));
  if (ack) ackDeliveries(agent, ack);
  touch(agent);
  let events = pendingEvents(agent);
  if (!events.length && wait > 0) {
    await waitForDelivery(agent.id, wait * 1000, req.signal);
    events = pendingEvents(agent);
  }
  touch(agent);
  return NextResponse.json({ events, ...rosterFor(agent.id) }, { headers: NO_STORE });
}

export async function POST(req: Request, { params }: { params: { action: string } }) {
  const agent = bearer(req);
  if (!agent) return err("bad token", 401);
  try {
    if (params.action === "upload") {
      const url = new URL(req.url);
      const name = (url.searchParams.get("name") || "file").replace(/[\\/]/g, "_");
      const mime = url.searchParams.get("mime") || "application/octet-stream";
      const buf = Buffer.from(await req.arrayBuffer());
      if (buf.length > MAX_UPLOAD) return err("file too large", 413);
      const file = recordFile(name, mime, buf.length);
      await fs.writeFile(join(filesDir(), file.id), buf);
      return NextResponse.json(file, { headers: NO_STORE });
    }
    const body = await req.json().catch(() => ({}));
    touch(agent);
    switch (params.action) {
      case "hello":
        return NextResponse.json(hello(agent, body), { headers: NO_STORE });
      case "send": {
        const replyTo = Number(body.replyTo) || null;
        const msg = postFromAgent(agent, String(body.chat || ""), String(body.text || ""),
          attachmentsFromIds(body.attachments), replyTo);
        recordModel(agent, String(body.chat || ""), body.model);
        return NextResponse.json({ messageId: msg.id }, { headers: NO_STORE });
      }
      case "edit":
        editFromAgent(agent, Number(body.messageId), String(body.text || ""));
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      case "delete":
        deleteFromAgent(agent, Number(body.messageId));
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      case "models":
        setModelChoices(agent, body);
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      case "status":
        setStatus(agent, String(body.chat || ""), String(body.state || ""));
        recordModel(agent, String(body.chat || ""), body.model);
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      default:
        return err("not found", 404);
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`agentchat bridge ${params.action} (${agent.id}):`, message);
    return err(message);
  }
}
