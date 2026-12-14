import { NextResponse } from "next/server";
import { readFileSync } from "fs";

export const dynamic = "force-dynamic";

// Read-only 2026 Job Search Playbook sales counts for the marketing agents
// (Mark/Rich). Returns counts and dates only — never user ids or emails.
// Paid unlocks have amountCents > 0; admin free grants are $0 rows.

const BACKEND_ENV = "/home/crackypp/shared/Projects/job-tracker/backend/.env";
const GOAL = { unlocks: 5, by: "2026-12-20", since: "2026-11-20" };

function parseEnvFile(path: string): Record<string, string> {
  try {
    const env: Record<string, string> = {};
    for (const rawLine of readFileSync(path, "utf8").split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#") || !line.includes("=")) continue;
      const [key, ...rest] = line.split("=");
      let value = rest.join("=").trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      env[key.trim()] = value;
    }
    return env;
  } catch {
    return {};
  }
}

function getSupabaseConfig() {
  const env = parseEnvFile(BACKEND_ENV);
  const url = (process.env.HANDY_JOB_SUPABASE_URL || env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.HANDY_JOB_SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) throw new Error("Missing Handy Job Supabase URL/service key");
  return { url, key };
}

type Row = { amountCents: number; currency: string; status: string; purchasedAt: string };

// Monday (UTC) of the week a timestamp falls in, as YYYY-MM-DD.
function weekStart(iso: string): string {
  const d = new Date(iso);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export async function GET() {
  try {
    const { url, key } = getSupabaseConfig();
    const res = await fetch(
      `${url}/rest/v1/PlaybookPurchase?select=amountCents,currency,status,purchasedAt&order=purchasedAt.asc`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` }, cache: "no-store" },
    );
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const rows: Row[] = await res.json();

    const paid = rows.filter((r) => r.status === "paid" && r.amountCents > 0);
    const freeGrants = rows.filter((r) => r.status === "paid" && r.amountCents <= 0).length;
    const sinceGoal = paid.filter((r) => r.purchasedAt.slice(0, 10) >= GOAL.since).length;

    const byWeek: Record<string, { unlocks: number; revenueCents: number }> = {};
    for (const r of paid) {
      const w = weekStart(r.purchasedAt);
      byWeek[w] ??= { unlocks: 0, revenueCents: 0 };
      byWeek[w].unlocks += 1;
      byWeek[w].revenueCents += r.amountCents;
    }

    return NextResponse.json({
      ok: true,
      product: "2026 Job Search Playbook (handyjob.ai/playbook)",
      paidUnlocksAllTime: paid.length,
      revenueCentsAllTime: paid.reduce((s, r) => s + r.amountCents, 0),
      freeGrants,
      lastPaidAt: paid.length ? paid[paid.length - 1].purchasedAt : null,
      goal: { ...GOAL, paidUnlocksSinceStart: sinceGoal },
      byWeekMondayUtc: Object.entries(byWeek).map(([weekOf, v]) => ({ weekOf, ...v })),
      readAt: new Date().toISOString(),
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
