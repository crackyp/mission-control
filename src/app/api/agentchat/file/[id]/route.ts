import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import { join } from "path";
import { NO_STORE, filesDir, getFile } from "@/lib/agentchat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Attachments in Agent Chat (uploaded by Kev from the tab or by an agent through the bridge).
// ?download=1 forces a save with the original filename (the bubble's ⬇ button).
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const file = getFile(params.id);
  if (!file) return NextResponse.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  try {
    const data = await fs.readFile(join(filesDir(), file.id));
    const download = new URL(req.url).searchParams.get("download") === "1";
    const inline = !download && /^(image|video|audio)\/|^application\/pdf$|^text\/plain$/.test(file.mime);
    const ascii = file.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    return new NextResponse(data, {
      headers: {
        "Content-Type": file.mime,
        "Content-Length": String(data.length),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "Cache-Control": "private, max-age=86400",
      },
    });
  } catch {
    return NextResponse.json({ error: "missing on disk" }, { status: 410, headers: NO_STORE });
  }
}
