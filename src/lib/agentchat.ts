// Agent Chat hub — Kev <-> Hermes agents, agent <-> agent DMs, and group chats.
//
// Every Hermes profile that has an MC_CHAT_TOKEN runs the "missioncontrol" platform plugin
// (~/.hermes/plugins/missioncontrol on each box). The plugin long-polls /api/agentchat/bridge/poll
// and posts replies to /bridge/send|edit; inside Hermes the messages go through the normal gateway
// path, so slash commands, /stop, /queue and busy handling behave exactly like Telegram.
//
// Chat ids on the hub:  dm:<a>+<b> (sorted participant ids, "kev" is Kev)  and  g:<slug>.
// Chat ids an agent sees: "kev", "dm:<otherAgent>", "g:<slug>" (agentView / fromAgentView).
//
// Routing:
//  - Kev's message: DM -> that agent; group -> only @mentioned members (all groups are "mention" since
//    11-26); everyone else still sees it as history the next time they are @mentioned.
//  - An agent's message is held until its turn ends (status "done") or, outside a turn (send_message
//    tool, cron), until it has been quiet for SETTLE_MS. Then it is forwarded: DM with another agent
//    -> that agent; group -> members it @mentions (or @all). From a finished turn only the final
//    message (plus any message with an explicit @mention) is forwarded — tool-progress bubbles are not.
//  - Hop guard: agent->agent forwards since Kev last spoke in a chat are capped at chat.max_hops.
//
// State that must survive restarts is in SQLite; live wiring (poll waiters, SSE clients, turn state,
// settle timers) lives on globalThis so every route bundle shares one copy.

import { existsSync, mkdirSync } from "fs";
import { randomBytes } from "crypto";
import { runtimeConfig } from "@/lib/runtime-config";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require("node:sqlite");

export const KEV = "kev";
const SETTLE_MS = 6000;
const ONLINE_MS = 75_000;
const CONTEXT_MAX_MESSAGES = 60;
const CONTEXT_MAX_CHARS = 24000;
const DEFAULT_MAX_HOPS = 300;

export type Attachment = { id: string; name: string; mime: string; size: number };
export type AgentRow = {
  id: string; name: string; box: string; profile: string; token: string; color: string;
  host: string | null; commands: string | null; last_seen: number | null; last_active?: number | null; model_choices?: string | null; ack: number; enabled: number;
  model: string | null;
};
export type ChatRow = {
  id: string; kind: "dm" | "group"; title: string; members: string; prompt: string;
  mode: "all" | "mention"; max_hops: number; hops: number; created_at: number; updated_at: number;
};
export type MessageRow = {
  id: number; chat_id: string; sender: string; text: string; attachments: string; reply_to: number | null;
  created_at: number; edited_at: number | null; deleted: number; kind: string; forwarded: number;
  turn: number;
};

type Live = {
  waiters: Map<string, Set<() => void>>;
  clients: Set<(event: string) => void>;
  working: Map<string, { since: number; firstMsg: number; state: string; at: number }>;
  settle: Map<string, ReturnType<typeof setTimeout>>;
};

const g = globalThis as unknown as { __agentchatLive?: Live; __agentchatDb?: any };
export const live: Live = g.__agentchatLive || (g.__agentchatLive = {
  waiters: new Map(), clients: new Set(), working: new Map(), settle: new Map(),
});

export function db(): any {
  if (g.__agentchatDb) return g.__agentchatDb;
  const path = runtimeConfig.agentChatDbPath;
  const dir = path.substring(0, path.lastIndexOf("/"));
  if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true });
  const d = new DatabaseSync(path);
  d.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, box TEXT NOT NULL DEFAULT '', profile TEXT NOT NULL DEFAULT '',
      token TEXT NOT NULL UNIQUE, color TEXT NOT NULL DEFAULT '#5e6ad2', host TEXT, commands TEXT,
      last_seen INTEGER, ack INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', members TEXT NOT NULL,
      prompt TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'all',
      max_hops INTEGER NOT NULL DEFAULT ${DEFAULT_MAX_HOPS}, hops INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, sender TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '', attachments TEXT NOT NULL DEFAULT '[]', reply_to INTEGER,
      created_at INTEGER NOT NULL, edited_at INTEGER, deleted INTEGER NOT NULL DEFAULT 0,
      kind TEXT NOT NULL DEFAULT 'msg', forwarded INTEGER NOT NULL DEFAULT 0, turn INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat_id, id);
    CREATE TABLE IF NOT EXISTS deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id TEXT NOT NULL, message_id INTEGER NOT NULL,
      context TEXT NOT NULL DEFAULT '', text TEXT, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS deliveries_agent ON deliveries(agent_id, id);
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reads (chat_id TEXT PRIMARY KEY, last_read INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS drafts (chat_id TEXT PRIMARY KEY, text TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS agent_models (
      agent_id TEXT NOT NULL, chat_id TEXT NOT NULL, model TEXT NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY (agent_id, chat_id)
    );
  `);
  // Profile default model, reported by the plugin on hello (added after the first schema).
  const cols = d.prepare("PRAGMA table_info(agents)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "model")) d.exec("ALTER TABLE agents ADD COLUMN model TEXT");
  // Last time the agent actually DID something (posted, edited, started/finished a turn) — the
  // poll heartbeat (last_seen) only says the gateway is reachable. Backfilled from its messages.
  // Models the agent's picker may offer (registered in its profile AND served live), JSON [{model, provider}].
  if (!cols.some((c) => c.name === "model_choices")) d.exec("ALTER TABLE agents ADD COLUMN model_choices TEXT");
  if (!cols.some((c) => c.name === "last_active")) {
    d.exec("ALTER TABLE agents ADD COLUMN last_active INTEGER");
    d.exec("UPDATE agents SET last_active = (SELECT MAX(created_at) FROM messages WHERE sender = agents.id)");
  }
  g.__agentchatDb = d;
  return d;
}

// ── helpers ─────────────────────────────────────────────────────────────────

const now = () => Date.now();
export const dmId = (a: string, b: string) => `dm:${[a, b].sort().join("+")}`;
export const membersOf = (chat: ChatRow): string[] => JSON.parse(chat.members || "[]");

export function getAgents(): AgentRow[] {
  return db().prepare("SELECT * FROM agents ORDER BY created_at, id").all() as AgentRow[];
}
export function getAgent(id: string): AgentRow | undefined {
  return db().prepare("SELECT * FROM agents WHERE id = ?").get(id) as AgentRow | undefined;
}
export function agentByToken(token: string): AgentRow | undefined {
  if (!token) return undefined;
  const a = db().prepare("SELECT * FROM agents WHERE token = ? AND enabled = 1").get(token) as AgentRow | undefined;
  return a;
}
export function getChat(id: string): ChatRow | undefined {
  return db().prepare("SELECT * FROM chats WHERE id = ?").get(id) as ChatRow | undefined;
}
export function getMessage(id: number): MessageRow | undefined {
  return db().prepare("SELECT * FROM messages WHERE id = ?").get(id) as MessageRow | undefined;
}
export const isOnline = (a: AgentRow) => !!a.last_seen && now() - a.last_seen < ONLINE_MS;

function nameOf(id: string): string {
  if (id === KEV) return "Kev";
  return getAgent(id)?.name || id;
}

export function newToken(): string {
  return "mca_" + randomBytes(24).toString("hex");
}

export function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "group";
}

// Ensure a DM chat exists (DMs are created lazily on first message).
export function ensureDm(a: string, b: string): ChatRow {
  const id = dmId(a, b);
  const existing = getChat(id);
  if (existing) return existing;
  const t = now();
  db().prepare("INSERT INTO chats (id, kind, title, members, max_hops, created_at, updated_at) VALUES (?, 'dm', '', ?, ?, ?, ?)")
    .run(id, JSON.stringify([a, b].sort()), DEFAULT_MAX_HOPS, t, t);
  broadcast({ type: "chats" });
  return getChat(id)!;
}

// ── views ───────────────────────────────────────────────────────────────────

export function agentView(chat: ChatRow, agentId: string): string {
  if (chat.kind === "group") return chat.id;
  const other = membersOf(chat).find((m) => m !== agentId) || agentId;
  return other === KEV ? KEV : `dm:${other}`;
}

export function fromAgentView(view: string, agentId: string): ChatRow {
  if (view === KEV) return ensureDm(agentId, KEV);
  if (view.startsWith("dm:")) {
    const other = view.slice(3);
    if (other === KEV) return ensureDm(agentId, KEV);
    if (!getAgent(other)) throw new Error(`unknown agent '${other}'`);
    if (other === agentId) throw new Error("cannot DM yourself");
    return ensureDm(agentId, other);
  }
  if (view.startsWith("g:")) {
    const chat = getChat(view);
    if (!chat) throw new Error(`unknown group '${view}'`);
    if (!membersOf(chat).includes(agentId)) throw new Error(`you are not a member of ${chat.title || view}`);
    return chat;
  }
  throw new Error(`bad chat id '${view}' (use kev, dm:<agent> or g:<group>)`);
}

export function chatTitleFor(chat: ChatRow, viewer: string): string {
  if (chat.kind === "group") return chat.title || chat.id;
  const others = membersOf(chat).filter((m) => m !== viewer);
  return others.length === 1 ? nameOf(others[0]) : membersOf(chat).map(nameOf).join(" ↔ ");
}

// ── live push ───────────────────────────────────────────────────────────────

export function broadcast(payload: Record<string, unknown>) {
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const send of Array.from(live.clients)) {
    try { send(line); } catch { live.clients.delete(send); }
  }
}

function wake(agentId: string) {
  const set = live.waiters.get(agentId);
  if (!set) return;
  live.waiters.delete(agentId);
  for (const fn of Array.from(set)) fn();
}

export function publicMessage(m: MessageRow) {
  return {
    id: m.id, chat: m.chat_id, sender: m.sender, text: m.deleted ? "" : m.text,
    attachments: JSON.parse(m.attachments || "[]") as Attachment[], replyTo: m.reply_to,
    createdAt: m.created_at, editedAt: m.edited_at, deleted: !!m.deleted, kind: m.kind,
  };
}

// ── mentions ────────────────────────────────────────────────────────────────

function mentionedMembers(text: string, members: string[]): { ids: string[]; all: boolean } {
  const found = new Set<string>();
  let all = false;
  const re = /@([A-Za-z0-9_.-]+)/g;
  let m: RegExpExecArray | null;
  const lower = members.map((id) => ({ id, keys: [id.toLowerCase(), nameOf(id).toLowerCase().replace(/\s+/g, "")] }));
  while ((m = re.exec(text))) {
    const word = m[1].toLowerCase().replace(/[.]+$/, "");
    if (word === "all" || word === "everyone" || word === "here") { all = true; continue; }
    for (const entry of lower) {
      if (entry.keys.some((k) => k === word || (k.length >= 3 && word.startsWith(k) && word.length - k.length <= 2))) {
        found.add(entry.id);
      }
    }
  }
  return { ids: Array.from(found), all };
}

// "/cmd@agent args" -> addressed to that agent only (Telegram's /cmd@bot).
function slashTarget(text: string, members: string[]): { target: string | null; text: string } {
  const m = /^\/([A-Za-z0-9_]+)@([A-Za-z0-9_.-]+)(\s|$)/.exec(text);
  if (!m) return { target: null, text };
  const who = m[2].toLowerCase();
  const target = members.find((id) => id.toLowerCase() === who || nameOf(id).toLowerCase() === who) || null;
  return target ? { target, text: `/${m[1]}${text.slice(m[0].length - m[3].length)}` } : { target: null, text };
}

// ── posting ─────────────────────────────────────────────────────────────────

function insertMessage(chat: ChatRow, sender: string, text: string, attachments: Attachment[],
  replyTo: number | null, kind = "msg"): MessageRow {
  const t = now();
  const turnKey = `${sender}|${chat.id}`;
  const turn = live.working.has(turnKey) ? 1 : 0;
  const res = db().prepare(
    "INSERT INTO messages (chat_id, sender, text, attachments, reply_to, created_at, kind, turn) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(chat.id, sender, text, JSON.stringify(attachments), replyTo, t, kind, turn);
  db().prepare("UPDATE chats SET updated_at = ? WHERE id = ?").run(t, chat.id);
  const msg = getMessage(Number(res.lastInsertRowid))!;
  broadcast({ type: "message", message: publicMessage(msg) });
  return msg;
}

function systemNote(chat: ChatRow, text: string) {
  insertMessage(chat, "system", text, [], null, "system");
}

function groupContext(chat: ChatRow, agentId: string, beforeId: number): string {
  if (chat.kind !== "group") return "";
  // Everything since this agent last spoke or was delivered something in this chat.
  const lastOwn = db().prepare(
    `SELECT MAX(id) AS id FROM (
       SELECT id FROM messages WHERE chat_id = ? AND sender = ? AND id < ?
       UNION ALL
       SELECT d.message_id AS id FROM deliveries d JOIN messages m ON m.id = d.message_id
        WHERE d.agent_id = ? AND m.chat_id = ? AND d.message_id < ?)`
  ).get(chat.id, agentId, beforeId, agentId, chat.id, beforeId) as { id: number | null };
  const rows = db().prepare(
    `SELECT * FROM messages WHERE chat_id = ? AND id > ? AND id < ? AND deleted = 0 AND kind = 'msg'
      AND sender != ? ORDER BY id DESC LIMIT ?`
  ).all(chat.id, lastOwn?.id || 0, beforeId, agentId, CONTEXT_MAX_MESSAGES) as MessageRow[];
  if (!rows.length) return "";
  let budget = CONTEXT_MAX_CHARS;
  const lines: string[] = [];
  for (const r of rows) {
    const line = `[${nameOf(r.sender)}]: ${r.text}`.slice(0, 2000);
    if (budget - line.length < 0) break;
    budget -= line.length;
    lines.unshift(line);
  }
  return `[Earlier in ${chat.title || chat.id} since you last spoke]\n${lines.join("\n")}`;
}

function deliver(agentId: string, msg: MessageRow, chat: ChatRow, textOverride: string | null = null) {
  const agent = getAgent(agentId);
  if (!agent || !agent.enabled) return;
  const context = groupContext(chat, agentId, msg.id);
  db().prepare("INSERT INTO deliveries (agent_id, message_id, context, text, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(agentId, msg.id, context, textOverride, now());
  wake(agentId);
}

export function postFromKev(chatId: string, text: string, attachments: Attachment[], replyTo: number | null) {
  const chat = getChat(chatId);
  if (!chat) throw new Error("unknown chat");
  const members = membersOf(chat);
  // Kev writing into an agent<->agent DM reaches both agents.
  const { target, text: cleaned } = slashTarget(text, members);
  const msg = insertMessage(chat, KEV, text, attachments, replyTo);
  db().prepare("UPDATE chats SET hops = 0 WHERE id = ?").run(chat.id);
  const agents = members.filter((m) => m !== KEV);
  let targets: string[];
  if (target) targets = [target];
  else if (chat.kind === "dm") targets = agents;
  else {
    const { ids, all } = mentionedMembers(text, agents);
    targets = all ? agents : ids.length ? ids : chat.mode === "all" ? agents : [];
  }
  // The addressed agent gets "/cmd args" without the @suffix, like Telegram strips /cmd@bot.
  for (const a of targets) deliver(a, msg, chat, target ? cleaned : null);
  return publicMessage(msg);
}

export function postFromAgent(agent: AgentRow, view: string, text: string, attachments: Attachment[],
  replyTo: number | null) {
  const chat = fromAgentView(view, agent.id);
  const msg = insertMessage(chat, agent.id, text, attachments, replyTo);
  markActive(agent);
  scheduleSettle(agent.id, chat.id);
  return msg;
}

export function editFromAgent(agent: AgentRow, messageId: number, text: string) {
  const msg = getMessage(messageId);
  if (!msg || msg.sender !== agent.id) throw new Error("no such message");
  const t = now();
  db().prepare("UPDATE messages SET text = ?, edited_at = ? WHERE id = ?").run(text, t, messageId);
  markActive(agent);
  broadcast({ type: "edit", id: messageId, chat: msg.chat_id, text, editedAt: t });
  if (!msg.forwarded) scheduleSettle(agent.id, msg.chat_id);
}

export function deleteFromAgent(agent: AgentRow, messageId: number) {
  const msg = getMessage(messageId);
  if (!msg || msg.sender !== agent.id) throw new Error("no such message");
  db().prepare("UPDATE messages SET deleted = 1, forwarded = 1 WHERE id = ?").run(messageId);
  broadcast({ type: "delete", id: messageId, chat: msg.chat_id });
}

// ── turn state + forwarding ─────────────────────────────────────────────────

function markActive(agent: AgentRow) {
  db().prepare("UPDATE agents SET last_active = ? WHERE id = ?").run(now(), agent.id);
}

export function setStatus(agent: AgentRow, view: string, state: string) {
  if (state === "working" || state === "done") markActive(agent);
  let chat: ChatRow;
  try { chat = fromAgentView(view, agent.id); } catch { return; }
  const key = `${agent.id}|${chat.id}`;
  if (state === "working") {
    const last = db().prepare("SELECT MAX(id) AS id FROM messages").get() as { id: number | null };
    live.working.set(key, { since: now(), firstMsg: (last?.id || 0) + 1, state, at: now() });
  } else if (state === "typing") {
    const cur = live.working.get(key);
    if (cur) cur.at = now();
  } else if (state === "done") {
    const turn = live.working.get(key);
    live.working.delete(key);
    flush(agent.id, chat.id, turn ? turn.firstMsg : null);
  }
  broadcast({ type: "status", agent: agent.id, chat: chat.id, state, at: now() });
}

function scheduleSettle(agentId: string, chatId: string) {
  const key = `${agentId}|${chatId}`;
  const prev = live.settle.get(key);
  if (prev) clearTimeout(prev);
  live.settle.set(key, setTimeout(() => {
    live.settle.delete(key);
    if (!live.working.has(key)) flush(agentId, chatId, null);
  }, SETTLE_MS));
}

function flush(agentId: string, chatId: string, turnFirstMsg: number | null) {
  const timer = live.settle.get(`${agentId}|${chatId}`);
  if (timer) { clearTimeout(timer); live.settle.delete(`${agentId}|${chatId}`); }
  const chat = getChat(chatId);
  if (!chat) return;
  const pending = db().prepare(
    "SELECT * FROM messages WHERE chat_id = ? AND sender = ? AND forwarded = 0 AND deleted = 0 ORDER BY id"
  ).all(chatId, agentId) as MessageRow[];
  if (!pending.length) return;
  db().prepare("UPDATE messages SET forwarded = 1 WHERE chat_id = ? AND sender = ? AND forwarded = 0").run(chatId, agentId);
  const members = membersOf(chat);
  const peers = members.filter((m) => m !== agentId && m !== KEV);
  if (!peers.length) return;
  // Messages written during a turn: forward the final one plus any that explicitly @mention someone.
  const inTurn = (m: MessageRow) => turnFirstMsg !== null ? m.id >= turnFirstMsg : !!m.turn;
  const turnMsgs = pending.filter(inTurn);
  const loose = pending.filter((m) => !inTurn(m));
  const last = turnMsgs[turnMsgs.length - 1];
  const chosen = [
    ...loose,
    ...turnMsgs.filter((m) => m === last || mentionedMembers(m.text, peers).ids.length || /@(all|everyone)\b/i.test(m.text)),
  ].filter((m) => m.text.trim() || JSON.parse(m.attachments || "[]").length);
  for (const msg of chosen) {
    const targets = chat.kind === "dm" ? peers : (() => {
      const { ids, all } = mentionedMembers(msg.text, peers);
      return all ? peers : ids;
    })();
    if (!targets.length) continue;
    const fresh = getChat(chatId)!;
    if (fresh.hops >= fresh.max_hops) {
      const lastMsg = db().prepare("SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1").get(chatId) as MessageRow;
      if (lastMsg?.kind !== "system") {
        systemNote(fresh, `⏸ Agent-to-agent limit reached (${fresh.max_hops} hand-offs since Kev last spoke). Send a message here to let them continue.`);
      }
      return;
    }
    db().prepare("UPDATE chats SET hops = hops + 1 WHERE id = ?").run(chatId);
    for (const t of targets) deliver(t, msg, fresh);
  }
}

// ── bridge: agent registration + polling ────────────────────────────────────

export function rosterFor(agentId: string) {
  const agents = getAgents().filter((a) => a.id !== agentId && a.enabled)
    .map((a) => ({ id: a.id, name: a.name, box: a.box, online: isOnline(a) }));
  const groups = (db().prepare("SELECT * FROM chats WHERE kind = 'group' ORDER BY title").all() as ChatRow[])
    .filter((c) => membersOf(c).includes(agentId))
    .map((c) => ({ id: c.id.slice(2), name: c.title, members: membersOf(c).map(nameOf) }));
  return { agents, groups };
}

export function hello(agent: AgentRow, body: { host?: string; profile?: string; commands?: unknown; model?: unknown }) {
  const commands = Array.isArray(body.commands) ? JSON.stringify(body.commands.slice(0, 200)) : agent.commands;
  const model = typeof body.model === "string" && body.model ? body.model.slice(0, 120) : agent.model;
  db().prepare("UPDATE agents SET host = ?, commands = ?, last_seen = ?, model = ? WHERE id = ?")
    .run(String(body.host || agent.host || ""), commands, now(), model, agent.id);
  broadcast({ type: "agents" });
  return { agent: { id: agent.id, name: agent.name }, ack: agent.ack, ...rosterFor(agent.id) };
}

export function setModelChoices(agent: AgentRow, body: { models?: unknown; model?: unknown }) {
  const list = Array.isArray(body.models) ? body.models
    .filter((m): m is { model: string; provider: string } => !!m && typeof m.model === "string" && typeof m.provider === "string")
    .slice(0, 100).map((m) => ({ model: m.model.slice(0, 120), provider: m.provider.slice(0, 60) })) : [];
  const model = typeof body.model === "string" && body.model ? body.model.slice(0, 120) : agent.model;
  db().prepare("UPDATE agents SET model_choices = ?, model = ? WHERE id = ?").run(JSON.stringify(list), model, agent.id);
  broadcast({ type: "agents" });
}

// Exact send targets for `hermes send --to missioncontrol:<id>`; constant per agent so it never
// disturbs the session's prompt cache.
function directoryFor(agentId: string): string {
  const { agents, groups } = rosterFor(agentId);
  const a = agents.map((x) => `${x.name} = dm:${x.id} (${x.box})`).join("; ");
  const g = groups.map((x) => `${x.name} = g:${x.id}`).join("; ");
  return `Mission Control targets — Kev = kev; agents: ${a || "none"}; your groups: ${g || "none"}.`;
}

function promptFor(chat: ChatRow, agentId: string): string {
  return [chatPrompt(chat, agentId), directoryFor(agentId)].filter(Boolean).join("\n\n");
}

function chatPrompt(chat: ChatRow, agentId: string): string {
  if (chat.kind === "group") {
    const roster = membersOf(chat).map((m) => {
      if (m === KEV) return "Kev (human, owns all of you)";
      const a = getAgent(m);
      return `${a?.name || m}${m === agentId ? " (you)" : ""} — @${a?.name.replace(/\s+/g, "") || m}${a?.box ? `, ${a.box}` : ""}`;
    });
    const base = `Mission Control group "${chat.title}" (send_message target missioncontrol:${chat.id}). Members: ${roster.join("; ")}. `
      + `Agents only receive another agent's message when it @mentions them (or @all), so @mention whoever must act on what you say. `
      + `Kev's messages reach ${chat.mode === "all" ? "every agent unless he @mentions specific ones" : "only the agents he @mentions"}. `
      + `If a message needs nothing from you, reply with exactly [SILENT].`;
    return chat.prompt ? `${base}\n\n${chat.prompt}` : base;
  }
  const other = membersOf(chat).find((m) => m !== agentId);
  if (other && other !== KEV) {
    const a = getAgent(other);
    return `Direct Mission Control chat with ${a?.name || other}, another of Kev's Hermes agents${a?.box ? ` (on the ${a.box})` : ""}. `
      + `Kev can read this chat. Your reply here goes straight back to them. Keep it to substance; when nothing more needs saying `
      + `(a thank-you, an acknowledgement, the work is done) reply with exactly [SILENT] so the thread ends.`;
  }
  return "";
}

export function pendingEvents(agent: AgentRow) {
  const rows = db().prepare(
    `SELECT d.id AS delivery_id, d.context, d.text AS override, m.* FROM deliveries d JOIN messages m ON m.id = d.message_id
      WHERE d.agent_id = ? AND d.id > ? ORDER BY d.id LIMIT 50`
  ).all(agent.id, agent.ack) as (MessageRow & { delivery_id: number; context: string; override: string | null })[];
  return rows.map((r) => {
    const chat = getChat(r.chat_id)!;
    const reply = r.reply_to ? getMessage(r.reply_to) : undefined;
    const attachments = JSON.parse(r.attachments || "[]") as Attachment[];
    return {
      deliveryId: r.delivery_id, messageId: String(r.id), chat: agentView(chat, agent.id),
      chatType: chat.kind === "group" ? "group" : "dm", chatName: chatTitleFor(chat, agent.id),
      senderId: r.sender, senderName: nameOf(r.sender), senderIsAgent: r.sender !== KEV,
      text: r.override ?? r.text, replyToId: reply ? String(reply.id) : null, replyToText: reply?.text || null,
      replyToAuthor: reply ? nameOf(reply.sender) : null, prompt: promptFor(chat, agent.id),
      context: r.context || null,
      attachments: attachments.map((a) => ({ ...a, url: `/api/agentchat/file/${a.id}` })),
    };
  });
}

// The model an agent's session in this chat runs on now (reported with each reply / turn end).
export function recordModel(agent: AgentRow, view: string, model: unknown) {
  if (typeof model !== "string" || !model) return;
  let chat: ChatRow;
  try { chat = fromAgentView(view, agent.id); } catch { return; }
  const m = model.slice(0, 120);
  const cur = db().prepare("SELECT model FROM agent_models WHERE agent_id = ? AND chat_id = ?").get(agent.id, chat.id) as { model: string } | undefined;
  if (cur?.model === m) return;
  db().prepare(`INSERT INTO agent_models (agent_id, chat_id, model, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(agent_id, chat_id) DO UPDATE SET model = excluded.model, updated_at = excluded.updated_at`)
    .run(agent.id, chat.id, m, now());
  broadcast({ type: "model", agent: agent.id, chat: chat.id, model: m });
}

export function ackDeliveries(agent: AgentRow, ack: number) {
  if (ack > agent.ack) {
    db().prepare("UPDATE agents SET ack = ? WHERE id = ? AND ack < ?").run(ack, agent.id, ack);
    agent.ack = ack;
  }
}

export function touch(agent: AgentRow) {
  const wasOnline = isOnline(agent);
  db().prepare("UPDATE agents SET last_seen = ? WHERE id = ?").run(now(), agent.id);
  if (!wasOnline) broadcast({ type: "agents" });
}

export function waitForDelivery(agentId: string, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let set = live.waiters.get(agentId);
    if (!set) { set = new Set(); live.waiters.set(agentId, set); }
    const done = () => { clearTimeout(timer); set!.delete(done); resolve(); };
    const timer = setTimeout(done, ms);
    set.add(done);
    signal?.addEventListener("abort", done);
  });
}

export function bearer(req: Request): AgentRow | undefined {
  const h = req.headers.get("authorization") || "";
  return agentByToken(h.replace(/^Bearer\s+/i, "").trim());
}

// ── UI state ────────────────────────────────────────────────────────────────

export function uiState() {
  const agents = getAgents().map((a) => ({
    id: a.id, name: a.name, box: a.box, profile: a.profile, color: a.color, host: a.host,
    online: isOnline(a), lastSeen: a.last_seen,
    lastActive: [...live.working.keys()].some((k) => k.startsWith(a.id + "|")) ? now() : (a.last_active ?? null),
    enabled: !!a.enabled, model: a.model,
    commands: a.commands ? (JSON.parse(a.commands) as [string, string][]) : [],
    modelChoices: a.model_choices ? (JSON.parse(a.model_choices) as { model: string; provider: string }[]) : [],
  }));
  const chats = (db().prepare("SELECT * FROM chats ORDER BY updated_at DESC").all() as ChatRow[]).map((c) => {
    const last = db().prepare("SELECT * FROM messages WHERE chat_id = ? AND kind != 'system' ORDER BY id DESC LIMIT 1").get(c.id) as MessageRow | undefined;
    const read = db().prepare("SELECT last_read FROM reads WHERE chat_id = ?").get(c.id) as { last_read: number } | undefined;
    const unread = db().prepare("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND id > ? AND sender != ? AND kind = 'msg'")
      .get(c.id, read?.last_read || 0, KEV) as { n: number };
    return {
      id: c.id, kind: c.kind, title: c.title, members: membersOf(c), prompt: c.prompt, mode: c.mode,
      maxHops: c.max_hops, hops: c.hops, updatedAt: c.updated_at, unread: Number(unread.n || 0),
      last: last ? { sender: last.sender, text: last.deleted ? "" : last.text.slice(0, 160), at: last.created_at } : null,
    };
  });
  const working = Array.from(live.working.entries())
    .filter(([, v]) => now() - v.at < 15 * 60_000)
    .map(([k, v]) => { const [agent, chat] = k.split("|"); return { agent, chat, since: v.since }; });
  const models = (db().prepare("SELECT agent_id, chat_id, model FROM agent_models").all() as { agent_id: string; chat_id: string; model: string }[])
    .map((r) => ({ agent: r.agent_id, chat: r.chat_id, model: r.model }));
  return { agents, chats, working, models };
}

export function messagesFor(chatId: string, before: number | null, limit: number) {
  const rows = (before
    ? db().prepare("SELECT * FROM messages WHERE chat_id = ? AND id < ? AND deleted = 0 ORDER BY id DESC LIMIT ?").all(chatId, before, limit)
    : db().prepare("SELECT * FROM messages WHERE chat_id = ? AND deleted = 0 ORDER BY id DESC LIMIT ?").all(chatId, limit)) as MessageRow[];
  return rows.reverse().map(publicMessage);
}

export function markRead(chatId: string) {
  const last = db().prepare("SELECT MAX(id) AS id FROM messages WHERE chat_id = ?").get(chatId) as { id: number | null };
  db().prepare("INSERT INTO reads (chat_id, last_read) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET last_read = excluded.last_read")
    .run(chatId, last?.id || 0);
}

// Composer drafts (Kev 11-27: keep typed text across navigation and devices). Keyed by hub chat id.
export function getDraft(key: string): string {
  const row = db().prepare("SELECT text FROM drafts WHERE chat_id = ?").get(key) as { text: string } | undefined;
  return row?.text || "";
}

export function setDraft(key: string, text: string) {
  db().prepare("INSERT INTO drafts (chat_id, text, updated_at) VALUES (?, ?, ?) ON CONFLICT(chat_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at")
    .run(key, text.slice(0, 8000), now());
}

// Deterministic DM id without creating one (for "agent:<id>" draft keys).
export function findDm(a: string, b: string): string | null {
  const id = `dm:${[a, b].sort().join("+")}`;
  return getChat(id) ? id : null;
}

export function upsertGroup(input: { id?: string; title: string; members: string[]; prompt?: string; mode?: string; maxHops?: number }) {
  const t = now();
  const members = Array.from(new Set([KEV, ...input.members.filter((m) => m === KEV || getAgent(m))]));
  const mode = "mention"; // Kev 11-26: nobody in a group activates unless @mentioned
  const maxHops = Math.max(0, Math.min(1000, Number(input.maxHops ?? DEFAULT_MAX_HOPS)));
  if (input.id) {
    const chat = getChat(input.id);
    if (!chat || chat.kind !== "group") throw new Error("unknown group");
    db().prepare("UPDATE chats SET title = ?, members = ?, prompt = ?, mode = ?, max_hops = ?, updated_at = ? WHERE id = ?")
      .run(input.title, JSON.stringify(members), input.prompt || "", mode, maxHops, t, input.id);
    broadcast({ type: "chats" });
    return getChat(input.id)!;
  }
  let id = `g:${slug(input.title)}`;
  for (let i = 2; getChat(id); i++) id = `g:${slug(input.title)}-${i}`;
  db().prepare("INSERT INTO chats (id, kind, title, members, prompt, mode, max_hops, created_at, updated_at) VALUES (?, 'group', ?, ?, ?, ?, ?, ?, ?)")
    .run(id, input.title, JSON.stringify(members), input.prompt || "", mode, maxHops, t, t);
  broadcast({ type: "chats" });
  return getChat(id)!;
}

export function resumeChat(id: string) {
  db().prepare("UPDATE chats SET hops = 0 WHERE id = ?").run(id);
  const chat = getChat(id);
  if (chat) systemNote(chat, "▶ Agent-to-agent hand-offs resumed.");
  // Anything held back while paused goes out now.
  for (const m of chat ? membersOf(chat).filter((x) => x !== KEV) : []) flush(m, id, null);
}

export function deleteChat(id: string) {
  db().prepare("DELETE FROM deliveries WHERE message_id IN (SELECT id FROM messages WHERE chat_id = ?)").run(id);
  db().prepare("DELETE FROM messages WHERE chat_id = ?").run(id);
  db().prepare("DELETE FROM chats WHERE id = ?").run(id);
  db().prepare("DELETE FROM reads WHERE chat_id = ?").run(id);
  broadcast({ type: "chats" });
}

export function filesDir(): string {
  const dir = runtimeConfig.agentChatFilesDir;
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

export function recordFile(name: string, mime: string, size: number): Attachment {
  const id = randomBytes(12).toString("hex");
  db().prepare("INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, name.slice(0, 200), mime.slice(0, 100), size, now());
  return { id, name: name.slice(0, 200), mime: mime.slice(0, 100), size };
}

export function getFile(id: string): Attachment | undefined {
  if (!/^[0-9a-f]{24}$/.test(id)) return undefined;
  return db().prepare("SELECT id, name, mime, size FROM files WHERE id = ?").get(id) as Attachment | undefined;
}

export function attachmentsFromIds(ids: unknown): Attachment[] {
  if (!Array.isArray(ids)) return [];
  return ids.map((x) => getFile(typeof x === "string" ? x : String((x as { id?: string })?.id || "")))
    .filter((a): a is Attachment => !!a);
}

export const NO_STORE = { "Cache-Control": "no-store, max-age=0" };
