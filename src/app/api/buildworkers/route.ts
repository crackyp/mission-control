import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import { join } from "path";
import { runtimeConfig } from "@/lib/runtime-config";

export const dynamic = "force-dynamic";

// Build Worker tile (Agents tab). The Mac exports the Hermes kanban workers
// (build-studio's `build-worker` and any other `*-worker` profile) once a
// minute to shared/bernie/build-workers.json — ~/ai/scripts/build-workers-export.py,
// run from ~/.hermes/scripts/token-usage-tick.sh.
// GET → tile data (each lane's timeline cut to the last few steps, card bodies
// and board card lists dropped); GET ?view=full → everything, for the modal.
const FILE = join(runtimeConfig.sharedDir, "bernie", "build-workers.json");
// The writer ticks every 60s (Hermes cron floor), so allow two missed ticks.
const STALE_AFTER_MS = 150_000;
const TILE_EVENTS = 6;

function slimLane(lane: any) {
  if (!lane) return lane;
  const { body, session, ...rest } = lane;
  if (!session) return { ...rest, session: null };
  const { events, ...s } = session;
  return { ...rest, session: { ...s, recent: Array.isArray(events) ? events.slice(-TILE_EVENTS) : [] } };
}

export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store, max-age=0" };
  const full = new URL(request.url).searchParams.get("view") === "full";
  try {
    const [raw, st] = await Promise.all([fs.readFile(FILE, "utf8"), fs.stat(FILE)]);
    const snap = JSON.parse(raw);
    const snapshotAgeMs = Date.now() - st.mtimeMs;
    const stale = snapshotAgeMs > STALE_AFTER_MS;
    if (full) return NextResponse.json({ ...snap, stale, snapshotAgeMs }, { headers });
    return NextResponse.json(
      {
        generatedAt: snap.generatedAt,
        stale,
        snapshotAgeMs,
        running: snap.running || 0,
        lanes: (snap.lanes || []).map(slimLane),
        last: slimLane(snap.last),
        recent: (snap.recent || []).slice(0, 3),
        boards: (snap.boards || []).map(({ cards, ...b }: any) => b),
      },
      { headers }
    );
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.code === "ENOENT" ? "No build-worker snapshot yet" : error?.message || String(error), stale: true, lanes: [], boards: [] },
      { status: 200, headers }
    );
  }
}
