import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import { hermesSubagentsFileFor } from "@/lib/runtime-config";
import { hasSubagentFeed } from "@/lib/hermes-agents";

export const dynamic = "force-dynamic";

// Hermes subagents (delegate_task children) exported from each Hermes host's
// state.db to shared/<agent>/subagents.json every 5s. ?agent= picks the agent
// (default bernie). GET → cards (timelines stripped, only the last few events
// kept); GET ?id=<sessionId> → one child with its full exported timeline, for
// the detail modal; GET ?id=main → the agent's own session;
// GET ?view=tokens → the agent's recent sessions with full token accounting.
const STALE_AFTER_MS = 60_000;
const CARD_EVENTS = 4;

export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store, max-age=0" };
  const params = new URL(request.url).searchParams;
  const agent = params.get("agent") || "bernie";
  if (!hasSubagentFeed(agent)) {
    return NextResponse.json({ error: "Unknown Hermes agent", subagents: [] }, { status: 400, headers });
  }
  const path = hermesSubagentsFileFor(agent);
  try {
    const [raw, stat] = await Promise.all([fs.readFile(path, "utf8"), fs.stat(path)]);
    const snapshot = JSON.parse(raw);
    let ageMs = Date.now() - stat.mtimeMs;
    let stale = ageMs > STALE_AFTER_MS;
    let subagents: any[] = Array.isArray(snapshot.subagents) ? snapshot.subagents : [];

    // Claude's local subagents run on both hosts: the PC's local-subagents MCP writes
    // shared/claude, and the Mac's claude-subagents-export.py writes shared/claude-mac
    // (GLM workers Claude Code launches via claude-glm-spawn.py). Merge them; the feed is
    // stale only when every fresh-enough host is missing.
    if (agent === "claude") {
      const macPath = hermesSubagentsFileFor("claude-mac");
      try {
        const [macRaw, macStat] = await Promise.all([fs.readFile(macPath, "utf8"), fs.stat(macPath)]);
        const mac = JSON.parse(macRaw);
        const macAge = Date.now() - macStat.mtimeMs;
        const macSubs: any[] = Array.isArray(mac.subagents) ? mac.subagents : [];
        // The Mac exporter only loops while Claude has workers, so an old Mac file just
        // means "nothing new on the Mac": keep its entries (window-limited), never mark stale.
        subagents = [...subagents, ...macSubs].sort(
          (a, b) => Number(b.status === "running") - Number(a.status === "running") || (b.lastActivityAt || 0) - (a.lastActivityAt || 0)
        );
        if (stale && macAge <= STALE_AFTER_MS) {
          stale = false;
          ageMs = macAge;
        }
      } catch {
        // no Mac feed yet
      }
    }

    if (params.get("view") === "tokens") {
      return NextResponse.json(
        { sessions: Array.isArray(snapshot.sessions) ? snapshot.sessions : [], stale, snapshotAgeMs: ageMs },
        { headers }
      );
    }

    const id = params.get("id");
    if (id) {
      // "main" = the agent's own active (or latest) session, same timeline shape.
      const subagent = id === "main" ? snapshot.main : subagents.find((s) => s.id === id);
      if (!subagent) return NextResponse.json({ error: "Subagent not found", stale }, { status: 404, headers });
      return NextResponse.json({ subagent, stale, snapshotAgeMs: ageMs }, { headers });
    }

    return NextResponse.json(
      {
        stale,
        snapshotAgeMs: ageMs,
        subagents: subagents.map(({ events, ...rest }) => ({
          ...rest,
          recent: Array.isArray(events) ? events.slice(-CARD_EVENTS) : [],
        })),
      },
      { headers }
    );
  } catch (error: any) {
    console.error("Failed to read Hermes subagents snapshot", error?.message || error);
    return NextResponse.json(
      { error: error?.message || String(error), stale: true, subagents: [] },
      { status: 200, headers }
    );
  }
}
