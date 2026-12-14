import { NextResponse } from "next/server";
import { readPauseState, startPause, startResume } from "@/lib/cron-pause";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store, max-age=0" };

export async function GET() {
  return NextResponse.json(await readPauseState(), { headers: NO_STORE });
}

// { action: "pause" } pauses every enabled cron until { action: "resume" } resumes them.
// Both return at once with the working state; the clients poll GET for progress.
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (body?.action === "pause") return NextResponse.json(await startPause(), { headers: NO_STORE });
  if (body?.action === "resume") return NextResponse.json(await startResume(), { headers: NO_STORE });
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
