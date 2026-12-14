import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import { join } from "path";
import { NO_STORE, filesDir, recordFile } from "@/lib/agentchat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_UPLOAD = 100 * 1024 * 1024;

// Raw-body upload from the Agent Chat composer: POST ?name=<file>&mime=<type>.
export async function POST(req: Request) {
  const url = new URL(req.url);
  const name = (url.searchParams.get("name") || "file").replace(/[\\/]/g, "_");
  const mime = url.searchParams.get("mime") || "application/octet-stream";
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length) return NextResponse.json({ error: "empty file" }, { status: 400, headers: NO_STORE });
  if (buf.length > MAX_UPLOAD) return NextResponse.json({ error: "file too large (100 MB max)" }, { status: 413, headers: NO_STORE });
  const file = recordFile(name, mime, buf.length);
  await fs.writeFile(join(filesDir(), file.id), buf);
  return NextResponse.json(file, { headers: NO_STORE });
}
