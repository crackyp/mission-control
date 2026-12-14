"use client";

// AgentChat — the "Agent Chat" tab: Telegram-style chat with every Hermes agent on every box.
// Kev DMs any agent, runs the same slash commands, talks to groups, and watches agent<->agent DMs.
// Backend: src/lib/agentchat.ts (hub) + the "missioncontrol" Hermes platform plugin on each box.
// Live updates arrive over /api/agentchat/stream (SSE); /api/agentchat/state is the snapshot.

import { ChangeEvent, ClipboardEvent, DragEvent, KeyboardEvent, ReactNode, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

type Agent = {
  id: string; name: string; box: string; profile: string; color: string; host: string | null;
  online: boolean; lastSeen: number | null; lastActive: number | null; enabled: boolean; commands: [string, string][]; model: string | null;
  modelChoices: { model: string; provider: string }[];
};
type Chat = {
  id: string; kind: "dm" | "group"; title: string; members: string[]; prompt: string; mode: "all" | "mention";
  maxHops: number; hops: number; updatedAt: number; unread: number;
  last: { sender: string; text: string; at: number } | null;
};
type Attachment = { id: string; name: string; mime: string; size: number };
type Message = {
  id: number; chat: string; sender: string; text: string; attachments: Attachment[]; replyTo: number | null;
  createdAt: number; editedAt: number | null; deleted: boolean; kind: string;
};
type Working = { agent: string; chat: string; since: number };
type ModelRow = { agent: string; chat: string; model: string };
type State = { agents: Agent[]; chats: Chat[]; working: Working[]; models: ModelRow[] };

const KEV = "kev";
// Status dot: red = gateway offline/unreachable, green = active in the last 15 min,
// yellow = idle 15-60 min, grey = idle 60+ min (or never active).
const IDLE_MS = 15 * 60_000, AWAY_MS = 60 * 60_000;
type Presence = { color: string; label: string };
function presenceOf(a: Agent): Presence {
  const ago = (t: number) => { const m = Math.floor((Date.now() - t) / 60_000); return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`; };
  if (!a.online) return { color: "#ef4444", label: a.lastSeen ? `Offline · unreachable for ${ago(a.lastSeen)}` : "Offline · never connected" };
  const idle = a.lastActive ? Date.now() - a.lastActive : Infinity;
  if (idle < IDLE_MS) return { color: "#22c55e", label: "Active" + (a.lastActive && idle >= 60_000 ? ` · ${ago(a.lastActive)} ago` : "") };
  if (idle < AWAY_MS) return { color: "#eab308", label: `Idle · ${ago(a.lastActive!)}` };
  return { color: "#9ca3af", label: a.lastActive ? `Idle · ${ago(a.lastActive)}` : "Online · no activity yet" };
}
const AGENT_COLORS = ["#5e6ad2", "#4ade80", "#f59e0b", "#ec4899", "#22d3ee", "#a78bfa", "#f87171", "#84cc16", "#fb923c", "#2dd4bf"];

function colorFor(agents: Agent[], id: string): string {
  if (id === KEV) return "#e5e7eb";
  const idx = agents.findIndex((a) => a.id === id);
  const a = agents[idx];
  if (a && a.color && a.color !== "#5e6ad2") return a.color;
  return AGENT_COLORS[(idx < 0 ? 0 : idx) % AGENT_COLORS.length];
}

function timeLabel(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function fullStamp(ts: number): string {
  return new Date(ts).toLocaleString([], { weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
}

function since(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

function fmtSize(n: number): string {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
}

async function api<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body === undefined ? { cache: "no-store" } : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data as T;
}

// ── message bubble ──────────────────────────────────────────────────────────

function AttachmentView({ a }: { a: Attachment }) {
  const url = `/api/agentchat/file/${a.id}`;
  const save = (withName: boolean) => (
    <a href={`${url}?download=1`} download={a.name} title={`Download ${a.name}`}
      className="inline-flex items-center gap-1 rounded-md border border-linear-border bg-linear-bg px-2 py-1.5 text-xs text-linear-text-secondary hover:bg-linear-bg-hover hover:text-linear-text">
      ⬇{withName && <span className="truncate max-w-[16rem]">{a.name}</span>}
      {withName && <span className="text-linear-text-tertiary">{fmtSize(a.size)}</span>}
    </a>
  );
  let media: ReactNode = null;
  if (a.mime.startsWith("image/")) {
    media = (
      <a href={url} target="_blank" rel="noreferrer" className="block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={a.name} className="max-h-80 max-w-full rounded-md border border-linear-border" />
      </a>
    );
  } else if (a.mime.startsWith("video/")) media = <video src={url} controls className="max-h-80 max-w-full rounded-md" />;
  else if (a.mime.startsWith("audio/")) media = <audio src={url} controls className="w-full max-w-sm" />;
  if (media) return <div className="mt-1 flex flex-col items-start gap-1">{media}{save(true)}</div>;
  return (
    <div className="mt-1 flex items-center gap-1">
      <a href={url} target="_blank" rel="noreferrer" title="Open in a new tab"
        className="inline-flex items-center gap-2 rounded-md border border-linear-border bg-linear-bg px-2.5 py-1.5 text-xs text-linear-text hover:bg-linear-bg-hover">
        📎 <span className="truncate max-w-[16rem]">{a.name}</span>
        <span className="text-linear-text-tertiary">{fmtSize(a.size)}</span>
      </a>
      {save(false)}
    </div>
  );
}

// memo: re-parsing every agent message on each keystroke made typing lag (Kev 12-14).
const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="agentchat-md text-sm leading-relaxed break-words">
      <ReactMarkdown remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer" className="text-linear-accent underline">{children}</a>,
          code: ({ children, className }) => {
            const block = /language-/.test(className || "") || String(children).includes("\n");
            return block
              ? <code className="block whitespace-pre overflow-x-auto rounded-md bg-black/40 p-2.5 my-1.5 text-[12.5px] font-mono">{children}</code>
              : <code className="rounded bg-black/30 px-1 py-0.5 text-[12.5px] font-mono">{children}</code>;
          },
          pre: ({ children }) => <pre className="max-w-full">{children}</pre>,
          table: ({ children }) => <div className="overflow-x-auto my-1.5"><table className="text-xs border-collapse">{children}</table></div>,
          th: ({ children }) => <th className="border border-linear-border px-2 py-1 text-left bg-linear-bg-tertiary">{children}</th>,
          td: ({ children }) => <td className="border border-linear-border px-2 py-1 align-top">{children}</td>,
          ul: ({ children }) => <ul className="list-disc pl-5 my-1">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal pl-5 my-1">{children}</ol>,
          p: ({ children }) => <p className="my-1 whitespace-pre-wrap">{children}</p>,
          h1: ({ children }) => <h3 className="text-base font-semibold mt-2 mb-1">{children}</h3>,
          h2: ({ children }) => <h3 className="text-base font-semibold mt-2 mb-1">{children}</h3>,
          h3: ({ children }) => <h4 className="text-sm font-semibold mt-2 mb-1">{children}</h4>,
          blockquote: ({ children }) => <blockquote className="border-l-2 border-linear-border pl-2 text-linear-text-secondary">{children}</blockquote>,
        }}>
        {text}
      </ReactMarkdown>
    </div>
  );
});

// ── group editor ────────────────────────────────────────────────────────────

function GroupEditor({ agents, chat, onClose, onSaved }: {
  agents: Agent[]; chat: Chat | null; onClose: () => void; onSaved: (id: string) => void;
}) {
  const [title, setTitle] = useState(chat?.title || "");
  const [members, setMembers] = useState<string[]>(chat ? chat.members.filter((m) => m !== KEV) : []);
  const [prompt, setPrompt] = useState(chat?.prompt || "");
  const mode = "mention" as const;
  const [maxHops, setMaxHops] = useState(chat?.maxHops ?? 300);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api<{ id: string }>("/api/agentchat/chats", { action: "save", id: chat?.id, title, members, prompt, mode, maxHops });
      onSaved(res.id);
    } catch (e) { setError(String((e as Error).message)); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!chat || !window.confirm(`Delete "${chat.title}" and its whole history? The agents keep their own session memory.`)) return;
    await api("/api/agentchat/chats", { action: "delete", id: chat.id });
    onSaved("");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="w-full max-w-lg rounded-lg border border-linear-border bg-linear-bg-secondary p-4 space-y-3 max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-sm font-semibold text-linear-text">{chat ? "Edit group" : "New group"}</h3>
        <label className="block text-xs text-linear-text-secondary">Name
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="The Legion of Doom"
            className="mt-1 w-full rounded-md border border-linear-border bg-linear-bg px-2.5 py-1.5 text-sm text-linear-text" />
        </label>
        <div>
          <div className="text-xs text-linear-text-secondary mb-1">Members (you are always in)</div>
          <div className="grid grid-cols-2 gap-1.5">
            {agents.map((a) => (
              <label key={a.id} className="flex items-center gap-2 rounded-md border border-linear-border px-2 py-1.5 text-sm text-linear-text cursor-pointer hover:bg-linear-bg-hover">
                <input type="checkbox" checked={members.includes(a.id)}
                  onChange={(e) => setMembers((m) => e.target.checked ? [...m, a.id] : m.filter((x) => x !== a.id))} />
                <span style={{ color: colorFor(agents, a.id) }}>●</span> {a.name}
                <span className="ml-auto text-[10px] text-linear-text-tertiary">{a.box}</span>
              </label>
            ))}
          </div>
        </div>
        <p className="text-xs text-linear-text-tertiary">Every member sees the group's history, but only agents that are @mentioned (by you or another agent) respond. Use @all to wake everyone.</p>
        <label className="block text-xs text-linear-text-secondary">Agent-to-agent hand-offs before pausing (resets when you speak)
          <input type="number" min={0} max={1000} value={maxHops} onChange={(e) => setMaxHops(Number(e.target.value))}
            className="mt-1 w-28 rounded-md border border-linear-border bg-linear-bg px-2.5 py-1.5 text-sm text-linear-text" />
        </label>
        <label className="block text-xs text-linear-text-secondary">Group instructions (sent to every agent with each message; optional)
          <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={6}
            placeholder="Roles, protocol, how to hand work off…"
            className="mt-1 w-full rounded-md border border-linear-border bg-linear-bg px-2.5 py-1.5 text-sm text-linear-text font-mono" />
        </label>
        {error && <div className="text-xs text-linear-error">{error}</div>}
        <div className="flex items-center gap-2 pt-1">
          {chat && <button onClick={remove} className="rounded-md px-3 py-1.5 text-xs text-linear-error hover:bg-linear-bg-hover">Delete group</button>}
          <button onClick={onClose} className="ml-auto rounded-md px-3 py-1.5 text-xs text-linear-text-secondary hover:bg-linear-bg-hover">Cancel</button>
          <button onClick={save} disabled={busy || !title.trim() || !members.length}
            className="rounded-md bg-linear-accent px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40">{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}

// ── main ────────────────────────────────────────────────────────────────────

export default function AgentChat() {
  const [state, setState] = useState<State>({ agents: [], chats: [], working: [], models: [] });
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<string>("");          // hub chat id, or "agent:<id>" before the DM exists
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(0);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [editingGroup, setEditingGroup] = useState<Chat | null | "new">(null);
  const [connected, setConnected] = useState(false);
  const [openMeta, setOpenMeta] = useState<number | null>(null); // tapped message on touch devices → shows full timestamp/actions
  const [suggestIdx, setSuggestIdx] = useState(0);
  const [showList, setShowList] = useState(true);
  const [, setTick] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const refreshState = useCallback(async () => {
    try {
      setState(await api<State>("/api/agentchat/state"));
      setLoaded(true);
    } catch { /* keep last snapshot */ }
  }, []);

  // Resolve "agent:<id>" to the real DM id once it exists.
  const chatId = useMemo(() => {
    if (!selected.startsWith("agent:")) return selected;
    const id = selected.slice(6);
    return state.chats.find((c) => c.kind === "dm" && c.members.includes(id) && c.members.includes(KEV))?.id || "";
  }, [selected, state.chats]);
  const chatIdRef = useRef(chatId);
  chatIdRef.current = chatId;

  const chat = state.chats.find((c) => c.id === chatId) || null;
  const dmAgentId = selected.startsWith("agent:") ? selected.slice(6)
    : chat?.kind === "dm" && chat.members.includes(KEV) ? chat.members.find((m) => m !== KEV) || "" : "";
  const agentById = useMemo(() => Object.fromEntries(state.agents.map((a) => [a.id, a])), [state.agents]);
  const nameOf = useCallback((id: string) => id === KEV ? "Kev" : id === "system" ? "Mission Control" : agentById[id]?.name || id, [agentById]);

  const loadMessages = useCallback(async (id: string, before?: number) => {
    if (!id) { setMessages([]); setHasMore(false); return; }
    const res = await api<{ messages: Message[]; hasMore: boolean }>(
      `/api/agentchat/messages?chat=${encodeURIComponent(id)}${before ? `&before=${before}` : ""}`);
    if (chatIdRef.current !== id) return;
    setHasMore(res.hasMore);
    setMessages((cur) => before ? [...res.messages, ...cur] : res.messages);
  }, []);

  // Merge-mode reload of the open chat's newest page (server copy wins) — used by the recovery
  // paths below. Unlike loadMessages it never replaces, so pages loaded via "Load earlier
  // messages" survive.
  const refreshMessages = useCallback(async (id: string) => {
    if (!id) return;
    const res = await api<{ messages: Message[]; hasMore: boolean }>(
      `/api/agentchat/messages?chat=${encodeURIComponent(id)}`);
    if (chatIdRef.current !== id) return;
    setHasMore((h) => h || res.hasMore);
    setMessages((cur) => {
      const seen = new Map(cur.map((m) => [m.id, m]));
      for (const m of res.messages) seen.set(m.id, m);
      return [...seen.values()].sort((a, b) => a.id - b.id);
    });
  }, []);

  // Server-backed drafts (Kev 11-27: typed text must survive navigation and follow the user
  // across devices): debounced save of the open composer, flushed on chat switch / send / unmount.
  const draftSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftSavePending = useRef<{ key: string; text: string } | null>(null);
  const lastDraftEditAt = useRef(0);
  const flushDraft = useCallback(() => {
    if (draftSaveTimer.current) { clearTimeout(draftSaveTimer.current); draftSaveTimer.current = null; }
    const p = draftSavePending.current;
    if (p) {
      draftSavePending.current = null;
      api("/api/agentchat/draft", { chat: p.key, text: p.text }).catch(() => {});
    }
  }, []);

  const queueDraft = useCallback((key: string, text: string) => {
    draftSavePending.current = { key, text };
    if (draftSaveTimer.current) clearTimeout(draftSaveTimer.current);
    draftSaveTimer.current = setTimeout(flushDraft, 500);
  }, []);

  useEffect(() => () => flushDraft(), [flushDraft]);

  useEffect(() => { refreshState(); const t = setInterval(refreshState, 15000); return () => clearInterval(t); }, [refreshState]);

  // Recovery paths so the open thread is always current (Kev 11-27: reopening a chat on mobile
  // refreshed nothing, and a half-open SSE socket could silently stop delivering):
  // - the thread pane becoming visible (mobile list -> back into the same chat never changes
  //   chatId, so the [chatId] loader never re-runs);
  // - SSE reconnecting (events missed while disconnected);
  // - the tab returning from the background (iOS suspends EventSource without an error);
  // - a 4s poll while the thread is visible, covering half-open sockets that never error.
  const showListRef = useRef(showList);
  showListRef.current = showList;
  const prevShowList = useRef(true);
  useEffect(() => {
    if (prevShowList.current && !showList && chatId) refreshMessages(chatId).catch(() => {});
    prevShowList.current = showList;
  }, [showList, chatId, refreshMessages]);

  const prevConnected = useRef(false);
  useEffect(() => {
    if (connected && !prevConnected.current && chatIdRef.current) refreshMessages(chatIdRef.current).catch(() => {});
    prevConnected.current = connected;
  }, [connected, refreshMessages]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && chatIdRef.current && !showListRef.current)
        refreshMessages(chatIdRef.current).catch(() => {});
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [refreshMessages]);

  useEffect(() => {
    if (!chatId || showList) return;
    const t = setInterval(() => { refreshMessages(chatIdRef.current).catch(() => {}); }, 4000);
    return () => clearInterval(t);
  }, [chatId, showList, refreshMessages]);
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t); }, []);

  useEffect(() => {
    flushDraft();
    stickRef.current = true;
    loadMessages(chatId).catch(() => {});
    setReplyTo(null);
    // Restore the server-side draft for this chat (typed here or on another device).
    const key = chatId || selectedRef.current;
    if (key) {
      const started = Date.now();
      api<{ text: string }>(`/api/agentchat/draft?chat=${encodeURIComponent(key)}`)
        .then((d) => {
          if ((chatIdRef.current || selectedRef.current) !== key || lastDraftEditAt.current > started) return;
          setDraft(d.text || "");
        })
        .catch(() => {});
    }
  }, [chatId, loadMessages, flushDraft]);

  // Live stream.
  useEffect(() => {
    let es: EventSource | null = null;
    let stateTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleState = () => {
      if (stateTimer) return;
      stateTimer = setTimeout(() => { stateTimer = null; refreshState(); }, 400);
    };
    const open = () => {
      es = new EventSource("/api/agentchat/stream");
      es.onopen = () => setConnected(true);
      es.onerror = () => setConnected(false);
      es.onmessage = (ev) => {
        const data = JSON.parse(ev.data);
        if (data.type === "message") {
          const m = data.message as Message;
          if (m.chat === chatIdRef.current) {
            setMessages((cur) => cur.some((x) => x.id === m.id) ? cur : [...cur, m]);
            if (document.visibilityState === "visible") fetch(`/api/agentchat/messages?chat=${encodeURIComponent(m.chat)}&limit=1`).catch(() => {});
          }
          scheduleState();
        } else if (data.type === "edit") {
          if (data.chat === chatIdRef.current) {
            setMessages((cur) => cur.map((x) => x.id === data.id ? { ...x, text: data.text, editedAt: data.editedAt } : x));
          }
        } else if (data.type === "delete") {
          if (data.chat === chatIdRef.current) setMessages((cur) => cur.filter((x) => x.id !== data.id));
          scheduleState();
        } else if (data.type === "status") {
          setState((s) => {
            const rest = s.working.filter((w) => !(w.agent === data.agent && w.chat === data.chat));
            return { ...s, working: data.state === "done" ? rest
              : [...rest, { agent: data.agent, chat: data.chat, since: s.working.find((w) => w.agent === data.agent && w.chat === data.chat)?.since || data.at }] };
          });
        } else if (data.type === "model") {
          setState((s) => ({ ...s, models: [...s.models.filter((x) => !(x.agent === data.agent && x.chat === data.chat)),
            { agent: data.agent, chat: data.chat, model: data.model }] }));
        } else if (data.type === "chats" || data.type === "agents") {
          scheduleState();
        }
      };
    };
    open();
    return () => { es?.close(); if (stateTimer) clearTimeout(stateTimer); };
  }, [refreshState]);

  // Auto-scroll when at bottom.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, state.working]);

  // Wide tables / code blocks: wheel scrolls THEM horizontally first (Kev 11-27 — a vertical
  // wheel just scrolled the chat while the table stayed cut off, and there was no other way to
  // reach the columns). Once the block is fully scrolled the wheel is released and the chat
  // continues scrolling natively.
  useEffect(() => {
    const pane = scrollRef.current;
    if (!pane) return;
    const onWheel = (e: WheelEvent) => {
      const el = (e.target as HTMLElement).closest?.(".agentchat-md .overflow-x-auto") as HTMLElement | null;
      if (!el || el.scrollWidth <= el.clientWidth) return;
      const d = e.deltaX || e.deltaY;
      if (!d) return;
      const max = el.scrollWidth - el.clientWidth;
      if ((d > 0 && el.scrollLeft >= max - 1) || (d < 0 && el.scrollLeft <= 1)) return;
      el.scrollLeft = Math.max(0, Math.min(max, el.scrollLeft + d));
      e.preventDefault();
    };
    pane.addEventListener("wheel", onWheel, { passive: false });
    return () => pane.removeEventListener("wheel", onWheel);
  }, [selected]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const select = (id: string) => {
    setSelected(id);
    setError("");
    setShowList(false);
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  // ── composer helpers ─────────────────────────────────────────────────────

  const chatAgents: Agent[] = useMemo(() => {
    if (dmAgentId) return agentById[dmAgentId] ? [agentById[dmAgentId]] : [];
    return (chat?.members || []).filter((m) => m !== KEV).map((m) => agentById[m]).filter(Boolean) as Agent[];
  }, [dmAgentId, chat, agentById]);

  const commandList = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of chatAgents) for (const [n, d] of a.commands || []) if (!map.has(n)) map.set(n, d);
    return Array.from(map.entries());
  }, [chatAgents]);

  const suggestions: { label: string; hint: string; insert: string }[] = useMemo(() => {
    const el = inputRef.current;
    const caret = el ? el.selectionStart : draft.length;
    const before = draft.slice(0, caret);
    const slash = /^\/([A-Za-z0-9_]*)$/.exec(before);
    if (slash) {
      const q = slash[1].toLowerCase();
      return commandList.filter(([n]) => n.toLowerCase().startsWith(q)).slice(0, 12)
        .map(([n, d]) => ({ label: `/${n}`, hint: d, insert: `/${n} ` }));
    }
    const at = /(^|\s)@([A-Za-z0-9_]*)$/.exec(before);
    if (at && chat?.kind === "group") {
      const q = at[2].toLowerCase();
      const opts = [...chatAgents.map((a) => ({ label: `@${a.name.replace(/\s+/g, "")}`, hint: `${a.box}${a.online ? "" : " · offline"}` })),
        { label: "@all", hint: "every agent in the group" }];
      return opts.filter((o) => o.label.slice(1).toLowerCase().startsWith(q)).map((o) => ({ ...o, insert: `${o.label} ` }));
    }
    return [];
  }, [draft, commandList, chatAgents, chat]);

  useEffect(() => { setSuggestIdx(0); }, [suggestions.length]);

  const applySuggestion = (s: { insert: string }) => {
    const el = inputRef.current;
    const caret = el ? el.selectionStart : draft.length;
    const before = draft.slice(0, caret);
    const after = draft.slice(caret);
    const replaced = before.replace(/(^\/[A-Za-z0-9_]*$)|(@[A-Za-z0-9_]*$)/, s.insert);
    setDraft(replaced + after);
    setTimeout(() => { el?.focus(); el?.setSelectionRange(replaced.length, replaced.length); }, 0);
  };

  const uploadFiles = async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      setUploading((n) => n + 1);
      try {
        const res = await fetch(`/api/agentchat/upload?name=${encodeURIComponent(f.name || "pasted")}&mime=${encodeURIComponent(f.type || "application/octet-stream")}`,
          { method: "POST", body: f });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "upload failed");
        setPending((p) => [...p, data as Attachment]);
      } catch (e) { setError(String((e as Error).message)); } finally { setUploading((n) => n - 1); }
    }
  };

  const send = async (textOverride?: string) => {
    const text = textOverride ?? draft;
    if (!text.trim() && !pending.length && textOverride === undefined) return;
    const target = chatId || selected;
    if (!target) return;
    setSending(true);
    setError("");
    try {
      const res = await api<{ message: Message }>("/api/agentchat/send", {
        chat: target, text, attachments: textOverride !== undefined ? [] : pending.map((p) => p.id),
        replyTo: textOverride !== undefined ? null : replyTo?.id,
        keepDraft: textOverride !== undefined, // slash commands/quick replies don't spend the typed draft
      });
      if (textOverride === undefined) {
        setDraft("");
        if (draftSaveTimer.current) { clearTimeout(draftSaveTimer.current); draftSaveTimer.current = null; }
        draftSavePending.current = null;
        setPending([]); setReplyTo(null);
      }
      stickRef.current = true;
      if (!chatId) { await refreshState(); setSelected(res.message.chat); }
      else setMessages((cur) => cur.some((x) => x.id === res.message.id) ? cur : [...cur, res.message]);
    } catch (e) { setError(String((e as Error).message)); } finally { setSending(false); }
  };
  const sendRef = useRef(send);
  sendRef.current = send;

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestions.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setSuggestIdx((i) => (i + 1) % suggestions.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setSuggestIdx((i) => (i - 1 + suggestions.length) % suggestions.length); return; }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && draft.trim().split(/\s/).length === 1 && !draft.endsWith(" "))) {
        e.preventDefault(); applySuggestion(suggestions[suggestIdx]); return;
      }
      if (e.key === "Escape") { e.preventDefault(); setDraft((d) => d + " "); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files || []);
    if (files.length) { e.preventDefault(); uploadFiles(files); }
  };
  const onDraftChange = (v: string) => {
    setDraft(v);
    lastDraftEditAt.current = Date.now();
    queueDraft(chatId || selected, v);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files);
  };

  // auto-grow textarea
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(220, el.scrollHeight) + "px";
  }, [draft]);

  // ── derived lists ────────────────────────────────────────────────────────

  const dmFor = (agentId: string) => state.chats.find((c) => c.kind === "dm" && c.members.includes(KEV) && c.members.includes(agentId));
  const groups = state.chats.filter((c) => c.kind === "group");
  const peerDms = state.chats.filter((c) => c.kind === "dm" && !c.members.includes(KEV));
  const workingIn = (cid: string) => state.working.filter((w) => w.chat === cid);
  const isWorkingAnywhere = (agentId: string) => state.working.some((w) => w.agent === agentId);
  const unreadOf = (c: Chat | undefined) => (!c || c.id === chatId ? 0 : c.unread);
  const totalUnread = state.chats.reduce((n, c) => n + unreadOf(c), 0);
  const paused = chat && chat.hops >= chat.maxHops && chat.members.filter((m) => m !== KEV).length > 1;
  const header = dmAgentId ? agentById[dmAgentId] : null;
  const activeWorking = useMemo(() => chatId ? state.working.filter((w) => w.chat === chatId) : [], [chatId, state.working]);
  const offlineAgents = chatAgents.filter((a) => !a.online);
  // Kev's own DM: plain /stop. Groups and agent<->agent DMs: /stop@agent for whoever is working
  // (or every agent member if nobody is known to be working), so mention-only groups still stop.
  const stopAll = async () => {
    if (!chat) return;
    if (chat.kind === "dm" && chat.members.includes(KEV)) { await send("/stop"); return; }
    const ids = activeWorking.length ? Array.from(new Set(activeWorking.map((w) => w.agent))) : chatAgents.map((a) => a.id);
    for (const id of ids) await send(`/stop@${id}`);
  };
  // New gateway session for this chat (same as typing /new). Groups: only the agents currently
  // working, or every agent member when nobody is — mirrors the Stop button's targeting.
  const newSession = async () => {
    if (!chat) return;
    if (chat.kind === "dm" && chat.members.includes(KEV)) { await send("/new"); return; }
    const ids = activeWorking.length ? Array.from(new Set(activeWorking.map((w) => w.agent))) : chatAgents.map((a) => a.id);
    for (const id of ids) await send(`/new@${id}`);
  };

  // Live model for an agent in this chat (its session may have /model'd away from the profile default).
  const modelFor = (agentId: string, cid: string) =>
    state.models.find((x) => x.agent === agentId && x.chat === cid)?.model || agentById[agentId]?.model || null;
  const headerModel = header ? modelFor(header.id, chatId) : null;

  const byId = useMemo(() => Object.fromEntries(messages.map((m) => [m.id, m])), [messages]);

  // ── render ───────────────────────────────────────────────────────────────

  const listItem = (key: string, active: boolean, onClick: () => void, left: React.ReactNode, title: React.ReactNode,
    sub: React.ReactNode, right: React.ReactNode) => (
    <button key={key} onClick={onClick}
      className={`w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors ${active ? "bg-linear-bg-active" : "hover:bg-linear-bg-hover"}`}>
      {left}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-sm text-linear-text truncate">{title}</div>
        <div className="text-xs text-linear-text-tertiary truncate">{sub}</div>
      </div>
      {right}
    </button>
  );

  const unreadBadge = (n: number) => n > 0
    ? <span className="min-w-[1.25rem] rounded-full bg-linear-accent px-1.5 text-center text-[10px] font-semibold text-white">{n > 99 ? "99+" : n}</span>
    : null;

  const avatar = (id: string, size = 28) => (
    <div className="relative shrink-0 rounded-full flex items-center justify-center font-semibold text-[#0e0e10]"
      style={{ width: size, height: size, background: colorFor(state.agents, id), fontSize: size * 0.42 }}>
      {nameOf(id).slice(0, 1).toUpperCase()}
      {agentById[id] && (
        <span title={presenceOf(agentById[id]).label} style={{ background: presenceOf(agentById[id]).color }}
          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-linear-bg-secondary" />
      )}
    </div>
  );

  const preview = (c: Chat | undefined) => {
    if (!c?.last) return "No messages yet";
    const who = c.last.sender === KEV ? "You" : nameOf(c.last.sender);
    return `${who}: ${c.last.text || "📎 attachment"}`;
  };

  // Memoized so typing in the composer (and the 1s tick) doesn't rebuild every bubble.
  const messageList = useMemo(() => (
      messages.map((m, i) => {
        if (m.kind === "system") {
          return <div key={m.id} className="text-center text-[11px] text-linear-text-tertiary py-1">{m.text}</div>;
        }
        const mine = m.sender === KEV;
        const prev = messages[i - 1];
        const grouped = prev && prev.sender === m.sender && prev.kind !== "system" && m.createdAt - prev.createdAt < 5 * 60_000;
        const quoted = m.replyTo ? byId[m.replyTo] : null;
        const streaming = !mine && activeWorking.some((w) => w.agent === m.sender) && i === messages.length - 1;
        return (
          <div key={m.id} className={`group flex gap-2 ${mine ? "flex-row-reverse" : ""} ${grouped ? "-mt-1.5" : ""}`}>
            {!mine && <div className="w-7 shrink-0">{!grouped && avatar(m.sender)}</div>}
            <div className={`max-w-[85%] md:max-w-[75%] min-w-0 ${mine ? "items-end" : ""} flex flex-col`}>
              {!grouped && (
                <div className={`mb-0.5 flex items-center gap-1.5 text-[11px] ${mine ? "flex-row-reverse" : ""}`}>
                  <span className="font-medium" style={{ color: colorFor(state.agents, m.sender) }}>{nameOf(m.sender)}</span>
                  <span className="text-linear-text-tertiary">{timeLabel(m.createdAt)}</span>
                </div>
              )}
              <div className={`rounded-lg px-3 py-1.5 ${mine ? "bg-linear-accent/25 border border-linear-accent/30" : "bg-linear-bg-tertiary border border-linear-border"}`}
                  onClick={() => { if (window.matchMedia?.("(hover: none)").matches) setOpenMeta((v) => (v === m.id ? null : m.id)); }}>
                {quoted && (
                  <div className="mb-1 border-l-2 border-linear-border pl-2 text-xs text-linear-text-tertiary line-clamp-2">
                    <span className="font-medium">{nameOf(quoted.sender)}:</span> {quoted.text.slice(0, 200)}
                  </div>
                )}
                {m.text && (mine ? <div className="text-sm whitespace-pre-wrap break-words text-linear-text">{m.text}</div> : <Markdown text={m.text} />)}
                {m.attachments.map((a) => <AttachmentView key={a.id} a={a} />)}
                {streaming && <span className="inline-block h-3 w-1.5 translate-y-0.5 animate-pulse bg-linear-text-secondary" />}
              </div>
              {!mine && i >= messages.length - 6 && (() => {
                // One-tap answers for Hermes' text prompts (dangerous-command approval, slash confirms).
                const found = Array.from(new Set((m.text.match(/\/(approve|always|session|deny|cancel)\b/g) || [])));
                if (found.length < 2) return null;
                const target = chat?.kind === "group" ? `@${m.sender}` : "";
                return (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {found.map((c) => (
                      <button key={c} onClick={() => sendRef.current(target ? `${c}${target}` : c)}
                        className={`rounded-md border px-2.5 py-0.5 text-xs font-medium ${/deny|cancel/.test(c) ? "border-linear-error/40 text-linear-error" : "border-linear-success/40 text-linear-success"} hover:bg-linear-bg-hover`}>
                        {c}
                      </button>
                    ))}
                  </div>
                );
              })()}
              <div className={`mt-0.5 flex flex-wrap gap-2 text-[10px] text-linear-text-tertiary ${openMeta === m.id ? "opacity-100" : "opacity-0 group-hover:opacity-100"} ${mine ? "justify-end" : ""}`}>
                <span title={fullStamp(m.createdAt)}>{fullStamp(m.createdAt)}</span>
                {m.editedAt && !streaming && <span>edited</span>}
                <button onClick={() => { setReplyTo(m); inputRef.current?.focus(); }} className="hover:text-linear-text">Reply</button>
                <button onClick={() => navigator.clipboard?.writeText(m.text)} className="hover:text-linear-text">Copy</button>
              </div>
            </div>
          </div>
        );
      })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [messages, byId, activeWorking, chat, state.agents, agentById, nameOf, openMeta]);

  return (
    <div className="flex rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden"
      style={{ height: "calc(100dvh - 120px)", minHeight: 420 }}>
      {/* ── sidebar ── */}
      <aside className={`${showList ? "flex" : "hidden"} md:flex w-full md:w-72 shrink-0 flex-col border-r border-linear-border`}>
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-linear-border">
          <span className="text-sm font-semibold text-linear-text">Agent Chat</span>
          {totalUnread > 0 && unreadBadge(totalUnread)}
          <span className={`ml-auto h-2 w-2 rounded-full ${connected ? "bg-linear-success" : "bg-linear-warning"}`} title={connected ? "Live" : "Reconnecting…"} />
        </div>
        <div className="flex-1 overflow-y-auto">
          <div className="px-3 pt-3 pb-1 text-[11px] font-medium uppercase tracking-wider text-linear-text-tertiary">Agents</div>
          {!loaded && <div className="px-3 py-2 text-xs text-linear-text-tertiary">Loading…</div>}
          {loaded && !state.agents.length && <div className="px-3 py-2 text-xs text-linear-text-tertiary">No agents registered yet.</div>}
          {state.agents.filter((a) => a.enabled).map((a) => {
            const c = dmFor(a.id);
            const active = selected === `agent:${a.id}` || (!!c && chatId === c.id);
            return listItem(a.id, active, () => select(c ? c.id : `agent:${a.id}`), avatar(a.id),
              <><span className="truncate">{a.name}</span><span className="text-[10px] text-linear-text-tertiary">{a.box}</span>
                {isWorkingAnywhere(a.id) && <span className="text-[10px] text-linear-warning animate-pulse">working</span>}</>,
              c ? preview(c) : presenceOf(a).label,
              unreadBadge(unreadOf(c)));
          })}

          <div className="flex items-center px-3 pt-4 pb-1">
            <span className="text-[11px] font-medium uppercase tracking-wider text-linear-text-tertiary">Groups</span>
            <button onClick={() => setEditingGroup("new")} className="ml-auto text-xs text-linear-accent hover:underline">+ New</button>
          </div>
          {!groups.length && <div className="px-3 py-1 text-xs text-linear-text-tertiary">No groups yet.</div>}
          {groups.map((c) => listItem(c.id, chatId === c.id, () => select(c.id),
            <div className="h-7 w-7 shrink-0 rounded-md bg-linear-bg-active flex items-center justify-center text-sm">#</div>,
            <><span className="truncate">{c.title}</span>{workingIn(c.id).length > 0 && <span className="text-[10px] text-linear-warning animate-pulse">working</span>}</>,
            preview(c), unreadBadge(unreadOf(c))))}

          {peerDms.length > 0 && (
            <>
              <div className="px-3 pt-4 pb-1 text-[11px] font-medium uppercase tracking-wider text-linear-text-tertiary">Agent ↔ Agent</div>
              {peerDms.map((c) => listItem(c.id, chatId === c.id, () => select(c.id),
                <div className="flex -space-x-2">{c.members.slice(0, 2).map((m) => <div key={m}>{avatar(m, 22)}</div>)}</div>,
                <span className="truncate">{c.members.map(nameOf).join(" ↔ ")}</span>, preview(c), unreadBadge(unreadOf(c))))}
            </>
          )}
        </div>
      </aside>

      {/* ── thread ── */}
      <section className={`${showList ? "hidden" : "flex"} md:flex flex-1 min-w-0 flex-col`} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
        {!selected ? (
          <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-linear-text-tertiary">
            Pick an agent or a group. Everything you can do in Telegram works here — slash commands included.
          </div>
        ) : (
          <>
            {/* header */}
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-linear-border">
              <button onClick={() => setShowList(true)} className="md:hidden rounded-md px-1.5 py-1 text-linear-text-secondary hover:bg-linear-bg-hover">←</button>
              {header ? avatar(header.id, 30) : <div className="h-7 w-7 rounded-md bg-linear-bg-active flex items-center justify-center text-sm">#</div>}
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-linear-text min-w-0">
                  <span className="truncate">{header ? header.name : chat?.kind === "group" ? chat.title : chat ? chat.members.map(nameOf).join(" ↔ ") : ""}</span>
                  {header && (header.modelChoices?.length ?? 0) > 0 ? (
                    <select value={headerModel || ""} disabled={sending || !header.online}
                      title="Model this chat's session is running on — pick another to switch this chat only (your default stays)"
                      onChange={(e) => {
                        const pick = header.modelChoices[Number(e.target.value.split("|")[0])];
                        if (pick && pick.model !== headerModel) send(`/model ${pick.model} --provider ${pick.provider} --session`);
                      }}
                      className="shrink-0 max-w-[16rem] rounded-md border border-linear-border bg-linear-bg px-1.5 py-0.5 font-mono text-[11px] font-normal text-linear-text-secondary hover:bg-linear-bg-hover focus:outline-none cursor-pointer disabled:cursor-default">
                      {headerModel && !header.modelChoices.some((c) => c.model === headerModel) && (
                        <option value={headerModel}>{headerModel}</option>
                      )}
                      {header.modelChoices.map((c, i) => {
                        const dup = header.modelChoices.filter((x) => x.model === c.model).length > 1;
                        const first = header.modelChoices.findIndex((x) => x.model === c.model) === i;
                        return (
                          <option key={`${c.provider}/${c.model}`} value={c.model === headerModel && first ? headerModel : `${i}|${c.model}`}>
                            {c.model}{dup ? ` · ${({ local: "PC", mac: "Mac" } as Record<string, string>)[c.provider.replace(/^custom:/, "")] || c.provider.replace(/^custom:/, "")}` : ""}
                          </option>
                        );
                      })}
                    </select>
                  ) : headerModel && (
                    <span title="Model this chat's session is running on (changes with /model)"
                      className="shrink-0 rounded-md border border-linear-border bg-linear-bg px-1.5 py-0.5 font-mono text-[11px] font-normal text-linear-text-secondary">
                      {headerModel}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-linear-text-tertiary truncate">
                  {header ? `${header.box} · profile ${header.profile}${header.host ? ` · ${header.host}` : ""} · ${presenceOf(header).label.toLowerCase()}`
                    : chat?.kind === "group" ? `${chat.members.length} members · ` + chat.members.map((m) => {
                        const md = m === KEV ? null : modelFor(m, chat.id);
                        return md ? `${nameOf(m)} (${md})` : nameOf(m);
                      }).join(", ")
                    : chat ? `Agents talking to each other — you can read along and step in · `
                      + chat.members.map((m) => `${nameOf(m)} (${modelFor(m, chat.id) || "?"})`).join(", ") : ""}
                </div>
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-1">
                {chatAgents.length > 0 && (
                  <button onClick={stopAll}
                    title={activeWorking.length ? `Stop ${activeWorking.map((w) => nameOf(w.agent)).join(", ")}` : "Stop any running turn"}
                    className="flex items-center gap-1.5 rounded-md border border-linear-error/60 bg-linear-error/10 px-2.5 py-1 text-xs font-medium text-linear-error hover:bg-linear-error/20">
                    <span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-current" />Stop
                  </button>
                )}
                {chatAgents.length > 0 && (
                  <button onClick={newSession}
                    title="Start a fresh session for this chat (same as /new)"
                    className="flex items-center gap-1.5 rounded-md border border-linear-border px-2.5 py-1 text-xs font-medium text-linear-text-secondary hover:bg-linear-bg-hover">
                    ⟳ New session
                  </button>
                )}
                {chat?.kind === "group" && (
                  <button onClick={() => setEditingGroup(chat)} className="rounded-md border border-linear-border px-2 py-0.5 text-[11px] text-linear-text-secondary hover:bg-linear-bg-hover">Edit</button>
                )}
              </div>
            </div>

            {/* messages */}
            <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
              {hasMore && (
                <div className="text-center">
                  <button onClick={() => { stickRef.current = false; loadMessages(chatId, messages[0]?.id); }}
                    className="text-xs text-linear-accent hover:underline">Load earlier messages</button>
                </div>
              )}
              {chatId && !messages.length && (
                <div className="py-10 text-center text-xs text-linear-text-tertiary">No messages yet. Say hi, or send a slash command.</div>
              )}
              {!chatId && <div className="py-10 text-center text-xs text-linear-text-tertiary">Start a conversation with {header?.name}.</div>}
              {messageList}
              {activeWorking.map((w) => (
                <div key={w.agent} className="flex items-center gap-2 text-xs text-linear-text-tertiary pl-9">
                  <span className="flex gap-0.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-linear-text-tertiary animate-bounce" />
                    <span className="h-1.5 w-1.5 rounded-full bg-linear-text-tertiary animate-bounce [animation-delay:150ms]" />
                    <span className="h-1.5 w-1.5 rounded-full bg-linear-text-tertiary animate-bounce [animation-delay:300ms]" />
                  </span>
                  {nameOf(w.agent)} is working · {since(w.since)}
                  <button onClick={() => send(chat?.kind === "group" ? `/stop@${w.agent}` : "/stop")} className="text-linear-error hover:underline">stop</button>
                </div>
              ))}
            </div>

            {/* composer */}
            <div className="border-t border-linear-border p-2.5 relative">
              {paused && (
                <div className="mb-2 flex items-center gap-2 rounded-md border border-linear-warning/40 bg-linear-warning/10 px-2.5 py-1.5 text-xs text-linear-warning">
                  Agent-to-agent hand-offs paused at {chat!.maxHops}.
                  <button onClick={() => api("/api/agentchat/chats", { action: "resume", id: chat!.id })} className="ml-auto underline">Let them continue</button>
                </div>
              )}
              {offlineAgents.length > 0 && (
                <div className="mb-2 text-[11px] text-linear-warning">
                  {offlineAgents.map((a) => a.name).join(", ")} {offlineAgents.length === 1 ? "is" : "are"} offline — messages wait until {offlineAgents.length === 1 ? "its" : "their"} gateway reconnects.
                </div>
              )}
              {replyTo && (
                <div className="mb-2 flex items-center gap-2 rounded-md bg-linear-bg-tertiary px-2.5 py-1.5 text-xs text-linear-text-secondary">
                  <span className="truncate">Replying to <b>{nameOf(replyTo.sender)}</b>: {replyTo.text.slice(0, 120)}</span>
                  <button onClick={() => setReplyTo(null)} className="ml-auto text-linear-text-tertiary hover:text-linear-text">✕</button>
                </div>
              )}
              {(pending.length > 0 || uploading > 0) && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {pending.map((p) => (
                    <span key={p.id} className="inline-flex items-center gap-1.5 rounded-md border border-linear-border bg-linear-bg px-2 py-1 text-xs text-linear-text">
                      📎 <span className="max-w-[12rem] truncate">{p.name}</span>
                      <button onClick={() => setPending((x) => x.filter((y) => y.id !== p.id))} className="text-linear-text-tertiary hover:text-linear-text">✕</button>
                    </span>
                  ))}
                  {uploading > 0 && <span className="text-xs text-linear-text-tertiary">Uploading {uploading}…</span>}
                </div>
              )}
              {suggestions.length > 0 && (
                <div className="absolute bottom-full left-2.5 right-2.5 mb-1 max-h-64 overflow-y-auto rounded-md border border-linear-border bg-linear-bg-secondary shadow-linear-lg z-10">
                  {suggestions.map((s, i) => (
                    <button key={s.label} onMouseDown={(e) => { e.preventDefault(); applySuggestion(s); }}
                      className={`flex w-full items-baseline gap-3 px-3 py-1.5 text-left ${i === suggestIdx ? "bg-linear-bg-active" : "hover:bg-linear-bg-hover"}`}>
                      <span className="font-mono text-sm text-linear-text">{s.label}</span>
                      <span className="truncate text-xs text-linear-text-tertiary">{s.hint}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="flex items-end gap-2">
                <button onClick={() => fileRef.current?.click()} title="Attach files"
                  className="shrink-0 rounded-md p-2 text-linear-text-secondary hover:bg-linear-bg-hover hover:text-linear-text">📎</button>
                <input ref={fileRef} type="file" multiple className="hidden"
                  onChange={(e: ChangeEvent<HTMLInputElement>) => { if (e.target.files) uploadFiles(e.target.files); e.target.value = ""; }} />
                <textarea ref={inputRef} value={draft} onChange={(e) => onDraftChange(e.target.value)} onKeyDown={onKeyDown} onPaste={onPaste}
                  rows={1} placeholder={chat?.kind === "group" ? "Message the group — @mention who should respond, / for commands" : "Message — / for commands"}
                  className="flex-1 resize-none rounded-md border border-linear-border bg-linear-bg px-3 py-2 text-sm text-linear-text placeholder:text-linear-text-tertiary focus:outline-none focus:border-linear-accent" />
                <button onClick={() => send()} disabled={sending || uploading > 0 || (!draft.trim() && !pending.length)}
                  className="shrink-0 rounded-md bg-linear-accent px-3.5 py-2 text-sm font-medium text-white disabled:opacity-40">Send</button>
              </div>
              {error && <div className="mt-1.5 text-xs text-linear-error">{error}</div>}
            </div>
          </>
        )}
      </section>

      {editingGroup && (
        <GroupEditor agents={state.agents.filter((a) => a.enabled)} chat={editingGroup === "new" ? null : editingGroup}
          onClose={() => setEditingGroup(null)}
          onSaved={(id) => { setEditingGroup(null); refreshState(); if (id) select(id); else setSelected(""); }} />
      )}
    </div>
  );
}
