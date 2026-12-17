import { NextResponse } from "next/server";
import { runtimeConfig } from "@/lib/runtime-config";

export const dynamic = "force-dynamic";

// Inference Core controls (2026-12-17). Two actions, both through the model gate:
//   cancel — /gate/cancel?model=X closes that model's running generation(s);
//            queued requests behind it then proceed.
//   unload — llama-swap POST /api/models/unload/<model> stops that model's
//            server (frees its memory; the next request reloads it). A frozen
//            server is "restarted" this way.
// The model name is REQUIRED and validated: llama-swap's bare
// /api/models/unload (no name) unloads EVERY model.
const MODEL_RE = /^[A-Za-z0-9][\w.:-]{0,80}$/;

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "bad JSON" }, { status: 400 });
  }
  const host = body?.host === "pc" ? "pc" : body?.host === "mac" ? "mac" : null;
  const action = body?.action;
  const model = typeof body?.model === "string" ? body.model.trim() : "";
  if (!host || !["cancel", "unload"].includes(action) || !MODEL_RE.test(model)) {
    return NextResponse.json({ ok: false, error: "need host mac|pc, action cancel|unload, and a model name" }, { status: 400 });
  }
  const gate = host === "pc" ? runtimeConfig.pcGateUrl : runtimeConfig.macGateUrl;
  const url =
    action === "cancel"
      ? `${gate}/gate/cancel?model=${encodeURIComponent(model)}`
      : `${gate}/api/models/unload/${encodeURIComponent(model)}`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const res = await fetch(url, { method: action === "cancel" ? "GET" : "POST", signal: ctrl.signal, cache: "no-store" });
    const text = await res.text();
    let result: any = text;
    try {
      result = JSON.parse(text);
    } catch {}
    return NextResponse.json({ ok: res.ok, status: res.status, host, action, model, result }, { status: res.ok ? 200 : 502 });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || String(e) }, { status: 502 });
  } finally {
    clearTimeout(t);
  }
}
