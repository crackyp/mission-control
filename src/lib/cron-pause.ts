// "Pause all crons" for Scheduled Tasks.
//
// Pauses every enabled job on OpenClaw (Pi) and on every Hermes instance
// (Mac, PC, Mark, Rich), remembers exactly which ones it paused, and resumes
// only those when Kevin presses Resume. There is no timer: the pause holds
// until then. Jobs that were already disabled stay disabled. Everything goes
// through MC's own /api/cron and /api/cron/hermes routes, so the existing
// re-enable guardrails and ssh hops apply unchanged.
//
// State lives in data/cron-pause.json.

import { promises as fs } from "fs";
import { dirname, join } from "path";
import { runtimeConfig } from "./runtime-config";

const STATE_FILE = join(runtimeConfig.projectRoot, "data", "cron-pause.json");
const BASE = `http://127.0.0.1:${process.env.PORT || 3000}`;

export type PausedItem = { source: string; id: string; name: string };
export type PauseState = {
  status: "idle" | "pausing" | "paused" | "resuming";
  pausedAt?: number;
  items: PausedItem[];
  errors: string[];
};

// Jobs that are plumbing, not tasks: token-usage-export is the Mac tick that
// writes the bernie/mark/... snapshots MC reads. Pausing it froze those agent
// cards as idle (2026-12-04), so pause-all leaves it running.
const NEVER_PAUSE = new Set(["token-usage-export"]);

const IDLE: PauseState = { status: "idle", items: [], errors: [] };
let working = false;

export async function readPauseState(): Promise<PauseState> {
  try {
    return { ...IDLE, ...JSON.parse(await fs.readFile(STATE_FILE, "utf8")) };
  } catch {
    return { ...IDLE };
  }
}

// Saves are chained: the per-source lanes save concurrently, and two writes
// racing on the same .tmp file made one rename fail (ENOENT), which aborted
// that lane and left the rest of its jobs unpaused.
let saving: Promise<void> = Promise.resolve();
function save(state: PauseState): Promise<void> {
  const text = JSON.stringify(state, null, 2);
  saving = saving
    .catch(() => {})
    .then(async () => {
      await fs.mkdir(dirname(STATE_FILE), { recursive: true });
      const tmp = `${STATE_FILE}.tmp`;
      await fs.writeFile(tmp, text);
      await fs.rename(tmp, STATE_FILE);
    });
  return saving;
}

async function setEnabled(item: PausedItem, enabled: boolean): Promise<string | null> {
  try {
    const res =
      item.source === "openclaw"
        ? await fetch(`${BASE}/api/cron`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: item.id, enabled }),
          })
        : await fetch(`${BASE}/api/cron/hermes`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ instance: item.source, op: enabled ? "resume" : "pause", id: item.id }),
          });
    const data: any = await res.json().catch(() => null);
    if (res.ok && data?.ok !== false) return null;
    // The hermes route's `error` is the raw exec failure ("Command failed: ssh …");
    // the real reason (e.g. "one-shot time … is in the past … never fire") is in
    // `output` — include both so terminal-failure detection can see it.
    return String([data?.error, data?.output].filter(Boolean).join(" | ") || `HTTP ${res.status}`);
  } catch (e: any) {
    return String(e?.message || e);
  }
}

// Run `fn` over items, one lane per source: OpenClaw calls take ~30s each, Hermes
// calls are ssh hops, and a lane never runs two jobs of the same instance at once.
async function perSource(items: PausedItem[], fn: (item: PausedItem) => Promise<void>) {
  const lanes = new Map<string, PausedItem[]>();
  for (const item of items) lanes.set(item.source, [...(lanes.get(item.source) || []), item]);
  await Promise.all(
    [...lanes.values()].map(async (lane) => {
      for (const item of lane) await fn(item);
    })
  );
}

export async function startPause(): Promise<PauseState> {
  const current = await readPauseState();
  if (working || current.status !== "idle") return current;
  working = true;
  let state: PauseState = { status: "pausing", pausedAt: Date.now(), items: [], errors: [] };
  await save(state);

  (async () => {
    try {
      const todo: PausedItem[] = [];
      const openclaw: any = await fetch(`${BASE}/api/cron`, { cache: "no-store" }).then((r) => r.json());
      for (const job of openclaw.jobs || []) {
        if (job.enabled !== false) todo.push({ source: "openclaw", id: job.id, name: job.name || job.id });
      }
      const hermes: any = await fetch(`${BASE}/api/cron/hermes`, { cache: "no-store" }).then((r) => r.json());
      for (const inst of hermes.instances || []) {
        if (!inst.online) {
          state.errors.push(`${inst.id}: unreachable, its jobs were not paused`);
          continue;
        }
        for (const job of inst.jobs || []) {
          if (NEVER_PAUSE.has(job.name)) continue;
          if (job.enabled !== false) todo.push({ source: inst.id, id: job.id, name: job.name || job.id });
        }
      }
      await perSource(todo, async (item) => {
        const err = await setEnabled(item, false);
        if (err) state.errors.push(`${item.source}/${item.name}: ${err}`);
        else state.items.push(item);
        await save(state).catch(() => {});
      });
    } catch (e: any) {
      state.errors.push(String(e?.message || e));
    } finally {
      state = { ...state, status: "paused" };
      await save(state);
      working = false;
    }
  })();

  return state;
}

// Resume everything this module paused. Jobs that fail stay in the list (status
// stays "paused", so Resume can be pressed again); a job that no longer exists,
// or a one-shot whose time has already passed (Hermes refuses to resume those —
// they can never fire again), counts as resumed and is dropped.
export async function startResume(): Promise<PauseState> {
  const current = await readPauseState();
  if (working || current.status === "idle" || current.status === "pausing") return current;
  working = true;
  let state: PauseState = { ...current, status: "resuming", errors: [] };
  await save(state);

  (async () => {
    try {
      const left: PausedItem[] = [];
      const dropped: string[] = [];
      await perSource(state.items, async (item) => {
        const err = await setEnabled(item, true);
        if (err && !/not found|in the past|never fire/i.test(err)) {
          left.push(item);
          state.errors.push(`${item.source}/${item.name}: ${err}`);
        } else if (err) {
          dropped.push(`${item.source}/${item.name}: not re-enabled — ${err}`);
        }
      });
      state.errors.push(...dropped);
      state = left.length
        ? { ...state, status: "paused", items: left }
        : { status: "idle", items: [], errors: state.errors };
    } catch (e: any) {
      state = { ...state, status: "paused", errors: [String(e?.message || e)] };
    } finally {
      await save(state);
      working = false;
    }
  })();

  return state;
}
