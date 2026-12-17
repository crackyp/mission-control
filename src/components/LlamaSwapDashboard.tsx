"use client";

// LlamaSwapDashboard — the "Inference Core" tab (rebuilt 2026-12-17).
//
// Data: /api/llamaswap — the Mac exporter's live feed (2 s ticks, served over
// HTTP from the Mac; the share file is only a fallback) plus a PC section read
// straight from the PC model gate. /api/llamaswap/history = 6 h rolling
// history. /api/llamaswap/control = cancel a generation / unload a model.
//
// Who-sent-what and the queued/loading/prefill/decoding phases come from the
// model gates' request registry; prompt-reading speed and prefix-cache hits
// from the oMLX logs. Visual language unchanged: Linear-style dark UI, thin
// gauges, mono numerals, state by color (stale = dimmed).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type ActiveReq = {
  id: number;
  model: string;
  caller: string;
  host: string;
  phase: "arrived" | "queued" | "loading" | "prefill" | "decoding" | string;
  stream?: boolean;
  runningS: number;
  waitS?: number;
  prefillS: number | null;
  promptEst: number | null;
  tokens: number;
  liveTokensPerSec: number | null;
  silentS?: number;
};

type DoneReq = {
  id: number;
  model: string;
  caller: string;
  host: string;
  endedAt: number | null;
  totalS: number | null;
  waitS: number | null;
  prefillS: number | null;
  tokens: number;
  tokensPerSec: number | null;
  promptEst: number | null;
  status: number | null;
  // exact, from the oMLX log (oMLX models only)
  promptTokens?: number;
  cachedTokens?: number;
  ttftS?: number;
  outputTokens?: number;
};

type Snapshot = Record<string, any>;
type HistPoint = {
  t: number;
  s?: string;
  inf: number;
  q: number;
  tps: number;
  pre?: number;
  gpu: number | null;
  gmem?: number | null;
  wired?: number | null;
  free?: number | null;
  swap?: number | null;
};

const POLL_MS = 2_000;
const HISTORY_POLL_MS = 15_000;

const STATE_META: Record<string, { label: string; color: string; halo: string; dot: string; desc: string }> = {
  off: { label: "OFFLINE", color: "text-linear-text-tertiary", halo: "border-linear-border bg-linear-bg-secondary", dot: "bg-linear-text-tertiary", desc: "Stack is not running" },
  unreachable: { label: "NO SIGNAL", color: "text-linear-text-tertiary", halo: "border-linear-border bg-linear-bg-secondary", dot: "bg-linear-text-tertiary", desc: "Mac feed and snapshot file both unavailable" },
  idle: { label: "IDLE", color: "text-linear-text-secondary", halo: "border-linear-border bg-linear-bg-secondary", dot: "bg-blue-400", desc: "Gateway up, nothing resident" },
  loaded: { label: "STANDBY", color: "text-blue-400", halo: "border-blue-500/30 bg-blue-500/5", dot: "bg-blue-400", desc: "Model resident, awaiting requests" },
  busy: { label: "WORKING", color: "text-violet-400", halo: "border-violet-500/40 bg-violet-500/5", dot: "bg-violet-400", desc: "Reading prompts or writing replies right now" },
  wedged: { label: "WEDGED", color: "text-amber-400", halo: "border-amber-500/40 bg-amber-500/5", dot: "bg-amber-400", desc: "Responsive but something is stuck" },
  stalled: { label: "STALLED", color: "text-red-400", halo: "border-red-500/40 bg-red-500/5", dot: "bg-red-400", desc: "A request has made no progress while the GPU sits idle" },
};

const PHASE_META: Record<string, { label: string; cls: string }> = {
  arrived: { label: "arriving", cls: "border-linear-border text-linear-text-tertiary" },
  queued: { label: "queued", cls: "border-amber-500/40 text-amber-400" },
  loading: { label: "loading model", cls: "border-amber-500/40 text-amber-400" },
  prefill: { label: "reading prompt", cls: "border-blue-500/40 text-blue-400" },
  decoding: { label: "writing", cls: "border-violet-500/40 text-violet-400" },
};

function stateMeta(state?: string) {
  return STATE_META[state || "unreachable"] || STATE_META.unreachable;
}

function gib(bytes?: number | null, digits = 1) {
  if (bytes === null || bytes === undefined) return "—";
  return `${(bytes / 2 ** 30).toFixed(digits)} GiB`;
}

function agoLabel(ms?: number) {
  if (!ms && ms !== 0) return "";
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function durLabel(seconds?: number | null) {
  if (seconds === null || seconds === undefined) return "—";
  if (seconds < 90) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const m = Math.floor(seconds / 60);
  if (m < 90) return `${m}m ${Math.round(seconds % 60)}s`;
  return `${(m / 60).toFixed(1)}h`;
}

function kTok(n?: number | null) {
  if (n === null || n === undefined) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function rate(v?: number | null) {
  return v === null || v === undefined ? "—" : v >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1);
}

function clock(ms?: number | null) {
  if (!ms) return "—";
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function Gauge({ label, value, max, display, tone = "violet", sub }: { label: string; value?: number | null; max?: number | null; display: string; tone?: "violet" | "blue" | "amber" | "red"; sub?: string }) {
  const pct = value !== null && value !== undefined && max ? Math.min(100, Math.max(0, (value / max) * 100)) : null;
  const bar = tone === "violet" ? "bg-violet-500" : tone === "blue" ? "bg-blue-400" : tone === "red" ? "bg-red-400" : "bg-amber-400";
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-[10px] uppercase tracking-[0.18em] text-linear-text-tertiary">{label}</span>
        <span className="font-mono text-xs tabular-nums text-linear-text">{display}</span>
      </div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-linear-bg-tertiary">
        {pct !== null ? (
          <div className={`h-full rounded-full ${bar} transition-all duration-700`} style={{ width: `${Math.max(2, pct)}%` }} />
        ) : (
          <div className="h-full w-full rounded-full bg-linear-bg-hover" />
        )}
      </div>
      {sub ? <div className="mt-1 font-mono text-[10px] text-linear-text-tertiary">{sub}</div> : null}
    </div>
  );
}

function ProcBadge({ name, alive, uptime }: { name: string; alive: boolean; uptime?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[10px] ${
        alive ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : "border-linear-border bg-linear-bg-tertiary text-linear-text-tertiary"
      }`}
      title={uptime ? `up ${uptime}` : "not running"}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${alive ? "bg-emerald-400" : "bg-linear-text-tertiary"}`} />
      {name}
      {alive && uptime ? <span className="text-linear-text-tertiary">· {uptime}</span> : null}
    </span>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: string }) {
  return (
    <div className="rounded-md border border-linear-border bg-linear-bg-secondary px-3 py-2">
      <div className="text-[10px] uppercase tracking-[0.18em] text-linear-text-tertiary">{label}</div>
      <div className={`mt-0.5 font-mono text-xl font-semibold tabular-nums ${tone || "text-linear-text"}`}>{value}</div>
      {sub ? <div className="font-mono text-[10px] text-linear-text-tertiary">{sub}</div> : null}
    </div>
  );
}

function Section({ title, right, children, className = "" }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-linear-border bg-linear-bg-secondary ${className}`}>
      <div className="flex items-center justify-between gap-3 border-b border-linear-border px-4 py-2.5">
        <div className="text-xs font-medium text-linear-text-secondary">{title}</div>
        {right}
      </div>
      {children}
    </section>
  );
}

function SmallBtn({ children, onClick, danger, disabled, title }: { children: React.ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors disabled:opacity-40 ${
        danger ? "border-red-500/40 text-red-400 hover:bg-red-500/10" : "border-linear-border text-linear-text-secondary hover:bg-linear-bg-hover"
      }`}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- history --
// Small multiples, one measure (and one y-scale) per chart; a shared hover
// time drives a crosshair + value readout on every chart at once.
type Series = { key: keyof HistPoint; label: string; stroke: string; fill?: string; fmt: (v: number) => string };

function MiniChart({
  title,
  points,
  series,
  max,
  hoverT,
  setHoverT,
  t0,
  t1,
}: {
  title: string;
  points: HistPoint[];
  series: Series[];
  max?: number;
  hoverT: number | null;
  setHoverT: (t: number | null) => void;
  t0: number;
  t1: number;
}) {
  const W = 300;
  const H = 64;
  const ref = useRef<SVGSVGElement>(null);
  const yMax = useMemo(() => {
    if (max) return max;
    let m = 0;
    for (const p of points) for (const s of series) m = Math.max(m, Number(p[s.key] ?? 0));
    return m > 0 ? m * 1.15 : 1;
  }, [points, series, max]);
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * W;
  const y = (v: number) => H - 2 - (Math.min(v, yMax) / yMax) * (H - 6);

  // break the line where samples are missing (> 3 intervals apart)
  const paths = series.map((s) => {
    let d = "";
    let area = "";
    let prevT = 0;
    let segStartX = 0;
    let lastX = 0;
    for (const p of points) {
      const v = p[s.key];
      if (v === null || v === undefined) continue;
      const px = x(p.t);
      const py = y(Number(v));
      const gap = prevT && p.t - prevT > 35_000;
      if (!d || gap) {
        if (area) area += `L${lastX.toFixed(1)},${H} L${segStartX.toFixed(1)},${H} Z `;
        d += `M${px.toFixed(1)},${py.toFixed(1)} `;
        area += `M${px.toFixed(1)},${H} L${px.toFixed(1)},${py.toFixed(1)} `;
        segStartX = px;
      } else {
        d += `L${px.toFixed(1)},${py.toFixed(1)} `;
        area += `L${px.toFixed(1)},${py.toFixed(1)} `;
      }
      prevT = p.t;
      lastX = px;
    }
    if (area) area += `L${lastX.toFixed(1)},${H} L${segStartX.toFixed(1)},${H} Z`;
    return { s, d, area };
  });

  const hoverPoint = useMemo(() => {
    if (hoverT === null || !points.length) return null;
    let best = points[0];
    for (const p of points) if (Math.abs(p.t - hoverT) < Math.abs(best.t - hoverT)) best = p;
    return Math.abs(best.t - hoverT) < 60_000 ? best : null;
  }, [hoverT, points]);

  const onMove = (e: React.MouseEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    setHoverT(t0 + frac * (t1 - t0));
  };

  const latest = points[points.length - 1];
  const shown = hoverPoint || latest;

  return (
    <div className="bg-linear-bg-secondary px-4 py-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[10px] uppercase tracking-[0.18em] text-linear-text-tertiary">{title}</span>
        <span className="flex gap-2 font-mono text-[11px] tabular-nums text-linear-text">
          {series.map((s) => (
            <span key={String(s.key)} className="flex items-center gap-1">
              {series.length > 1 && <span className="inline-block h-[2px] w-2.5 rounded" style={{ background: s.stroke }} />}
              {series.length > 1 && <span className="text-linear-text-tertiary">{s.label}</span>}
              {shown && shown[s.key] !== null && shown[s.key] !== undefined ? s.fmt(Number(shown[s.key])) : "—"}
            </span>
          ))}
        </span>
      </div>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="mt-1.5 h-16 w-full cursor-crosshair"
        onMouseMove={onMove}
        onMouseLeave={() => setHoverT(null)}
        role="img"
        aria-label={`${title} over time`}
      >
        <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} stroke="currentColor" className="text-linear-border" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {paths.map(({ s, area }) => (s.fill && area ? <path key={`a-${String(s.key)}`} d={area} fill={s.fill} /> : null))}
        {paths.map(({ s, d }) => (d ? <path key={`l-${String(s.key)}`} d={d} fill="none" stroke={s.stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" /> : null))}
        {hoverPoint && (
          <line x1={x(hoverPoint.t)} x2={x(hoverPoint.t)} y1="0" y2={H} stroke="currentColor" className="text-linear-text-tertiary" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
      <div className="mt-0.5 flex justify-between font-mono text-[9px] text-linear-text-tertiary">
        <span>{hoverPoint ? clock(hoverPoint.t) : clock(t0)}</span>
        <span>{hoverPoint ? "" : "now"}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- counts ---
function CountBars({ title, data }: { title: string; data?: Record<string, number> }) {
  const entries = Object.entries(data || {}).sort((a, b) => b[1] - a[1]);
  const top = entries.slice(0, 7);
  const other = entries.slice(7).reduce((s, [, v]) => s + v, 0);
  if (other) top.push(["other", other]);
  const max = Math.max(1, ...top.map(([, v]) => v));
  return (
    <div className="bg-linear-bg-secondary px-4 py-3">
      <div className="mb-2 text-[10px] uppercase tracking-[0.18em] text-linear-text-tertiary">{title}</div>
      {top.length === 0 ? (
        <div className="py-2 text-xs text-linear-text-tertiary">No finished requests yet</div>
      ) : (
        <div className="space-y-1.5">
          {top.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
              <div className="min-w-0">
                <div className="truncate font-mono text-[11px] text-linear-text-secondary" title={k}>{k}</div>
                <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-linear-bg-tertiary">
                  <div className="h-full rounded-full bg-violet-500/80" style={{ width: `${Math.max(2, (v / max) * 100)}%` }} />
                </div>
              </div>
              <span className="font-mono text-xs tabular-nums text-linear-text">{v.toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- main -----
export default function LlamaSwapDashboard() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistPoint[]>([]);
  const [rangeH, setRangeH] = useState(1);
  const [hoverT, setHoverT] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const mounted = useRef(true);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await fetch("/api/llamaswap", { cache: "no-store" });
      const json = (await res.json()) as Snapshot;
      if (mounted.current) {
        setData(json);
        setError(json?.error || null);
      }
    } catch (e: any) {
      if (mounted.current) setError(e?.message || String(e));
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/llamaswap/history", { cache: "no-store" });
      const json = await res.json();
      if (mounted.current && Array.isArray(json?.history)) setHistory(json.history);
    } catch {}
  }, []);

  useEffect(() => {
    mounted.current = true;
    fetchSnapshot();
    fetchHistory();
    const poll = setInterval(fetchSnapshot, POLL_MS);
    const hpoll = setInterval(fetchHistory, HISTORY_POLL_MS);
    const ticker = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      mounted.current = false;
      clearInterval(poll);
      clearInterval(hpoll);
      clearInterval(ticker);
    };
  }, [fetchSnapshot, fetchHistory]);

  const control = useCallback(
    async (host: "mac" | "pc", action: "cancel" | "unload", model: string) => {
      const what =
        action === "cancel"
          ? `Cancel every running ${model} generation on the ${host === "mac" ? "Mac" : "PC"}?\n\nThe agents that sent them get an error for that turn; anything queued behind them starts right away.`
          : `Unload ${model} on the ${host === "mac" ? "Mac" : "PC"}?\n\nIts server stops and frees its memory. Anything running on it fails, and the next request reloads it (a big model can take a minute or more).`;
      if (!window.confirm(what)) return;
      const key = `${host}:${action}:${model}`;
      setBusyAction(key);
      try {
        const res = await fetch("/api/llamaswap/control", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ host, action, model }),
        });
        const json = await res.json();
        const text = json.ok
          ? action === "cancel"
            ? `Cancelled ${json.result?.cancelled ?? 0} ${model} generation(s)`
            : `Unloaded ${model}`
          : `Failed: ${json.error || json.result?.error || `HTTP ${json.status}`}`;
        setNotice({ ok: !!json.ok, text });
      } catch (e: any) {
        setNotice({ ok: false, text: `Failed: ${e?.message || e}` });
      } finally {
        setBusyAction(null);
        fetchSnapshot();
        setTimeout(() => mounted.current && setNotice(null), 8000);
      }
    },
    [fetchSnapshot]
  );

  const meta = stateMeta(data?.state);
  const stale = !!data?.stale;
  const hw = data?.hardware || {};
  const gate = data?.gate;
  const running: any[] = data?.runningModels || [];
  const reqs = data?.requests;
  const active: ActiveReq[] = reqs?.active || [];
  const recentDone: DoneReq[] = reqs?.recent || [];
  const working = active.filter((a) => a.phase === "prefill" || a.phase === "decoding");
  const waiting = active.filter((a) => !(a.phase === "prefill" || a.phase === "decoding"));
  const stalledIds = new Set<number>(data?.stalledIds || []);
  const busy = data?.state === "busy";
  const tp = data?.throughput || {};
  const pf = data?.prefill || {};
  const liveWriting = working.filter((a) => a.phase === "decoding").reduce((s, a) => s + (a.liveTokensPerSec || 0), 0);
  const reasons: string[] = (data?.wedged?.reasons || []).filter((r: string) => r);
  const swaps = data?.swaps;
  const counts = data?.counts;
  const pc = data?.pc;

  const t1 = now;
  const t0 = now - rangeH * 3600_000;
  const histPts = useMemo(() => history.filter((p) => p.t >= t0), [history, t0]);

  const sourceLabel =
    data?.source === "live"
      ? `live · ${agoLabel(data?.snapshotAgeMs)}`
      : data?.source === "file"
      ? `fallback file · ${agoLabel(data?.snapshotAgeMs)}`
      : "";

  const perModel = useMemo(() => {
    const names = new Set<string>([...Object.keys(tp.byModel || {}), ...Object.keys(pf.byModel || {})]);
    return [...names].sort().map((n) => ({ name: n, d: tp.byModel?.[n] || {}, p: pf.byModel?.[n] || {} }));
  }, [tp.byModel, pf.byModel]);

  return (
    <div className="animate-fadeIn space-y-4">
      {/* ---------- status banner ---------- */}
      <section className={`relative overflow-hidden rounded-lg border p-5 transition-colors duration-500 ${meta.halo} ${stale ? "opacity-60" : ""}`}>
        {busy && !stale && <div className="pointer-events-none absolute -top-24 left-1/2 h-48 w-96 -translate-x-1/2 rounded-full bg-violet-500/10 blur-3xl" aria-hidden />}
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="relative flex h-2.5 w-2.5">
                {(busy || data?.state === "wedged" || data?.state === "stalled") && !stale && (
                  <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${meta.dot} opacity-60`} />
                )}
                <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${meta.dot}`} />
              </span>
              <h2 className={`font-mono text-lg font-semibold tracking-wide ${meta.color}`}>
                {stale && data?.state !== "unreachable" ? `${meta.label} · STALE` : meta.label}
              </h2>
            </div>
            <p className="mt-1 text-xs text-linear-text-secondary">
              {data?.error
                ? `Snapshot unavailable — ${data.error}`
                : stale && data?.snapshotAgeMs
                ? `Last real signal ${agoLabel(data.snapshotAgeMs)} · exporter may be down`
                : meta.desc}
            </p>
          </div>
          <div className="text-right">
            <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-linear-text-tertiary">mac-studio · llama-swap</div>
            <div className={`mt-1 font-mono text-[11px] ${data?.source === "file" ? "text-amber-400" : "text-linear-text-tertiary"}`} title={data?.liveError || ""}>
              {sourceLabel}
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Tile label="Working" value={reqs ? working.length : data?.inflightCount ?? "—"} sub={reqs ? `${working.filter((a) => a.phase === "prefill").length} reading · ${working.filter((a) => a.phase === "decoding").length} writing` : undefined} tone={working.length ? "text-violet-400" : undefined} />
          <Tile label="Waiting" value={reqs ? waiting.length : "—"} sub="queued or loading" tone={waiting.length ? "text-amber-400" : undefined} />
          <Tile label="Writing tok/s" value={liveWriting > 0 ? rate(liveWriting) : rate(tp.outputTokensPerSec)} sub={liveWriting > 0 ? "live" : "5-min average"} />
          <Tile label="Reading tok/s" value={rate(pf.prefillTokensPerSec)} sub={`${kTok(pf.promptTokens)} prompt tok · 5 min`} />
          <Tile label="Cache hit" value={pf.cacheHitPct !== null && pf.cacheHitPct !== undefined ? `${Math.round(pf.cacheHitPct)}%` : "—"} sub={`${kTok(pf.cachedTokens)} reused · 5 min`} />
          <Tile label="5-min errors" value={data?.recentErrorReqs ?? "—"} tone={(data?.recentErrorReqs || 0) > 0 ? "text-red-400" : undefined} />
        </div>
      </section>

      {notice && (
        <div className={`rounded-md border px-3 py-2 text-xs ${notice.ok ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-400" : "border-red-500/40 bg-red-500/5 text-red-400"}`}>{notice.text}</div>
      )}

      {/* ---------- alerts ---------- */}
      {reasons.length > 0 && (
        <section className={`rounded-lg border p-4 ${data?.state === "stalled" ? "border-red-500/40 bg-red-500/5" : "border-amber-500/40 bg-amber-500/5"}`}>
          <div className={`text-xs font-medium ${data?.state === "stalled" ? "text-red-400" : "text-amber-400"}`}>
            {data?.state === "stalled" ? "Stall detected" : data?.wedged?.wedged ? "Wedge detected" : "Heads up"}
          </div>
          <ul className="mt-2 space-y-1">
            {reasons.map((r, i) => (
              <li key={i} className="font-mono text-[11px] text-linear-text-secondary">· {r}</li>
            ))}
          </ul>
        </section>
      )}

      {/* ---------- active requests ---------- */}
      <Section
        title="Active Requests"
        right={
          busy && !stale ? (
            <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-violet-400">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-violet-400" />
              live
            </span>
          ) : reqs ? null : (
            <span className="font-mono text-[10px] text-linear-text-tertiary">gate registry unavailable</span>
          )
        }
      >
        {active.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-linear-text-tertiary">
            {stale ? "No signal — snapshot stale" : (data?.recentCount || 0) > 0 ? "Nothing running — last request finished recently" : "Nothing running"}
          </div>
        ) : (
          <div className="divide-y divide-linear-border">
            {active.map((r) => {
              const ph = PHASE_META[r.phase] || PHASE_META.arrived;
              const isStalled = stalledIds.has(r.id);
              const slow = (r.silentS || 0) > 60;
              return (
                <div key={r.id} className={`px-4 py-2.5 ${isStalled ? "bg-red-500/5" : ""}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${isStalled ? "border-red-500/40 text-red-400" : ph.cls}`}>{isStalled ? "stalled" : ph.label}</span>
                      <span className="truncate text-xs font-medium text-linear-text">{r.caller}</span>
                      <span className="font-mono text-[10px] text-linear-text-tertiary">{r.host}</span>
                      <span className="truncate font-mono text-[11px] text-linear-text-secondary">{r.model}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs tabular-nums text-linear-text">{durLabel(r.runningS)}</span>
                      <SmallBtn danger disabled={busyAction !== null} onClick={() => control("mac", "cancel", r.model)} title={`Cancel running ${r.model} generations`}>
                        cancel
                      </SmallBtn>
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-[10px] text-linear-text-tertiary">
                    <span title="gate estimate (chars ÷ 3); the exact figure appears under Recently Finished">prompt ~{kTok(r.promptEst)} tok (est.)</span>
                    {r.waitS ? <span>waited {durLabel(r.waitS)}</span> : null}
                    {r.prefillS !== null ? <span>{r.phase === "prefill" ? "reading for" : "read in"} {durLabel(r.prefillS)}</span> : null}
                    {r.phase === "decoding" ? <span>~{r.tokens.toLocaleString()} tok written{r.liveTokensPerSec ? ` · ${rate(r.liveTokensPerSec)} tok/s` : ""}</span> : null}
                    {r.phase === "prefill" || r.phase === "decoding" ? (
                      <span className={slow ? "text-amber-400" : ""}>last progress {durLabel(r.silentS || 0)} ago</span>
                    ) : null}
                    {r.stream === false ? <span>non-streaming</span> : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {/* ---------- history ---------- */}
      <Section
        title="History"
        right={
          <div className="flex gap-1">
            {[1, 3, 6].map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setRangeH(h)}
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${rangeH === h ? "bg-linear-bg-hover text-linear-text" : "text-linear-text-tertiary hover:text-linear-text-secondary"}`}
              >
                {h}h
              </button>
            ))}
          </div>
        }
      >
        {histPts.length < 2 ? (
          <div className="px-4 py-6 text-center text-xs text-linear-text-tertiary">Collecting history — one point every 10 s</div>
        ) : (
          <div className="grid gap-px bg-linear-border sm:grid-cols-2">
            <MiniChart
              title="Requests"
              points={histPts}
              t0={t0}
              t1={t1}
              hoverT={hoverT}
              setHoverT={setHoverT}
              series={[
                { key: "inf", label: "working", stroke: "#8b5cf6", fill: "rgba(139,92,246,0.15)", fmt: (v) => String(Math.round(v)) },
                { key: "q", label: "waiting", stroke: "#60a5fa", fmt: (v) => String(Math.round(v)) },
              ]}
            />
            <MiniChart title="Writing tok/s" points={histPts} t0={t0} t1={t1} hoverT={hoverT} setHoverT={setHoverT} series={[{ key: "tps", label: "tok/s", stroke: "#8b5cf6", fill: "rgba(139,92,246,0.15)", fmt: (v) => rate(v) }]} />
            <MiniChart title="GPU util" points={histPts} t0={t0} t1={t1} max={100} hoverT={hoverT} setHoverT={setHoverT} series={[{ key: "gpu", label: "%", stroke: "#8b5cf6", fill: "rgba(139,92,246,0.15)", fmt: (v) => `${Math.round(v)}%` }]} />
            <MiniChart title="Memory free (kernel level)" points={histPts} t0={t0} t1={t1} max={100} hoverT={hoverT} setHoverT={setHoverT} series={[{ key: "free", label: "%", stroke: "#60a5fa", fill: "rgba(96,165,250,0.12)", fmt: (v) => `${Math.round(v)}%` }]} />
          </div>
        )}
      </Section>

      {/* ---------- resident models + per-model speed ---------- */}
      <Section title="Models" right={<span className="font-mono text-[10px] text-linear-text-tertiary">speeds = last 5 min</span>}>
        {running.length === 0 ? (
          <div className="px-4 py-4 text-center text-xs text-linear-text-tertiary">No models loaded — the first request will cold-start one</div>
        ) : (
          <div className="divide-y divide-linear-border">
            {running.map((m) => {
              const generating = working.some((r) => r.model === m.model);
              const d = tp.byModel?.[m.model] || {};
              const p = pf.byModel?.[m.model] || {};
              return (
                <div key={m.model} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className={`h-1.5 w-1.5 rounded-full ${generating ? "animate-pulse bg-violet-400" : m.state === "ready" ? "bg-emerald-400" : "bg-amber-400"}`} />
                    <span className="truncate font-mono text-xs text-linear-text">{m.model}</span>
                    <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${m.state === "ready" ? "border-emerald-500/30 text-emerald-400" : "border-amber-500/40 text-amber-400"}`}>{m.state}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] text-linear-text-tertiary">
                    <span>write {rate(d.decodeTokensPerSec)} tok/s</span>
                    <span>read {rate(p.prefillTokensPerSec)} tok/s</span>
                    <span>cache {p.cacheHitPct !== null && p.cacheHitPct !== undefined ? `${Math.round(p.cacheHitPct)}%` : "—"}</span>
                    <span>{d.reqs ?? 0} req</span>
                    <SmallBtn danger disabled={busyAction !== null} onClick={() => control("mac", "unload", m.model)} title="Stop this model's server (the next request reloads it)">
                      unload
                    </SmallBtn>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {perModel.filter((x) => !running.some((m) => m.model === x.name)).length > 0 && (
          <div className="border-t border-linear-border px-4 py-2 font-mono text-[10px] text-linear-text-tertiary">
            also served in the last 5 min:{" "}
            {perModel
              .filter((x) => !running.some((m) => m.model === x.name))
              .map((x) => `${x.name} (${x.d.reqs ?? 0} req)`)
              .join(" · ")}
          </div>
        )}
        <div className="flex flex-wrap gap-1.5 border-t border-linear-border px-4 py-2.5">
          <span className="mr-1 font-mono text-[10px] text-linear-text-tertiary">available:</span>
          {(data?.catalog || []).map((m: string) => (
            <span key={m} className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${running.some((r) => r.model === m) ? "border-emerald-500/30 text-emerald-400" : "border-linear-border text-linear-text-tertiary"}`}>
              {m}
            </span>
          ))}
          {(data?.catalogUnavailable || []).map((m: string) => (
            <span key={m} className="rounded border border-red-500/30 px-1.5 py-0.5 font-mono text-[10px] text-red-400 line-through" title="weights missing on disk — this model fails to load">
              {m}
            </span>
          ))}
        </div>
      </Section>

      {/* ---------- recently finished ---------- */}
      <Section title="Recently Finished" right={<span className="font-mono text-[10px] text-linear-text-tertiary">since gate start {clock(reqs?.gateStarted ? reqs.gateStarted * 1000 : null)}</span>}>
        {recentDone.length === 0 ? (
          <div className="px-4 py-4 text-center text-xs text-linear-text-tertiary">{reqs ? "None yet" : "Needs the gate's request registry"}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-[11px]">
              <thead className="text-[10px] uppercase tracking-wider text-linear-text-tertiary">
                <tr className="border-b border-linear-border">
                  <th className="px-4 py-1.5 font-normal">Ended</th>
                  <th className="px-2 py-1.5 font-normal">Caller</th>
                  <th className="px-2 py-1.5 font-normal">Model</th>
                  <th className="px-2 py-1.5 text-right font-normal">Prompt</th>
                  <th className="px-2 py-1.5 text-right font-normal">Cached</th>
                  <th className="px-2 py-1.5 text-right font-normal">Waited</th>
                  <th className="px-2 py-1.5 text-right font-normal">Read</th>
                  <th className="px-2 py-1.5 text-right font-normal">Written</th>
                  <th className="px-2 py-1.5 text-right font-normal">Total</th>
                  <th className="px-4 py-1.5 text-right font-normal">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-linear-border">
                {recentDone.slice(0, 15).map((r) => (
                  <tr key={r.id} className="text-linear-text-secondary">
                    <td className="px-4 py-1.5 text-linear-text-tertiary">{clock(r.endedAt)}</td>
                    <td className="px-2 py-1.5">
                      <span className="text-linear-text">{r.caller}</span> <span className="text-linear-text-tertiary">{r.host}</span>
                    </td>
                    <td className="px-2 py-1.5">{r.model}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums" title={r.promptTokens !== undefined ? "from the oMLX log" : "gate estimate"}>
                      {r.promptTokens !== undefined ? kTok(r.promptTokens) : `~${kTok(r.promptEst)}`}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {r.promptTokens && r.cachedTokens !== undefined ? `${Math.round((100 * r.cachedTokens) / r.promptTokens)}%` : "—"}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{r.waitS && r.waitS >= 0.5 ? durLabel(r.waitS) : "—"}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{durLabel(r.ttftS ?? r.prefillS)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {r.outputTokens !== undefined ? r.outputTokens.toLocaleString() : `~${r.tokens.toLocaleString()}`}
                      {r.tokensPerSec ? <span className="text-linear-text-tertiary"> @{rate(r.tokensPerSec)}</span> : null}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{durLabel(r.totalS)}</td>
                    <td className={`px-4 py-1.5 text-right tabular-nums ${r.status && r.status >= 400 ? "text-red-400" : r.status === null ? "text-amber-400" : ""}`}>{r.status ?? "cut"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {/* ---------- requests by model / caller ---------- */}
      <Section title="Requests" right={<span className="font-mono text-[10px] text-linear-text-tertiary">{counts?.today?.errors ? `${counts.today.errors} errors today` : "finished requests"}</span>}>
        <div className="grid gap-px bg-linear-border sm:grid-cols-2 lg:grid-cols-4">
          <CountBars title="Last hour · by model" data={counts?.lastHour?.byModel} />
          <CountBars title="Last hour · by caller" data={counts?.lastHour?.byCaller} />
          <CountBars title="Today · by model" data={counts?.today?.byModel} />
          <CountBars title="Today · by caller" data={counts?.today?.byCaller} />
        </div>
      </Section>

      {/* ---------- swaps + watchdogs ---------- */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Section
          title="Model Loads & Swaps"
          right={
            <span className={`font-mono text-[10px] ${swaps?.thrashing ? "text-amber-400" : "text-linear-text-tertiary"}`}>
              {swaps ? `${swaps.loadsLastHour} load${swaps.loadsLastHour === 1 ? "" : "s"} in the last hour${swaps.thrashing ? " · thrashing" : ""}` : "—"}
            </span>
          }
        >
          {!swaps?.events?.length ? (
            <div className="px-4 py-4 text-center text-xs text-linear-text-tertiary">No loads or unloads recorded yet</div>
          ) : (
            <div className="max-h-64 divide-y divide-linear-border overflow-y-auto">
              {swaps.events.map((e: any, i: number) => (
                <div key={`${e.t}-${i}`} className="flex items-center justify-between gap-3 px-4 py-1.5 font-mono text-[11px]">
                  <span className="min-w-0 truncate text-linear-text-secondary">
                    <span className={e.kind === "unload" ? "text-linear-text-tertiary" : e.kind === "load" ? "text-amber-400" : "text-emerald-400"}>{e.kind === "load" ? "loading" : e.kind === "ready" ? "ready" : "unloaded"}</span>{" "}
                    {e.model}
                    {e.kind === "load" && e.evicted?.length ? <span className="text-linear-text-tertiary"> · pushed out {e.evicted.join(", ")}</span> : null}
                    {e.kind === "ready" && e.loadS !== undefined ? <span className="text-linear-text-tertiary"> · took {durLabel(e.loadS)}</span> : null}
                  </span>
                  <span className="shrink-0 text-[10px] text-linear-text-tertiary">{agoLabel(now - e.t)}</span>
                </div>
              ))}
            </div>
          )}
        </Section>
        <Section title="Watchdog Actions" right={<span className="font-mono text-[10px] text-linear-text-tertiary">last 30 days</span>}>
          {!data?.watchdog?.length ? (
            <div className="px-4 py-4 text-center text-xs text-linear-text-tertiary">No watchdog has had to step in</div>
          ) : (
            <div className="max-h-64 divide-y divide-linear-border overflow-y-auto">
              {data.watchdog.map((w: any, i: number) => (
                <div key={`${w.t}-${i}`} className="px-4 py-1.5">
                  <div className="flex items-center justify-between gap-3 font-mono text-[10px] text-linear-text-tertiary">
                    <span className="text-amber-400">{w.watchdog}</span>
                    <span>{new Date(w.t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-linear-text-secondary">{w.text}</div>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>

      {/* ---------- hardware ---------- */}
      <section className="rounded-lg border border-linear-border bg-linear-bg-secondary p-4">
        <div className="mb-3 flex items-baseline justify-between">
          <div className="text-xs font-medium text-linear-text-secondary">Hardware</div>
          <div className="font-mono text-[10px] text-linear-text-tertiary">
            {hw?.gpuName || "—"}
            {hw?.load1 != null ? ` · load ${hw.load1.toFixed(2)}` : ""}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Gauge label="GPU util" value={hw?.gpuUtilPercent ?? null} max={100} display={hw?.gpuUtilPercent != null ? `${Math.round(hw.gpuUtilPercent)}%` : "—"} tone="violet" />
          <Gauge label="GPU memory" value={hw?.gpuMemUsedBytes ?? null} max={hw?.gpuMemTotalBytes ?? null} display={`${gib(hw?.gpuMemUsedBytes)} / ${gib(hw?.gpuMemTotalBytes, 0)}`} tone="blue" />
          <Gauge
            label="Memory pressure"
            value={hw?.memFreePct != null ? 100 - hw.memFreePct : null}
            max={100}
            display={hw?.memFreePct != null ? `${hw.memFreePct}% free · ${hw.memPressure || "?"}` : "—"}
            tone={hw?.memPressure === "critical" ? "red" : hw?.memPressure === "warn" || (hw?.memFreePct ?? 100) <= 10 ? "amber" : "blue"}
            sub="kernel free-memory level; the DeepSeek watchdog kills its server at ≤5%"
          />
          <Gauge label="Wired memory" value={hw?.wiredBytes ?? null} max={hw?.sysMemTotalBytes ?? null} display={`${gib(hw?.wiredBytes)} / ${gib(hw?.sysMemTotalBytes, 0)}`} tone="blue" sub="pinned for the GPU; can't be swapped out" />
          <Gauge label="Swap" value={hw?.swapUsedBytes ?? null} max={hw?.swapTotalBytes ?? null} display={`${gib(hw?.swapUsedBytes, 2)} / ${gib(hw?.swapTotalBytes, 1)}`} tone="amber" />
          <Gauge label="System memory" value={hw?.sysMemUsedBytes ?? null} max={hw?.sysMemTotalBytes ?? null} display={`${gib(hw?.sysMemUsedBytes)} / ${gib(hw?.sysMemTotalBytes, 0)}`} tone="blue" />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {data?.processes?.map((p: any) => (
            <ProcBadge key={p.name} name={p.name} alive={p.alive} uptime={p.uptime} />
          ))}
        </div>
      </section>

      {/* ---------- gate / queues ---------- */}
      <Section
        title="Gate & Queues"
        right={
          data?.gateError ? (
            <span className="font-mono text-[10px] text-amber-400">gate unreachable</span>
          ) : (
            <div className="flex gap-2">
              <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${gate?.locked ? "border-amber-500/40 text-amber-400" : "border-linear-border text-linear-text-tertiary"}`}>{gate?.locked ? "LOCK HELD" : "unlocked"}</span>
              <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${gate?.renderGuard ? "border-amber-500/40 text-amber-400" : "border-linear-border text-linear-text-tertiary"}`}>{gate?.renderGuard ? "RENDER GUARD" : "render free"}</span>
            </div>
          )
        }
      >
        <div className="grid gap-px bg-linear-border" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
          {Object.entries(gate?.queues || {}).map(([model, q]: [string, any]) => (
            <div key={model} className="bg-linear-bg-secondary px-4 py-3">
              <div className="truncate font-mono text-[11px] text-linear-text-secondary" title={model}>{model}</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className={`font-mono text-lg font-semibold tabular-nums ${q.waiting > 0 ? "text-amber-400" : "text-linear-text"}`}>{q.waiting}</span>
                <span className="text-[10px] text-linear-text-tertiary">queued</span>
              </div>
              <div className="font-mono text-[10px] text-linear-text-tertiary">
                {q.served} served · longest wait {q.max_wait < 1 ? "<1s" : durLabel(q.max_wait)}
              </div>
              {gate?.lastUsedS?.[model] !== undefined && <div className="font-mono text-[10px] text-linear-text-tertiary">last used {agoLabel(gate.lastUsedS[model] * 1000)}</div>}
            </div>
          ))}
          {Object.keys(gate?.queues || {}).length === 0 && <div className="bg-linear-bg-secondary px-4 py-5 text-center text-xs text-linear-text-tertiary">No serializer queues active</div>}
        </div>
        {gate?.modelSwitch && (
          <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-linear-border px-4 py-2.5 font-mono text-[10px] text-linear-text-tertiary">
            <span>loads since gate start {gate.modelSwitch.loads ?? "—"}</span>
            <span>switch timeouts {gate.modelSwitch.timeouts ?? "—"}</span>
            {gate.modelSwitch.held_now ? <span className="text-amber-400">switch lock held {Math.round(gate.modelSwitch.held_now)}s</span> : null}
          </div>
        )}
      </Section>

      {/* ---------- PC ---------- */}
      <Section
        title="PC · llama-swap"
        right={
          <span className={`font-mono text-[10px] ${pc?.reachable ? "text-linear-text-tertiary" : "text-amber-400"}`}>
            {pc?.reachable ? (pc.runningModels?.length ? `${pc.runningModels.length} resident` : "nothing loaded") : `unreachable${pc?.error ? ` · ${pc.error}` : ""}`}
          </span>
        }
      >
        {pc?.reachable ? (
          <div className="space-y-3 p-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Tile label="Working" value={pc.requests ? pc.requests.active.filter((a: any) => a.phase === "prefill" || a.phase === "decoding").length : "—"} />
              <Tile label="Writing tok/s" value={rate(pc.decodeTokensPerSec)} sub="5-min average" />
              <Tile label="Reading tok/s" value={rate(pc.prefillTokensPerSec)} sub={`${kTok(pc.recentInputTokens)} prompt tok · 5 min`} />
              <Tile label="5-min reqs" value={pc.recentCount ?? 0} sub={pc.recentErrorReqs ? `${pc.recentErrorReqs} errors` : "no errors"} tone={pc.recentErrorReqs ? "text-red-400" : undefined} />
            </div>
            {pc.requests?.active?.length > 0 && (
              <div className="divide-y divide-linear-border rounded-md border border-linear-border">
                {pc.requests.active.map((r: any) => {
                  const ph = PHASE_META[r.phase] || PHASE_META.arrived;
                  return (
                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${ph.cls}`}>{ph.label}</span>
                        <span className="truncate text-xs text-linear-text">{r.caller}</span>
                        <span className="font-mono text-[10px] text-linear-text-tertiary">{r.host}</span>
                        <span className="truncate font-mono text-[11px] text-linear-text-secondary">{r.model}</span>
                      </div>
                      <div className="flex items-center gap-3 font-mono text-[10px] text-linear-text-tertiary">
                        <span>prompt ~{kTok(r.promptEst)}</span>
                        {r.phase === "decoding" ? <span>~{r.tokens} tok{r.liveTokensPerSec ? ` · ${rate(r.liveTokensPerSec)}/s` : ""}</span> : null}
                        <span className="text-xs text-linear-text">{durLabel(r.runningS)}</span>
                        <SmallBtn danger disabled={busyAction !== null} onClick={() => control("pc", "cancel", r.model)}>
                          cancel
                        </SmallBtn>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {pc.runningModels?.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {pc.runningModels.map((m: any) => (
                  <span key={m.model} className="inline-flex items-center gap-2 rounded border border-linear-border px-2 py-1 font-mono text-[11px] text-linear-text-secondary">
                    <span className={`h-1.5 w-1.5 rounded-full ${m.state === "ready" ? "bg-emerald-400" : "bg-amber-400"}`} />
                    {m.model}
                    <span className="text-[10px] text-linear-text-tertiary">{m.state}</span>
                    <SmallBtn danger disabled={busyAction !== null} onClick={() => control("pc", "unload", m.model)}>
                      unload
                    </SmallBtn>
                  </span>
                ))}
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {(pc.gpus || []).map((g: any) => (
                <div key={g.id} className="space-y-2">
                  <Gauge label={`GPU ${g.id} util${g.name ? ` · ${g.name}` : ""}`} value={g.utilPercent ?? null} max={100} display={g.utilPercent != null ? `${Math.round(g.utilPercent)}%` : "—"} tone="violet" />
                  <Gauge label={`GPU ${g.id} memory`} value={g.memUsedBytes ?? null} max={g.memTotalBytes ?? null} display={`${gib(g.memUsedBytes)} / ${gib(g.memTotalBytes, 0)}`} tone="blue" />
                </div>
              ))}
            </div>
            {Object.keys(pc.lastUsedS || {}).length > 0 && (
              <div className="font-mono text-[10px] text-linear-text-tertiary">
                last used:{" "}
                {Object.entries(pc.lastUsedS as Record<string, number>)
                  .sort((a, b) => a[1] - b[1])
                  .map(([m, s]) => `${m} ${agoLabel(s * 1000)}`)
                  .join(" · ")}
              </div>
            )}
          </div>
        ) : (
          <div className="px-4 py-5 text-center text-xs text-linear-text-tertiary">The PC model gate didn&apos;t answer</div>
        )}
      </Section>

      {/* ---------- footer diagnostics ---------- */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-[10px] text-linear-text-tertiary">
        <span>
          page polls every {POLL_MS / 1000}s · Mac exporter ticks every 2s · window {data?.recentWindowS ? `${Math.round(data.recentWindowS / 60)}m` : "—"} · {data?.recentCount ?? 0} recent reqs
        </span>
        <span>
          {data?.generatedAtIso ? `exported ${data.generatedAtIso}` : ""}
          {data?.metricsErrors?.length ? ` · ${data.metricsErrors.join("; ")}` : ""}
        </span>
      </div>
      {error && (
        <div className="rounded border border-linear-border bg-linear-bg-tertiary px-3 py-2 font-mono text-[11px] text-linear-text-tertiary">
          {error} {data?.hint ? `— ${data.hint}` : ""}
        </div>
      )}
    </div>
  );
}
