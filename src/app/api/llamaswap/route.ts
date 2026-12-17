import { NextResponse } from "next/server";
import { readFileSync, statSync } from "fs";
import { runtimeConfig } from "@/lib/runtime-config";

export const dynamic = "force-dynamic";

// Inference Core feed (rebuilt 2026-12-17).
//
// Mac: the llamaswap-status exporter now ticks every 2 s and serves its latest
// snapshot over HTTP (:8092/status). That is read first; the share file
// (written every 10 s) is only the fallback when the Mac feed is unreachable.
// PC: read directly from the PC model gate (llama-swap passthrough + the gate's
// request registry); there is no PC exporter.
const LIVE_STALE_AFTER_MS = 10_000;
const FILE_STALE_AFTER_MS = 30_000;
const PC_CACHE_MS = 1_500;

async function getJson(url: string, ms: number) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

async function getText(url: string, ms: number) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

async function readMac() {
  try {
    const d = await getJson(`${runtimeConfig.llamaswapLiveUrl}/status`, 1500);
    if (d?.error) throw new Error(d.error);
    const ageMs = Math.max(0, Date.now() - (d.generatedAt || 0));
    return { ...d, snapshotAgeMs: ageMs, stale: ageMs > LIVE_STALE_AFTER_MS, source: "live" };
  } catch (liveErr: any) {
    const path = runtimeConfig.llamaswapStatusFile;
    const stat = statSync(path);
    const ageMs = Date.now() - stat.mtimeMs;
    return {
      ...JSON.parse(readFileSync(path, "utf8")),
      snapshotAgeMs: ageMs,
      stale: ageMs > FILE_STALE_AFTER_MS,
      source: "file",
      liveError: liveErr?.message || String(liveErr),
    };
  }
}

// ---------------------------------------------------------------- PC panel --
const HOSTS: Record<string, string> = {
  "127.0.0.1": "PC",
  "192.168.4.36": "PC",
  "192.168.4.38": "Mac",
  "192.168.7.111": "Pi",
};

function callerLabel(r: any) {
  const host = HOSTS[r.client] || r.client || "?";
  const ua: string = r.ua || "";
  let name: string | null = r.caller || null;
  if (!name) {
    if (ua.includes("deepseek-harness")) name = "DeepSeek Harness";
    else if (host === "Pi") name = "Mission Control / OpenClaw";
    else if (ua.includes("httpx")) name = "script (httpx)";
    else if (ua.includes("urllib")) name = "script (urllib)";
    else if (ua.includes("curl")) name = "curl";
    else name = "unknown client";
  }
  return { caller: name, host };
}

function promValue(text: string, metric: string, labelSub?: string) {
  for (const line of text.split("\n")) {
    if (!line.startsWith(metric)) continue;
    const m = line.match(/^(\w+)(\{[^}]*\})?\s+(\S+)$/);
    if (!m || m[1] !== metric) continue;
    if (labelSub && !(m[2] || "").includes(labelSub)) continue;
    const v = Number(m[3]);
    return Number.isFinite(v) ? v : null;
  }
  return null;
}

function promGpus(text: string) {
  const gpus: Record<string, any> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^llamaswap_gpu_(util_percent|memory_used_bytes|memory_total_bytes)\{([^}]*)\}\s+(\S+)$/);
    if (!m) continue;
    const id = (m[2].match(/id="([^"]*)"/) || [])[1] ?? "0";
    const name = (m[2].match(/name="([^"]*)"/) || [])[1] ?? null;
    const g = (gpus[id] ||= { id, name });
    if (name) g.name = name;
    const v = Number(m[3]);
    if (m[1] === "util_percent") g.utilPercent = v;
    if (m[1] === "memory_used_bytes") g.memUsedBytes = v;
    if (m[1] === "memory_total_bytes") g.memTotalBytes = v;
  }
  return Object.values(gpus).sort((a: any, b: any) => String(a.id).localeCompare(String(b.id)));
}

let pcCache: { at: number; data: any } | null = null;

async function readPc() {
  if (pcCache && Date.now() - pcCache.at < PC_CACHE_MS) return pcCache.data;
  const base = runtimeConfig.pcGateUrl;
  const [running, gate, ring, prom, gpu] = await Promise.allSettled([
    getJson(`${base}/running`, 1500),
    getJson(`${base}/gate/status`, 1500),
    getJson(`${base}/api/metrics`, 2000),
    getText(`${base}/metrics`, 1500),
    // llama-swap has no GPU gauges on Windows; the PC gate serves nvidia-smi
    getJson(`${base}/gate/gpu`, 2500),
  ]);
  const now = Date.now();
  let data: any;
  if (running.status !== "fulfilled" && gate.status !== "fulfilled") {
    data = { reachable: false, error: (running as any).reason?.message || "unreachable" };
  } else {
    const nowS = now / 1000;
    const g = gate.status === "fulfilled" ? gate.value : null;
    const reg = g?.requests;
    const active = (reg?.active || []).map((r: any) => {
      const { caller, host } = callerLabel(r);
      // oMLX packs several tokens per SSE event; estimate from characters (~4/token)
      const toks = Math.round((r.genChars || 0) / 4) || r.tokenEvents || 0;
      const decodeS = r.firstTokenAt && r.lastTokenAt ? r.lastTokenAt - r.firstTokenAt : 0;
      return {
        id: r.id,
        model: r.model,
        caller,
        host,
        phase: r.phase,
        runningS: Math.round((nowS - r.arrived) * 10) / 10,
        prefillS: r.upstreamAt ? Math.round(((r.firstTokenAt || nowS) - r.upstreamAt) * 10) / 10 : null,
        promptEst: r.promptEst,
        tokens: toks,
        liveTokensPerSec: decodeS > 1 && toks > 1 ? Math.round((toks / decodeS) * 10) / 10 : null,
      };
    });
    const rows: any[] = ring.status === "fulfilled" && Array.isArray(ring.value) ? ring.value : [];
    const windowMs = 300_000;
    let inTok = 0, outTok = 0, errors = 0, dTok = 0, dSec = 0, pTok = 0, pSec = 0, count = 0;
    for (const row of rows) {
      const started = Date.parse(row.timestamp);
      if (!Number.isFinite(started) || now - started > windowMs) continue;
      count++;
      const t = row.tokens || {};
      const i = Math.max(0, t.input_tokens || 0);
      const o = Math.max(0, t.output_tokens || 0);
      inTok += i;
      outTok += o;
      if ((row.resp_status_code || 0) !== 200) errors++;
      if (t.tokens_per_second > 0 && o > 0) { dTok += o; dSec += o / t.tokens_per_second; }
      if (t.prompt_per_second > 0 && i > 0) { pTok += i; pSec += i / t.prompt_per_second; }
    }
    const promText = prom.status === "fulfilled" ? prom.value : "";
    data = {
      reachable: true,
      runningModels: running.status === "fulfilled" ? (running.value.running || []).map((m: any) => ({ model: m.model, state: m.state })) : [],
      requests: reg ? { active } : null,
      recentCount: count,
      recentErrorReqs: errors,
      recentInputTokens: inTok,
      recentOutputTokens: outTok,
      decodeTokensPerSec: dSec > 0 ? Math.round((dTok / dSec) * 10) / 10 : null,
      prefillTokensPerSec: pSec > 0 ? Math.round((pTok / pSec) * 10) / 10 : null,
      gpus:
        gpu.status === "fulfilled" && Array.isArray(gpu.value?.gpus) && gpu.value.gpus.every((g: any) => !g.error)
          ? gpu.value.gpus
          : promGpus(promText),
      sysMemUsedBytes: promValue(promText, "llamaswap_memory_used_bytes"),
      sysMemTotalBytes: promValue(promText, "llamaswap_memory_total_bytes"),
      queues: g?.serialize?.queues || {},
      lastUsedS: g?.activity || {},
      locked: !!g?.locked,
      renderGuard: !!g?.render?.render_guard,
    };
  }
  pcCache = { at: now, data };
  return data;
}

export async function GET() {
  const [mac, pc] = await Promise.allSettled([readMac(), readPc()]);
  const pcData = pc.status === "fulfilled" ? pc.value : { reachable: false, error: String((pc as any).reason) };
  const headers = { "Cache-Control": "no-store, max-age=0" };
  if (mac.status === "fulfilled") {
    return NextResponse.json({ ...mac.value, pc: pcData }, { headers });
  }
  return NextResponse.json(
    {
      error: (mac as any).reason?.message || String((mac as any).reason),
      stale: true,
      state: "unreachable",
      hint: "Mac live feed (:8092) and the share file are both unavailable — check com.hermes.llamaswap-status on the Mac.",
      pc: pcData,
    },
    { status: 200, headers }
  );
}
