import { NextResponse } from "next/server";
import { runtimeConfig } from "@/lib/runtime-config";

export const dynamic = "force-dynamic";

// Rolling 6 h history (one point per 10 s) kept by the Mac exporter.
export async function GET() {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 3000);
  try {
    const res = await fetch(`${runtimeConfig.llamaswapLiveUrl}/history`, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return NextResponse.json(await res.json(), { headers: { "Cache-Control": "no-store" } });
  } catch (e: any) {
    return NextResponse.json({ history: [], error: e?.message || String(e) }, { headers: { "Cache-Control": "no-store" } });
  } finally {
    clearTimeout(t);
  }
}
