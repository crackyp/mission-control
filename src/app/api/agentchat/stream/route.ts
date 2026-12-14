import { live } from "@/lib/agentchat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Server-sent events for the Agent Chat tab: message / edit / delete / status / chats / agents.
export async function GET(req: Request) {
  const encoder = new TextEncoder();
  let send: ((line: string) => void) | null = null;
  let ping: ReturnType<typeof setInterval> | null = null;
  const cleanup = () => {
    if (send) live.clients.delete(send);
    if (ping) clearInterval(ping);
    send = null;
    ping = null;
  };
  const stream = new ReadableStream({
    start(controller) {
      send = (line: string) => controller.enqueue(encoder.encode(line));
      live.clients.add(send);
      controller.enqueue(encoder.encode(`retry: 3000\ndata: {"type":"hello"}\n\n`));
      ping = setInterval(() => {
        try { controller.enqueue(encoder.encode(`: ping\n\n`)); } catch { cleanup(); }
      }, 15000);
      req.signal.addEventListener("abort", () => {
        cleanup();
        try { controller.close(); } catch { /* already closed */ }
      });
    },
    cancel() { cleanup(); },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
