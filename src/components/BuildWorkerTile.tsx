"use client";

// BuildWorkerTile — the Hermes kanban worker (build-studio's `build-worker`,
// plus any other `*-worker` profile) as a tile in the Agents-tab grid.
// Workers are one short-lived process per card, so instead of a tile per
// process there is ONE tile: the card(s) being worked right now ("×N" lanes
// when kanban.max_in_progress_per_profile > 1), else the last finished card.
// Data: /api/buildworkers (tile) and ?view=full (modal), from
// shared/bernie/build-workers.json — written every minute by the Mac's
// ~/ai/scripts/build-workers-export.py.

import { useCallback, useEffect, useState } from "react";
import { TimelineBody, type HermesSubagent } from "@/components/HermesSubagents";

type Event = HermesSubagent["events"] extends (infer E)[] | undefined ? E : never;

type Session = {
  id: string;
  model: string | null;
  startedAt: number | null;
  endedAt: number | null;
  endReason: string | null;
  lastActivityAt: number | null;
  messageCount: number;
  toolCallCount: number;
  inputTokens: number;
  outputTokens: number;
  eventsTotal: number;
  events?: Event[];
  recent?: Event[];
};

type CardRef = { id: string; title: string; status: string };

type Lane = {
  board: string;
  boardName: string;
  cardId: string;
  title: string;
  body?: string | null;
  assignee: string | null;
  status: string; // running | stalled | done | blocked | …
  workerAlive: boolean | null;
  workerPid: number | null;
  runId: number | null;
  runNumber: number;
  startedAt: number | null;
  endedAt: number | null;
  heartbeatAt: number | null;
  note: { text: string; at: number } | null;
  outcome: string | null;
  summary: string | null;
  error: string | null;
  model: string | null;
  effort: string | null;
  workspace: string | null;
  branch: string | null;
  parents: CardRef[];
  children: CardRef[];
  gate: { lines: string[]; at: number } | null;
  now: string | null;
  session: Session | null;
  // Latest prompt vs window. Exact from the worker profile's mc-context plugin; estimated from the
  // transcript size for a session that started before it (or never recorded one).
  context?: { usedTokens: number; maxTokens: number; at: number | null; estimated: boolean } | null;
};

type Run = {
  board: string;
  boardName: string;
  cardId: string;
  title: string;
  runId: number;
  profile: string | null;
  outcome: string | null;
  startedAt: number | null;
  endedAt: number | null;
  summary: string | null;
  error: string | null;
};

type Board = {
  slug: string;
  name: string;
  counts: Record<string, number>;
  total: number;
  lastActivityAt: number | null;
  cards?: { id: string; title: string; status: string; assignee: string | null; startedAt: number | null; completedAt: number | null }[];
};

type Snapshot = {
  generatedAt?: number;
  stale?: boolean;
  snapshotAgeMs?: number;
  error?: string;
  running?: number;
  lanes: Lane[];
  last?: Lane | null;
  recent?: Run[];
  boards: Board[];
};

const TILE_POLL_MS = 10_000;
const MODAL_POLL_MS = 5_000;
const ACCENT = "#f97316"; // orange — the tile's left border

const STATUS_COLOR: Record<string, string> = {
  running: "#22c55e",
  stalled: "#f59e0b",
  ready: "#38bdf8",
  todo: "#6b7280",
  scheduled: "#a78bfa",
  blocked: "#ef4444",
  done: "#6b7280",
  completed: "#22c55e",
  crashed: "#ef4444",
  timed_out: "#ef4444",
  failed: "#ef4444",
  gave_up: "#ef4444",
  spawn_failed: "#ef4444",
  reclaimed: "#f59e0b",
};

function ago(ts?: number | null) {
  if (!ts) return "—";
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function elapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function tokens(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function dateTime(ts?: number | null) {
  return ts ? new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
}

function Chip({ status, label }: { status: string; label?: string }) {
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-linear-border bg-linear-bg text-[10px] text-linear-text-tertiary whitespace-nowrap">
      <span className="inline-block w-1.5 h-1.5 rounded-full" style={{ backgroundColor: STATUS_COLOR[status] || "#6b7280" }} />
      {label || status.replace(/_/g, " ")}
    </span>
  );
}

function ContextMeter({ context }: { context: NonNullable<Lane["context"]> }) {
  const { usedTokens, maxTokens, estimated } = context;
  const pct = maxTokens > 0 ? Math.min(999, Math.round((usedTokens / maxTokens) * 100)) : null;
  return (
    <div title={estimated ? "Estimated from the transcript size; exact once the worker's mc-context plugin records a prompt" : undefined}>
      <div className="flex items-center justify-between text-[10px]">
        <span className="text-linear-text-tertiary">Context window{estimated ? " (est.)" : ""}</span>
        <span className="text-linear-text-secondary">
          {estimated ? "≈" : ""}{tokens(usedTokens)}{maxTokens > 0 ? ` / ${Math.round(maxTokens / 1000)}k` : ""}{pct !== null ? ` (${pct}%)` : ""}
        </span>
      </div>
      {pct !== null && (
        <div className="mt-1 h-1.5 rounded-full border border-linear-border bg-linear-bg-secondary overflow-hidden">
          <div
            className="h-full rounded-full"
            style={{ width: `${Math.min(100, pct)}%`, backgroundColor: pct >= 85 ? "#ef4444" : pct >= 60 ? "#f59e0b" : "#22c55e" }}
          />
        </div>
      )}
    </div>
  );
}

function BoardLine({ board }: { board: Board }) {
  const done = board.counts.done || 0;
  const open = ["running", "ready", "todo", "blocked", "scheduled"].filter((k) => board.counts[k]).map((k) => `${board.counts[k]} ${k}`);
  return (
    <div className="text-[10px] text-linear-text-tertiary truncate" title={`${board.name}: ${done} of ${board.total} cards done`}>
      📋 {board.name} · <span className="text-linear-text-secondary">{done}/{board.total} done</span>{open.length ? ` · ${open.join(" · ")}` : ""}
    </div>
  );
}

function BoardBar({ board }: { board: Board }) {
  const done = (board.counts.done || 0);
  const pct = board.total ? Math.round((done / board.total) * 100) : 0;
  const extra = ["running", "ready", "todo", "blocked", "scheduled"]
    .filter((k) => board.counts[k])
    .map((k) => `${board.counts[k]} ${k}`)
    .join(" · ");
  return (
    <div>
      <div className="flex items-center justify-between text-[10px]">
        <span className="text-linear-text-tertiary truncate">{board.name}</span>
        <span className="text-linear-text-secondary whitespace-nowrap">{done}/{board.total}</span>
      </div>
      <div className="mt-1 h-1.5 rounded-full border border-linear-border bg-linear-bg-secondary overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: "#22c55e" }} />
      </div>
      {extra && <div className="mt-0.5 text-[10px] text-linear-text-tertiary truncate">{extra}</div>}
    </div>
  );
}

function lastCall(events?: Event[]) {
  const calls = (events || []).filter((e) => e.kind === "call");
  const c = calls[calls.length - 1];
  return c ? `${c.tool}${c.summary ? `: ${c.summary}` : ""}` : null;
}

function useSnapshot(full: boolean, pollMs: number) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/buildworkers${full ? "?view=full" : ""}`, { cache: "no-store" });
      setSnap(await res.json());
    } catch (e: any) {
      setSnap((prev) => ({ ...(prev || { lanes: [], boards: [] }), error: e?.message || "Fetch failed", stale: true }));
    }
  }, [full]);
  useEffect(() => {
    load();
    const t = setInterval(load, pollMs);
    return () => clearInterval(t);
  }, [load, pollMs]);
  return snap;
}

export default function BuildWorkerTile() {
  const snap = useSnapshot(false, TILE_POLL_MS);
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  if (!snap) return null;
  const lanes = snap.lanes || [];
  const live = lanes.length > 0;
  const stalled = live && lanes.every((l) => l.status === "stalled");
  const lane = lanes[0] || snap.last || null;
  const board = lane ? snap.boards.find((b) => b.slug === lane.board) : snap.boards[0];
  const presence = !live ? "Idle" : stalled ? "Stalled" : "Working";
  const dot = !live ? "#6b7280" : stalled ? "#f59e0b" : "#22c55e";
  const s = lane?.session;
  const hbAge = lane?.heartbeatAt ? Date.now() - lane.heartbeatAt : null;

  return (
    <>
      <div
        onClick={() => setOpen(true)}
        className="rounded-lg border border-linear-border bg-linear-bg-secondary p-4 hover:border-linear-accent/50 cursor-pointer transition-colors overflow-hidden min-w-0"
        style={{ borderLeftWidth: 3, borderLeftColor: stalled ? "#f59e0b" : ACCENT }}
      >
        <div className="flex items-start justify-between gap-2 mb-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-2xl">🔨</span>
            <div className="min-w-0">
              <div className="text-sm font-medium text-linear-text">
                Build Worker{lanes.length > 1 ? ` ×${lanes.length}` : ""}
              </div>
              <div className="text-xs text-linear-text-tertiary">build-studio · kanban</div>
              <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-linear-border bg-linear-bg text-[10px] text-linear-text-tertiary">
                <span className="inline-block w-1.5 h-1.5 rounded-full" style={{ backgroundColor: dot }} />
                {presence}
              </div>
              {lane?.model && (
                <div className="mt-1 text-[10px] text-linear-accent font-mono truncate">
                  {lane.model}{lane.effort ? <span className="text-linear-text-tertiary"> · effort {lane.effort}</span> : null}
                </div>
              )}
            </div>
          </div>
          {live && lane?.startedAt && (
            <div className="text-[10px] text-linear-text-tertiary whitespace-nowrap">{elapsed(Date.now() - lane.startedAt)}</div>
          )}
        </div>

        {snap.error && !lane && <div className="text-[11px] text-linear-text-tertiary mb-2">{snap.error}</div>}

        {lanes.length > 1 ? (
          <div className="mb-2 space-y-1">
            {lanes.map((l) => (
              <div key={l.cardId} className="px-2 py-1 rounded border border-linear-border bg-linear-bg">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] text-linear-text line-clamp-1">{l.title}</div>
                  <span className="inline-block w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: STATUS_COLOR[l.status] }} />
                </div>
                <div className="text-[10px] text-linear-text-tertiary font-mono line-clamp-1">
                  {l.board} · {lastCall(l.session?.recent) || l.now || "Starting…"}
                </div>
              </div>
            ))}
          </div>
        ) : lane ? (
          <>
            <div className="text-[10px] text-linear-text-tertiary font-mono mb-0.5 truncate">
              {live ? "" : "Last: "}{lane.board} · {lane.cardId}{lane.runNumber > 1 ? ` · run ${lane.runNumber}` : ""}
            </div>
            <div className="text-xs text-linear-text-secondary mb-2 line-clamp-2">{lane.title}</div>
            {live ? (
              <div className="mb-2 px-2 py-1.5 rounded border border-linear-border bg-linear-bg">
                <div className="text-[11px] text-linear-text line-clamp-1">{lane.status === "stalled" ? (lane.workerAlive === false ? "Worker process gone" : "No heartbeat for " + elapsed(hbAge || 0)) : lane.now || "Working…"}</div>
                {lastCall(s?.recent) && (
                  <div className="mt-1 text-[10px] text-linear-text-tertiary font-mono line-clamp-1">▸ {lastCall(s?.recent)}</div>
                )}
                {lane.note && (
                  <div className="mt-1 text-[10px] text-linear-text-secondary line-clamp-2">💬 {lane.note.text}</div>
                )}
                {s?.recent && s.recent.some((e) => e.kind === "call") && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {s.recent.filter((e) => e.kind === "call").slice(-5).map((e, i) => (
                      <span key={i} className="text-[9px] px-1.5 py-0.5 rounded border border-linear-border text-linear-text-tertiary bg-linear-bg-secondary">{e.tool}</span>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="mb-2 px-2 py-1.5 rounded border border-linear-border bg-linear-bg">
                <div className="flex items-center justify-between gap-2">
                  <Chip status={lane.outcome || lane.status} />
                  <span className="text-[10px] text-linear-text-tertiary">{ago(lane.endedAt)}</span>
                </div>
                {lane.gate && lane.gate.lines.length > 0 && (
                  <div className="mt-1 text-[10px] text-linear-text-tertiary font-mono line-clamp-2">{lane.gate.lines.join("  ")}</div>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="text-xs text-linear-text-tertiary mb-2">No kanban work in the last week.</div>
        )}

        {lane?.context && (
          <div className="mb-2 px-2 py-1.5 rounded border border-linear-border bg-linear-bg">
            <ContextMeter context={lane.context} />
          </div>
        )}

        {board && <div className="mb-2"><BoardLine board={board} /></div>}

        <div className="flex items-center justify-between gap-2 text-[10px] text-linear-text-tertiary">
          <span className="truncate">
            {s ? `${s.toolCallCount} tools · ${tokens(s.inputTokens)} in / ${tokens(s.outputTokens)} out` : ""}
          </span>
          <span className="whitespace-nowrap">
            {snap.stale ? "feed stale" : live && hbAge !== null ? `♥ ${elapsed(hbAge)}` : ""}
          </span>
        </div>
      </div>
      {open && <BuildWorkerModal onClose={() => setOpen(false)} />}
    </>
  );
}

function BuildWorkerModal({ onClose }: { onClose: () => void }) {
  const snap = useSnapshot(true, MODAL_POLL_MS);
  const [laneIdx, setLaneIdx] = useState(0);
  const [tab, setTab] = useState<"now" | "card" | "board">("now");
  const [boardSlug, setBoardSlug] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const lanes = snap?.lanes || [];
  const options: Lane[] = lanes.length ? lanes : snap?.last ? [snap.last] : [];
  const lane = options[Math.min(laneIdx, Math.max(0, options.length - 1))] || null;
  const live = lanes.length > 0;
  const board = snap?.boards.find((b) => b.slug === (boardSlug || lane?.board)) || snap?.boards[0];
  const s = lane?.session;

  const entry = s
    ? ({
        ...s,
        status: lane!.status === "running" ? "running" : "done",
        now: lane!.status === "running" ? lane!.now : null,
        goal: null,
        parentTitle: null,
      } as unknown as HermesSubagent)
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-4xl rounded-lg border border-linear-border bg-linear-bg-secondary shadow-lg max-h-[85vh] flex flex-col min-w-0" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-linear-border flex-shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <span className="text-2xl">🔨</span>
            <div className="min-w-0">
              <div className="text-sm font-medium text-linear-text">Build Worker</div>
              <div className="text-xs text-linear-text-secondary line-clamp-2">
                {lane ? `${live ? "" : "Last card: "}${lane.title}` : snap ? "Idle" : "Loading…"}
              </div>
              {lane && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-linear-text-tertiary">
                  <Chip status={live ? lane.status : lane.outcome || lane.status} />
                  <span className="font-mono">{lane.board} · {lane.cardId}</span>
                  {lane.model && <span className="text-linear-accent font-mono">{lane.model}{lane.effort ? ` · ${lane.effort}` : ""}</span>}
                  {s && <span>{s.toolCallCount} tool calls · {tokens(s.inputTokens)} in / {tokens(s.outputTokens)} out</span>}
                  {lane.context && lane.context.maxTokens > 0 && (
                    <span>context {lane.context.estimated ? "≈" : ""}{tokens(lane.context.usedTokens)} / {Math.round(lane.context.maxTokens / 1000)}k ({Math.round((lane.context.usedTokens / lane.context.maxTokens) * 100)}%)</span>
                  )}
                  {lane.startedAt && <span>{elapsed((lane.endedAt || Date.now()) - lane.startedAt)}</span>}
                  {snap?.stale && <span className="text-amber-400">feed stale ({elapsed(snap.snapshotAgeMs || 0)})</span>}
                </div>
              )}
            </div>
          </div>
          <button onClick={onClose} className="text-linear-text-tertiary hover:text-linear-text text-lg leading-none">×</button>
        </div>

        <div className="flex items-center gap-1 px-4 pt-2 border-b border-linear-border flex-shrink-0 overflow-x-auto">
          {(["now", "card", "board"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 text-xs border-b-2 -mb-px whitespace-nowrap ${tab === t ? "border-linear-accent text-linear-text" : "border-transparent text-linear-text-tertiary hover:text-linear-text"}`}
            >
              {t === "now" ? (live ? "Now" : "Last run") : t === "card" ? "Card" : "Board"}
            </button>
          ))}
          {options.length > 1 && (
            <select
              value={laneIdx}
              onChange={(e) => setLaneIdx(Number(e.target.value))}
              className="ml-auto mb-1 px-2 py-1 bg-linear-bg border border-linear-border rounded text-[11px] text-linear-text max-w-[50%]"
            >
              {options.map((l, i) => (
                <option key={l.cardId} value={i}>{l.board} · {l.title}</option>
              ))}
            </select>
          )}
        </div>

        {tab === "now" && (
          lane ? (
            <div className="flex-1 min-h-0 flex flex-col">
              {lane.note && (
                <div className="mx-4 mt-3 px-3 py-2 rounded border border-linear-border bg-linear-bg text-xs text-linear-text-secondary">
                  <span className="text-[10px] uppercase tracking-wider text-linear-text-tertiary mr-2">Heartbeat note · {ago(lane.note.at)}</span>
                  {lane.note.text}
                </div>
              )}
              {entry ? (
                <TimelineBody entry={entry} error={snap?.error || null} className="p-4 flex-1" />
              ) : (
                <div className="p-4 text-xs text-linear-text-tertiary">The worker session isn't recorded yet.</div>
              )}
            </div>
          ) : (
            <div className="p-4 text-xs text-linear-text-tertiary">{snap?.error || "No kanban work in the last week."}</div>
          )
        )}

        {tab === "card" && lane && (
          <div className="p-4 overflow-y-auto flex-1 space-y-4 min-w-0">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-[11px]">
              {[
                ["Board", lane.boardName],
                ["Card", lane.cardId],
                ["Run", `#${lane.runId ?? "—"} (attempt ${lane.runNumber})`],
                ["Started", dateTime(lane.startedAt)],
                [live ? "Heartbeat" : "Ended", live ? ago(lane.heartbeatAt) : dateTime(lane.endedAt)],
                ["Worker", `${lane.assignee || "—"}${lane.workerPid ? ` · pid ${lane.workerPid}` : ""}${lane.workerAlive === false ? " (gone)" : ""}`],
                ["Model", `${lane.model || "—"}${lane.effort ? ` · effort ${lane.effort}` : ""}`],
                ["Workspace", lane.workspace || "—"],
                ["Branch", lane.branch || "—"],
              ].map(([k, v]) => (
                <div key={k} className="px-2 py-1.5 rounded border border-linear-border bg-linear-bg min-w-0">
                  <div className="text-[10px] text-linear-text-tertiary">{k}</div>
                  <div className="text-linear-text font-mono truncate" title={v}>{v}</div>
                </div>
              ))}
            </div>

            {(lane.summary || lane.error) && (
              <div>
                <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1">Result</div>
                {lane.summary && <div className="text-xs text-linear-text whitespace-pre-wrap break-words">{lane.summary}</div>}
                {lane.error && <div className="mt-1 text-xs text-red-400 whitespace-pre-wrap break-words">{lane.error}</div>}
              </div>
            )}

            <div>
              <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1">
                Gates {lane.gate ? <span className="normal-case text-linear-text-tertiary">· {ago(lane.gate.at)}</span> : null}
              </div>
              {lane.gate ? (
                <div className="space-y-0.5">
                  {lane.gate.lines.map((l, i) => (
                    <div key={i} className={`text-[11px] font-mono ${/^\[FAIL/.test(l) ? "text-red-400" : /^\[PASS/.test(l) ? "text-linear-success" : "text-linear-text-secondary"}`}>{l}</div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-linear-text-tertiary">{live ? "Not run yet this attempt." : "No gate report."}</div>
              )}
            </div>

            {(lane.parents.length > 0 || lane.children.length > 0) && (
              <div className="grid md:grid-cols-2 gap-3">
                {([["Waits on", lane.parents], ["Unblocks", lane.children]] as const).map(([label, list]) => (
                  <div key={label}>
                    <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1">{label}</div>
                    {list.length === 0 ? <div className="text-[11px] text-linear-text-tertiary">—</div> : list.map((c) => (
                      <div key={c.id} className="flex items-center gap-2 py-0.5 min-w-0">
                        <Chip status={c.status} />
                        <span className="text-[11px] text-linear-text truncate" title={c.title}>{c.title}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}

            {lane.body && (
              <div>
                <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1">Card</div>
                <pre className="text-[11px] text-linear-text whitespace-pre-wrap break-words font-mono rounded border border-linear-border bg-linear-bg-tertiary p-3 max-h-[45vh] overflow-y-auto">{lane.body}</pre>
              </div>
            )}
          </div>
        )}

        {tab === "board" && (
          <div className="p-4 overflow-y-auto flex-1 space-y-4 min-w-0">
            {snap && snap.boards.length > 1 && (
              <select
                value={board?.slug}
                onChange={(e) => setBoardSlug(e.target.value)}
                className="px-2 py-1 bg-linear-bg border border-linear-border rounded text-[11px] text-linear-text"
              >
                {snap.boards.map((b) => <option key={b.slug} value={b.slug}>{b.name}</option>)}
              </select>
            )}
            {board ? (
              <>
                <BoardBar board={board} />
                <div className="divide-y divide-linear-border rounded border border-linear-border">
                  {(board.cards || []).map((c) => (
                    <div key={c.id} className={`flex items-center gap-2 px-2 py-1.5 min-w-0 ${c.id === lane?.cardId ? "bg-linear-bg" : ""}`}>
                      <Chip status={c.status} />
                      <span className="text-[11px] text-linear-text truncate flex-1" title={c.title}>{c.title}</span>
                      <span className="text-[10px] text-linear-text-tertiary font-mono hidden sm:inline">{c.id}</span>
                      <span className="text-[10px] text-linear-text-tertiary whitespace-nowrap w-16 text-right">
                        {c.completedAt ? ago(c.completedAt) : c.startedAt ? ago(c.startedAt) : ""}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="text-xs text-linear-text-tertiary">No active boards.</div>
            )}
            {snap?.recent && snap.recent.length > 0 && (
              <div>
                <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1">Recent runs</div>
                <div className="divide-y divide-linear-border rounded border border-linear-border">
                  {snap.recent.map((r) => (
                    <div key={r.runId + r.board} className="px-2 py-1.5 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <Chip status={r.outcome || "done"} />
                        <span className="text-[11px] text-linear-text truncate flex-1" title={r.title}>{r.title}</span>
                        <span className="text-[10px] text-linear-text-tertiary whitespace-nowrap">
                          {r.startedAt && r.endedAt ? elapsed(r.endedAt - r.startedAt) + " · " : ""}{ago(r.endedAt)}
                        </span>
                      </div>
                      {(r.error || r.summary) && (
                        <div className={`mt-0.5 text-[10px] line-clamp-2 ${r.error ? "text-red-400" : "text-linear-text-tertiary"}`}>{r.error || r.summary}</div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
