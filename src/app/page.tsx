"use client";

import { DragDropContext, Draggable, Droppable } from "@hello-pangea/dnd";
import type { DropResult } from "@hello-pangea/dnd";
import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from "react";
import HermesSubagents, { HermesActivityTimeline, HermesTokenUsage } from "@/components/HermesSubagents";
import BuildWorkerTile from "@/components/BuildWorkerTile";
import { isHermesAgent } from "@/lib/hermes-agents";
import { SummonControls, SummonPicker } from "@/components/KanbanSummon";
import LlmUsageDashboard from "@/components/LlmUsageDashboard";
import LlamaSwapDashboard from "@/components/LlamaSwapDashboard";
import BlinkDashboard from "@/components/BlinkDashboard";
import MediaStudio from "@/components/MediaStudio";
import AgentChat from "@/components/AgentChat";
import KnowledgeBase from "@/components/KnowledgeBase";
import TokenUsageDashboard from "@/components/TokenUsageDashboard";
import NewsletterDashboard from "@/components/NewsletterDashboard";

type TaskStatus = "onhold" | "todo" | "inprogress" | "done";

type TaskHistoryEntry = {
  at: string;
  from?: TaskStatus;
  to?: TaskStatus;
  by: string;
  note?: string;
};

type Task = {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  createdAt: string;
  assignee?: string;
  parentId?: string;
  notes?: string;
  completedAt?: string;
  history?: TaskHistoryEntry[];
  attachments?: Attachment[];
};

type Attachment = {
  id: string;
  name: string;
  file: string;
  size: number;
  type: string;
  at: string;
};

type TaskFile = {
  tasks: Task[];
};

type Reminder = {
  id: string;
  text: string;
  createdAt: string;
  done: boolean;
};

type IdeaStatus = "inbox" | "exploring" | "ready" | "parked" | "archived";

type Idea = {
  id: string;
  title: string;
  body: string;
  whyItMatters?: string;
  nextStep?: string;
  status: IdeaStatus;
  tags: string[];
  revisitAt?: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  attachments?: Attachment[];
};

type Goals = {
  career: string[];
  personal: string[];
  business: string[];
};

type Service = {
  name: string;
  status: "running" | "stopped" | "failed" | "unknown";
  description: string;
  ports?: number[];
  details?: string;
};

type HermesCronJob = {
  id: string;
  name?: string;
  prompt?: string;
  schedule?: { kind?: string; expr?: string; display?: string; everyMs?: number };
  schedule_display?: string;
  enabled?: boolean;
  state?: string;
  next_run_at?: string | null;
  last_run_at?: string | null;
  last_status?: string | null;
  script?: string | null;
  no_agent?: boolean;
  model?: string | null;
  provider?: string | null;
  deliver?: string | null;
  repeat?: { times?: number | null; completed?: number | null };
  workdir?: string | null;
  last_error?: string | null;
  last_delivery_error?: string | null;
  created_at?: string | null;
};

type HermesInstance = {
  id: string;
  name: string;
  online: boolean;
  jobs: HermesCronJob[];
  error?: string;
};

type HermesJobForm = {
  name: string;
  schedule: string;
  prompt: string;
  deliver: string;
  repeat: string;
  script: string;
  noAgent: boolean;
  model: string;
  provider: string;
};

type CronJob = {
  id: string;
  name: string;
  enabled?: boolean;
  schedule?: any;
  state?: any;
  sessionTarget?: string;
  agentId?: string;
  payload?: any;
  delivery?: any;
};

type CronRun = {
  ts?: number;
  runAtMs?: number;
  durationMs?: number;
  status?: string;
  action?: string;
  summary?: string;
  deliveryStatus?: string;
  sessionId?: string;
};

const isHeartbeatCronJob = (job: { name?: string; agentId?: string }) =>
  job.name === "heartbeat-main" ||
  (job.agentId === "main" && job.name?.toLowerCase().includes("heartbeat")) ||
  Boolean(job.name?.toLowerCase().startsWith("heartbeat-"));

type AgentFile = {
  path: string;
  name: string;
  type: "context" | "daily";
  date?: string;
  text?: string;
  modifiedAt?: number;
};

type TokenUsage = {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
};

type SessionTokenInfo = {
  sessionId: string;
  label?: string;
  updatedAt?: number;
  usage: TokenUsage;
};

type AgentTokenUsage = {
  current?: SessionTokenInfo;
  recent: SessionTokenInfo[];
  totals: TokenUsage;
  contextCurrentTokens?: number;
  contextMaxTokens?: number;
};

type LiveActivityStep = {
  label: string;
  at?: number;
  tool?: string;
};

type AgentLiveActivity = {
  now: string;
  detail?: string;
  command?: string;
  tool?: string;
  at?: number;
  elapsedMs?: number;
  history: LiveActivityStep[];
};



const DEFAULT_DISCORD_CHANNEL_TO = process.env.NEXT_PUBLIC_DEFAULT_DISCORD_CHANNEL_TO || "channel:your-channel-id";

type Agent = {
  id: string;
  name: string;
  role: string;
  emoji: string;
  files: AgentFile[];
  lastActive?: number;
  currentWork?: string;
  presence?: "idle" | "waking" | "working";
  presenceTask?: string;
  presenceUpdatedAt?: number;
  tokenUsage?: AgentTokenUsage;
  liveActivity?: AgentLiveActivity;
  model?: string;
};

type WakeQueueJob = {
  id: string;
  name: string;
  enabled: boolean;
  at?: string;
  nextRunAtMs?: number;
  runningAtMs?: number;
  lastStatus?: string;
  stuck: boolean;
};

type AgentControlStatus = {
  agent: string;
  killed: boolean;
  killInfo?: { killed_at?: string; reason?: string; killed_by?: string } | null;
  status?: string;
  inboxCount?: number;
  recentHandoffs?: number;
  lastUpdate?: string | null;
  task?: string;
};

type HandoffTrace = {
  handoffs: Array<{ time: string; from: string; to: string; message: string }>;
  loops: Array<{ pair: string; count: number; warning: boolean }>;
  totalHandoffs: number;
  timeRangeHours: number;
};

type SubagentPresence = "working" | "recent" | "stale";

type Subagent = {
  id: string;
  sessionKey: string;
  label: string | null;
  model: string | null;
  updatedAt: number | null;
  presence: SubagentPresence;
  task?: string;
};

const columns: Array<{
  id: TaskStatus;
  title: string;
  color: string;
  dotColor: string;
  agentProtected?: boolean;
}> = [
  {
    id: "onhold",
    title: "On Hold",
    color: "text-linear-error",
    dotColor: "bg-linear-error",
    agentProtected: true,
  },
  {
    id: "todo",
    title: "To Do",
    color: "text-linear-text-secondary",
    dotColor: "bg-linear-text-tertiary",
  },
  {
    id: "inprogress",
    title: "In Progress",
    color: "text-linear-accent",
    dotColor: "bg-linear-accent",
  },
  {
    id: "done",
    title: "Done",
    color: "text-linear-success",
    dotColor: "bg-linear-success",
  },
];

const goalCategories: Array<{ id: keyof Goals; title: string }> = [
  { id: "career", title: "Career" },
  { id: "personal", title: "Personal" },
  { id: "business", title: "Business" },
];

const ideaStatuses: IdeaStatus[] = ["inbox", "exploring", "ready", "parked", "archived"];

const ideaStatusLabels: Record<IdeaStatus, string> = {
  inbox: "Inbox",
  exploring: "Exploring",
  ready: "Ready",
  parked: "Parked",
  archived: "Archived",
};

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// Parse YYYY-MM-DD as local date (avoids UTC timezone shift)
function parseLocalDate(dateStr: string): Date {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseTagInput(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean)
    )
  );
}

function addDaysLocal(days: number): string {
  const next = new Date();
  next.setHours(0, 0, 0, 0);
  next.setDate(next.getDate() + days);
  return formatLocalYmd(next);
}

function nextSaturdayLocal(): string {
  const next = new Date();
  next.setHours(0, 0, 0, 0);
  const day = next.getDay(); // 0 Sun ... 6 Sat
  const daysUntilSaturday = day <= 6 ? (6 - day || 7) : 7;
  next.setDate(next.getDate() + daysUntilSaturday);
  return formatLocalYmd(next);
}

function formatDurationCompact(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0s";
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}



function reorder<T>(list: T[], startIndex: number, endIndex: number) {
  const result = Array.from(list);
  const [removed] = result.splice(startIndex, 1);
  result.splice(endIndex, 0, removed);
  return result;
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2);
}

function getWeekDates() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * 24 * 60 * 60 * 1000));
}

// Hermes cron sources: Mac/PC default profiles plus Mark (Mac profile) and
// Rich (PC profile), the Sterling Cooper marketing team.
type HermesSource = "mac" | "pc" | "mark" | "rich";
const HERMES_SOURCES: HermesSource[] = ["mac", "pc", "mark", "rich"];
const hermesSourceLabel = (src: string) =>
  src === "pc" ? "PC" : src === "mark" ? "Mark" : src === "rich" ? "Rich" : "Mac";
const hermesSourceText = (src: string) =>
  src === "pc" ? "text-purple-300" : src === "mark" ? "text-amber-300" : src === "rich" ? "text-emerald-300" : "text-sky-300";
const hermesSourceBorder = (src: string) =>
  src === "pc" ? "border-purple-500/40" : src === "mark" ? "border-amber-500/40" : src === "rich" ? "border-emerald-500/40" : "border-sky-500/40";

const scheduleColorStyles = [
  "bg-amber-500/15 border-amber-400/40 text-amber-200",
  "bg-emerald-500/15 border-emerald-400/40 text-emerald-200",
  "bg-sky-500/15 border-sky-400/40 text-sky-200",
  "bg-violet-500/15 border-violet-400/40 text-violet-200",
  "bg-rose-500/15 border-rose-400/40 text-rose-200",
  "bg-orange-500/15 border-orange-400/40 text-orange-200",
  "bg-teal-500/15 border-teal-400/40 text-teal-200",
  "bg-indigo-500/15 border-indigo-400/40 text-indigo-200",
];

function colorForName(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % scheduleColorStyles.length;
  return scheduleColorStyles[index];
}

// Turn machine slugs like "mission-control-todo-7am" into "Mission Control To-Do · 7 AM"
const SCHEDULE_ACRONYMS: Record<string, string> = {
  kpi: "KPI", qa: "QA", mc: "MC", seo: "SEO", api: "API", ai: "AI", it: "IT", llm: "LLM", crm: "CRM",
};
const SCHEDULE_WORD_FIXES: Record<string, string> = {
  kevteaches: "KevTeaches", phase2: "Phase 2", yowatari: "Yowatari", soulmega: "Soulmega",
};
function prettyScheduleName(name: string): { base: string; time: string } {
  if (!name) return { base: "Untitled", time: "" };
  let s = name.trim();
  let time = "";
  const tm = s.match(/[-_ ](\d{1,2})(\d{2})?\s?(am|pm)$/i);
  if (tm) {
    time = `${tm[1]}${tm[2] ? `:${tm[2]}` : ""} ${tm[3].toUpperCase()}`;
    s = s.slice(0, tm.index);
  }
  const words = s
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => {
      const lw = w.toLowerCase();
      if (SCHEDULE_ACRONYMS[lw]) return SCHEDULE_ACRONYMS[lw];
      if (SCHEDULE_WORD_FIXES[lw]) return SCHEDULE_WORD_FIXES[lw];
      return w.charAt(0).toUpperCase() + w.slice(1);
    });
  return { base: words.join(" ") || name, time };
}

function toLocalDateTime(value?: string) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

// Linear-style icons
const Icons = {
  plus: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="5" x2="12" y2="19"></line>
      <line x1="5" y1="12" x2="19" y2="12"></line>
    </svg>
  ),
  trash: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3,6 5,6 21,6"></polyline>
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path>
      <line x1="10" y1="11" x2="10" y2="17"></line>
      <line x1="14" y1="11" x2="14" y2="17"></line>
    </svg>
  ),
  edit: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
    </svg>
  ),
  check: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20,6 9,17 4,12"></polyline>
    </svg>
  ),
  x: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18"></line>
      <line x1="6" y1="6" x2="18" y2="18"></line>
    </svg>
  ),
  inbox: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="22,12 16,12 14,15 10,15 8,12 2,12"></polyline>
      <path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"></path>
    </svg>
  ),
  target: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10"></circle>
      <circle cx="12" cy="12" r="6"></circle>
      <circle cx="12" cy="12" r="2"></circle>
    </svg>
  ),
  settings: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3"></circle>
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
    </svg>
  ),
  search: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8"></circle>
      <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
    </svg>
  ),
  calendar: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
      <line x1="16" y1="2" x2="16" y2="6"></line>
      <line x1="8" y1="2" x2="8" y2="6"></line>
      <line x1="3" y1="10" x2="21" y2="10"></line>
    </svg>
  ),
  twitter: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M23 3a10.9 10.9 0 0 1-3.14 1.53A4.48 4.48 0 0 0 12 7.5v1A10.66 10.66 0 0 1 3 4s-4 9 5 13a11.64 11.64 0 0 1-7 2c9 5 20 0 20-11.5a4.5 4.5 0 0 0-.08-.83A7.72 7.72 0 0 0 23 3z"></path>
    </svg>
  ),
  marketing: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
      <polyline points="22 4 12 14.01 9 11.01"></polyline>
    </svg>
  ),
  bell: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 17h5l-1.4-1.4a2 2 0 0 1-.6-1.4V11a6 6 0 1 0-12 0v3.2a2 2 0 0 1-.6 1.4L4 17h5"></path>
      <path d="M9 17a3 3 0 0 0 6 0"></path>
    </svg>
  ),
  menu: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="3" y1="6" x2="21" y2="6"></line>
      <line x1="3" y1="12" x2="21" y2="12"></line>
      <line x1="3" y1="18" x2="21" y2="18"></line>
    </svg>
  ),
  chevronLeft: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="15,18 9,12 15,6"></polyline>
    </svg>
  ),
  sortAsc: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="18,15 12,9 6,15"></polyline>
    </svg>
  ),
  sortDesc: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6,9 12,15 18,9"></polyline>
    </svg>
  ),
  brain: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 1.98-3A2.5 2.5 0 0 1 9.5 2Z"></path>
      <path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-1.98-3A2.5 2.5 0 0 0 14.5 2Z"></path>
    </svg>
  ),
  idea: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 18h6"></path>
      <path d="M10 22h4"></path>
      <path d="M8 14a6 6 0 1 1 8 0c-.6.5-1 1.3-1 2.1V17h-6v-.9c0-.8-.4-1.6-1-2.1z"></path>
    </svg>
  ),
  robot: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="11" width="18" height="10" rx="2"></rect>
      <circle cx="12" cy="5" r="2"></circle>
      <path d="M12 7v4"></path>
      <line x1="8" y1="16" x2="8" y2="16"></line>
      <line x1="16" y1="16" x2="16" y2="16"></line>
    </svg>
  ),
  mail: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path>
      <polyline points="22,6 12,13 2,6"></polyline>
    </svg>
  ),
  chart: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="20" x2="18" y2="10"></line>
      <line x1="12" y1="20" x2="12" y2="4"></line>
      <line x1="6" y1="20" x2="6" y2="14"></line>
    </svg>
  ),
  chip: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="7" y="7" width="10" height="10" rx="1"></rect>
      <path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"></path>
    </svg>
  ),
  film: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="2" width="20" height="20" rx="2.18"></rect>
      <path d="M7 2v20M17 2v20M2 12h20M2 7h5M2 17h5M17 17h5M17 7h5"></path>
    </svg>
  ),
  camera: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M23 7l-7 5 7 5V7z"></path>
      <rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect>
    </svg>
  ),
  book: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
    </svg>
  ),
  chevronRight: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="9,6 15,12 9,18"></polyline>
    </svg>
  ),
};

// Artifact lifecycle colors, mirroring the marketing engine's console
const marketingStatusStyles: Record<string, string> = {
  draft: "bg-purple-400",
  blocked: "bg-linear-error",
  pending_review: "bg-linear-accent",
  approved: "bg-linear-success",
  published: "bg-linear-success",
  rejected: "bg-linear-error",
  scheduled: "bg-linear-warning",
};

// Markdown -> HTML for artifact previews, a port of the marketing engine's
// renderer (engine/render.py) so the preview matches what gets published:
// headings, fenced code, ul/ol lists, inline code, bold, italic, paragraphs.
function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function mdInline(text: string) {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
}

// The individual tweets in an X draft, in posting order. Mirrors
// compliance.split_tweets() so the editor's counts match what the gate counts —
// splits on a line containing only '---' and drops empty parts.
function splitTweets(body: string) {
  return (body || "")
    .split(/\n\s*---\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function markdownToHtml(md: string) {
  const lines = (md || "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let listTag: "ul" | "ol" | null = null;
  const closeList = () => {
    if (listTag) {
      out.push(`</${listTag}>`);
      listTag = null;
    }
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      closeList();
      i++;
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      closeList();
      const level = heading[1].length;
      out.push(`<h${level}>${mdInline(heading[2])}</h${level}>`);
      i++;
      continue;
    }
    if (/^```/.test(line)) {
      closeList();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      out.push(`<pre><code>${escapeHtml(buf.join("\n"))}</code></pre>`);
      continue;
    }
    const bullet = line.match(/^[-*]\s+(.*)$/);
    if (bullet) {
      if (listTag !== "ul") {
        closeList();
        out.push("<ul>");
        listTag = "ul";
      }
      out.push(`<li>${mdInline(bullet[1])}</li>`);
      i++;
      continue;
    }
    const numbered = line.match(/^\d+\.\s+(.*)$/);
    if (numbered) {
      if (listTag !== "ol") {
        closeList();
        out.push("<ol>");
        listTag = "ol";
      }
      out.push(`<li>${mdInline(numbered[1])}</li>`);
      i++;
      continue;
    }
    closeList();
    out.push(`<p>${mdInline(line)}</p>`);
    i++;
  }
  closeList();
  return out.join("\n");
}

export default function Home() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const isDraggingRef = useRef(false);
  
  // Add task modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [showSummonPicker, setShowSummonPicker] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskDescription, setNewTaskDescription] = useState("");
  const [newTaskStatus, setNewTaskStatus] = useState<TaskStatus>("todo");
  const [newTaskAssignee, setNewTaskAssignee] = useState("");
  const [newTaskFiles, setNewTaskFiles] = useState<File[]>([]);

  // Goals state
  const [goals, setGoals] = useState<Goals>({ career: [], personal: [], business: [] });
  const [activePanel, setActivePanel] = useState<"none" | "goals" | "services" | "calendar" | "personalCalendar" | "twitter" | "marketing" | "reminders" | "ideas" | "contentIdeas" | "memory" | "agents" | "comms" | "bitches" | "kpi" | "ga" | "llamaswap" | "h3studio" | "blink" | "kb" | "llmUsage" | "tokenUsage" | "agentChat">("agentChat"); // Kev 11-26: open on Agent Chat
  const [editingGoal, setEditingGoal] = useState<{ category: keyof Goals; index: number } | null>(null);
  const [editingGoalText, setEditingGoalText] = useState("");
  const [newGoalCategory, setNewGoalCategory] = useState<keyof Goals>("career");
  const [newGoalText, setNewGoalText] = useState("");

  // Services state
  const [services, setServices] = useState<Service[]>([]);
  const [selectedService, setSelectedService] = useState<Service | null>(null);

  // Reminders state
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [newReminderText, setNewReminderText] = useState("");
  const [reminderFilter, setReminderFilter] = useState<"all" | "open" | "done">("open");
  const [editingReminderId, setEditingReminderId] = useState<string | null>(null);
  const [editingReminderText, setEditingReminderText] = useState("");
  const [isLoadingReminders, setIsLoadingReminders] = useState(false);
  const [reminderError, setReminderError] = useState<string | null>(null);

  // Idea Vault state
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [isLoadingIdeas, setIsLoadingIdeas] = useState(false);
  const [ideaError, setIdeaError] = useState<string | null>(null);
  const [ideaFilter, setIdeaFilter] = useState<"all" | "due" | IdeaStatus>("all");
  const [showIdeaModal, setShowIdeaModal] = useState(false);
  const [editingIdea, setEditingIdea] = useState<Idea | null>(null);
  const [ideaModalError, setIdeaModalError] = useState<string | null>(null);
  const [quickIdeaTitle, setQuickIdeaTitle] = useState("");
  const [ideaForm, setIdeaForm] = useState<{
    title: string;
    body: string;
    whyItMatters: string;
    nextStep: string;
    status: IdeaStatus;
    tagsText: string;
    revisitAt: string;
    pinned: boolean;
  }>({
    title: "",
    body: "",
    whyItMatters: "",
    nextStep: "",
    status: "inbox",
    tagsText: "",
    revisitAt: "",
    pinned: false,
  });

  // Content Ideas state
  type ContentIdea = {
    id: string;
    title: string;
    body: string;
    tags: string[];
    status: "inbox" | "ready" | "published" | "archived";
    consumed: boolean;
    createdAt: string;
    updatedAt: string;
  };
  const [contentIdeas, setContentIdeas] = useState<ContentIdea[]>([]);
  const [isLoadingContentIdeas, setIsLoadingContentIdeas] = useState(false);
  const [showContentIdeaModal, setShowContentIdeaModal] = useState(false);
  const [newContentIdeaTitle, setNewContentIdeaTitle] = useState("");
  const [newContentIdeaBody, setNewContentIdeaBody] = useState("");
  const [newContentIdeaTags, setNewContentIdeaTags] = useState("");

  // My Stories (Kev's real stories; the only source for first-person posts by Mark/Rich)
  type Story = {
    id: string;
    title: string;
    when: string;
    story: string;
    lesson: string;
    canNameOrg: boolean;
    createdAt: string;
    updatedAt: string;
  };
  const emptyStoryForm = { title: "", when: "", story: "", lesson: "", canNameOrg: false };
  const [stories, setStories] = useState<Story[]>([]);
  const [isLoadingStories, setIsLoadingStories] = useState(false);
  const [storyModalOpen, setStoryModalOpen] = useState(false);
  const [editingStoryId, setEditingStoryId] = useState<string | null>(null);
  const [storyForm, setStoryForm] = useState(emptyStoryForm);
  const [isSavingStory, setIsSavingStory] = useState(false);
  const [storyError, setStoryError] = useState("");
  const [expandedStoryId, setExpandedStoryId] = useState<string | null>(null);

  // Engine topics state (the marketing engine's self-replenishing content calendar)
  type EngineTopic = {
    id: number;
    slug: string;
    title: string;
    keyword: string;
    intent: string;
    audience: string;
    status: string;
    notes: string | null;
    created_at: number;
  };
  const [engineTopics, setEngineTopics] = useState<EngineTopic[]>([]);
  const [isLoadingEngineTopics, setIsLoadingEngineTopics] = useState(false);
  const [editingTopic, setEditingTopic] = useState<EngineTopic | null>(null);
  const [topicForm, setTopicForm] = useState({ title: "", keyword: "", status: "planned", notes: "" });
  const [isSavingTopic, setIsSavingTopic] = useState(false);

  // Schedule/Calendar state
  const [scheduleData, setScheduleData] = useState<Record<string, Array<{
    id: string;
    name: string;
    enabled: boolean;
    nextRun: number | null;
    lastRun: number | null;
    lastStatus: string | null;
    source?: string;
    runStatus?: string | null; // set on today's past occurrences; null = no run recorded
  }>>>({});
  const [scheduleViewMode, setScheduleViewMode] = useState<"week" | "calendar">("week");
  const [scheduleMonth, setScheduleMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [scheduleCalendarData, setScheduleCalendarData] = useState<Record<string, { scheduled: any[]; runs: any[] }>>({});
  const [selectedScheduleDay, setSelectedScheduleDay] = useState<string | null>(null);
  const [cronJobs, setCronJobs] = useState<CronJob[]>([]);
  const [showCronManager, setShowCronManager] = useState(false);
  const [editingJob, setEditingJob] = useState<CronJob | null>(null);
  const [jobForm, setJobForm] = useState<any>(null);
  const [jobBase, setJobBase] = useState<any>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const [savingJob, setSavingJob] = useState(false);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [cronSource, setCronSource] = useState<"openclaw" | HermesSource>("openclaw");
  const [hermesInstances, setHermesInstances] = useState<HermesInstance[]>([]);
  // Cron Manager bulk pause/resume: job ids ticked in the current source's list.
  const [bulkCronIds, setBulkCronIds] = useState<string[]>([]);
  const [bulkCronBusy, setBulkCronBusy] = useState(false);
  // "Pause all crons" (Scheduled Tasks header), see /api/cron/pause-all.
  const [cronPause, setCronPause] = useState<{
    status: "idle" | "pausing" | "paused" | "resuming";
    pausedAt?: number;
    items: unknown[];
    errors: string[];
  } | null>(null);
  const fetchCronPause = useCallback(async () => {
    try {
      const res = await fetch("/api/cron/pause-all", { cache: "no-store" });
      if (res.ok) setCronPause(await res.json());
    } catch (error) {
      console.error("Failed to fetch cron pause state", error);
    }
  }, []);
  const cronPauseAction = async (action: "pause" | "resume") => {
    if (action === "pause" && !confirm("Pause every cron on OpenClaw, Mac, PC, Mark and Rich? They stay paused until you press Resume.")) return;
    try {
      const res = await fetch("/api/cron/pause-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (res.ok) setCronPause(await res.json());
    } catch (error) {
      console.error("Failed to change cron pause", error);
    }
  };
  const [hermesLoading, setHermesLoading] = useState(false);
  const [hermesBusy, setHermesBusy] = useState(false);
  const [hermesError, setHermesError] = useState<string | null>(null);
  const [hermesJobForm, setHermesJobForm] = useState<HermesJobForm | null>(null);
  const [hermesEditingId, setHermesEditingId] = useState<string | null>(null);
  const [selectedHermesJob, setSelectedHermesJob] = useState<{ source: HermesSource; id: string } | null>(null);
  const [hermesRuns, setHermesRuns] = useState<any[]>([]);
  const [loadingHermesRuns, setLoadingHermesRuns] = useState(false);
  const [twitterItems, setTwitterItems] = useState<any[]>([]);
  const [marketingArtifacts, setMarketingArtifacts] = useState<any[]>([]);
  const [isPostingTweet, setIsPostingTweet] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [twitterSort, setTwitterSort] = useState<{ col: string; dir: "asc" | "desc" }>({ col: "date", dir: "desc" });
  const [showPosted, setShowPosted] = useState(false);
  const [twitterPage, setTwitterPage] = useState(1);
  const [twitterPageSize, setTwitterPageSize] = useState(25);
  const [marketingSort, setMarketingSort] = useState<{ col: string; dir: "asc" | "desc" }>({ col: "updated", dir: "desc" });
  const [selectedArtifact, setSelectedArtifact] = useState<any | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [hydrated, setHydrated] = useState(false); // false during SSR/first paint: render the mobile-safe shell (nav hidden, no margin) so phones never get the desktop ml-56 squeeze
  // Pre-hydration the nav is hidden everywhere (mobile-safe default): on a phone the SSR'd
  // ml-56 + fixed nav squeezed the whole app to ~166px, which is what broke horizontal
  // table scrolling in Agent Chat (tables scrolled inside a ~46px porthole).
  const sidebarShown = hydrated ? sidebarOpen : false;
  const edgeSwipeStartXRef = useRef<number | null>(null);
  const edgeSwipeStartYRef = useRef<number | null>(null);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [editingTaskMode, setEditingTaskMode] = useState(false);
  const [editTaskTitle, setEditTaskTitle] = useState("");
  const [editTaskDesc, setEditTaskDesc] = useState("");
  const [editTaskAssignee, setEditTaskAssignee] = useState("");
  const [selectedCronJob, setSelectedCronJob] = useState<CronJob | null>(null);
  const [selectedCronRuns, setSelectedCronRuns] = useState<CronRun[]>([]);
  const [loadingCronRuns, setLoadingCronRuns] = useState(false);
  const [selectedTweet, setSelectedTweet] = useState<any | null>(null);
  const [editingTweetText, setEditingTweetText] = useState<string | null>(null);
  const [isSavingTweetEdit, setIsSavingTweetEdit] = useState(false);
  const [reviewNotes, setReviewNotes] = useState("");
  // Whether a reject/redraft note also becomes a standing lesson for every
  // future draft. Off by default: most notes are about the one draft.
  const [noteIsLesson, setNoteIsLesson] = useState(false);
  const [isDeciding, setIsDeciding] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [editingBody, setEditingBody] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [xBudget, setXBudget] = useState<{ hook: number; body: number; target: number[] | null } | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);
  const [memoryFiles, setMemoryFiles] = useState<Array<{ path: string; name: string; type: "context" | "daily"; date?: string; text?: string }>>([]);
  const [selectedMemoryFile, setSelectedMemoryFile] = useState<any | null>(null);
  const [memorySort, setMemorySort] = useState<{ col: string; dir: "asc" | "desc" }>({ col: "date", dir: "desc" });
  const [editingMemoryText, setEditingMemoryText] = useState<string | null>(null);
  const [isSavingMemory, setIsSavingMemory] = useState(false);

  // Agents state
  const [agents, setAgents] = useState<Agent[]>([]);
  
  const [subagents, setSubagents] = useState<Subagent[]>([]);
  const [isRefreshingAgents, setIsRefreshingAgents] = useState(false);
  const [isAgentsAutoRefreshHealthy, setIsAgentsAutoRefreshHealthy] = useState(true);
  const [lastAgentsAutoRefreshAt, setLastAgentsAutoRefreshAt] = useState<number>(Date.now());
  const [selectedAgent, setSelectedAgent] = useState<Agent | null>(null);
  const [selectedAgentFile, setSelectedAgentFile] = useState<AgentFile | null>(null);
  const [editingAgentText, setEditingAgentText] = useState<string | null>(null);
  const [isSavingAgent, setIsSavingAgent] = useState(false);
  const [wakeQueueJobs, setWakeQueueJobs] = useState<WakeQueueJob[]>([]);
  const [isClearingWakeQueue, setIsClearingWakeQueue] = useState(false);
  const [agentControls, setAgentControls] = useState<Record<string, AgentControlStatus>>({});
  const [handoffTrace, setHandoffTrace] = useState<HandoffTrace | null>(null);
  const [isRefreshingAgentControls, setIsRefreshingAgentControls] = useState(false);
  const [agentActionBusy, setAgentActionBusy] = useState<string | null>(null);

  // Agent wake state
  const [wakeModalAgent, setWakeModalAgent] = useState<Agent | null>(null);
  const [wakeMessage, setWakeMessage] = useState("");
  const [wakeModel, setWakeModel] = useState("");
  const [isWakingAgent, setIsWakingAgent] = useState(false);
  const [wakeModels, setWakeModels] = useState<Array<{ value: string; label: string }>>([
    { value: "", label: "Default (agent default model)" },
  ]);

  // Comms state
  type InboxMessage = { id: string; from: string; type: string; message: string; timestamp: string; read: boolean };
  type AgentInbox = { agentId: string; agentName: string; agentEmoji: string; messages: InboxMessage[]; unreadCount: number };
  type QueueMessage = { id: string; timestamp: string; from: string; to: string; type: string; message: string };
  const [commsInboxes, setCommsInboxes] = useState<AgentInbox[]>([]);
  const [commsQueue, setCommsQueue] = useState<QueueMessage[]>([]);
  const [commsStats, setCommsStats] = useState<{ totalUnread: number; totalMessages: number; queueSize: number }>({ totalUnread: 0, totalMessages: 0, queueSize: 0 });
  const [selectedInbox, setSelectedInbox] = useState<string | null>(null);
  const [isRefreshingComms, setIsRefreshingComms] = useState(false);
  
  // Compose message state
  const [showComposeModal, setShowComposeModal] = useState(false);
  const [composeTarget, setComposeTarget] = useState<"inbox" | "queue">("inbox");
  const [composeAgentId, setComposeAgentId] = useState<string>("");
  const [composeFrom, setComposeFrom] = useState<string>("kevbot");
  const [composeType, setComposeType] = useState<string>("info");
  const [composeMessage, setComposeMessage] = useState<string>("");
  const [composeTo, setComposeTo] = useState<string>("all");
  const [isSendingMessage, setIsSendingMessage] = useState(false);

  // Bitches (People Tracker) state
  type PersonEntry = {
    name: string;
    nickname?: string;
    dateMet: string;
    dateLogged: string;
    context: string;
    note: string;
    details: string[];
  };
  const [bitchesList, setBitchesList] = useState<PersonEntry[]>([]);
  const [selectedBitch, setSelectedBitch] = useState<PersonEntry | null>(null);
  const [isRefreshingBitches, setIsRefreshingBitches] = useState(false);
  const [seenBitchKeys, setSeenBitchKeys] = useState<string[]>([]);
  const [showAddBitchModal, setShowAddBitchModal] = useState(false);
  const [newBitchName, setNewBitchName] = useState("");
  const [newBitchNickname, setNewBitchNickname] = useState("");
  const [newBitchDateMet, setNewBitchDateMet] = useState("");
  const [newBitchContext, setNewBitchContext] = useState("");
  const [newBitchNote, setNewBitchNote] = useState("");
  const [editingBitch, setEditingBitch] = useState<PersonEntry | null>(null);

  // Personal Calendar state
  type CalendarEvent = {
    id: string;
    title: string;
    date: string;
    time: string | null;
    duration: number | null;
    description: string;
    location: string;
    completed: boolean;
  };
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [showAddEventModal, setShowAddEventModal] = useState(false);
  const [newEventTitle, setNewEventTitle] = useState("");
  const [newEventDate, setNewEventDate] = useState("");
  const [newEventTime, setNewEventTime] = useState("");
  const [newEventDuration, setNewEventDuration] = useState("");
  const [newEventLocation, setNewEventLocation] = useState("");
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [isSavingCalendarEvent, setIsSavingCalendarEvent] = useState(false);

  // KPI Dashboard state
  type KPIDailySnapshot = {
    date: string;
    posts: number;
    impressions: number;
    likes: number;
    replies: number;
    retweets: number;
    quotes: number;
    bookmarks: number;
    followers: number;
    engagement_rate: number;
  };
  type KPIPost = {
    id: string;
    text: string;
    created_at: string;
    public_metrics: {
      impression_count: number;
      like_count: number;
      reply_count: number;
      retweet_count: number;
      quote_count: number;
      bookmark_count: number;
    };
    engagements?: number;
    engagementRate?: number;
  };
  const [showKPIModal, setShowKPIModal] = useState(false);
  const [kpiDateRange, setKpiDateRange] = useState(() => {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 29);
    return {
      start: formatLocalYmd(start),
      end: formatLocalYmd(end),
    };
  });
  const [kpiDailyData, setKpiDailyData] = useState<KPIDailySnapshot[]>([]);
  const [kpiPostData, setKpiPostData] = useState<KPIPost[]>([]);
  const [kpiFollowerCount, setKpiFollowerCount] = useState(0);
  const [kpiLastRefresh, setKpiLastRefresh] = useState<Date | null>(null);
  const [kpiLoading, setKpiLoading] = useState(false);
  const [kpiError, setKpiError] = useState<string | null>(null);
  const [kpiDailyPage, setKpiDailyPage] = useState(1);
  const [kpiDailyPageSize, setKpiDailyPageSize] = useState(25);
  const [kpiRefreshing, setKpiRefreshing] = useState(false);
  const [selectedKpiDate, setSelectedKpiDate] = useState<string | null>(null);
  const [selectedKpiPost, setSelectedKpiPost] = useState<KPIPost | null>(null);

  // GA Analytics state
  type GADailySnapshot = {
    date: string;
    sessions: number;
    new_users: number;
    total_users: number;
    pageviews: number;
    organic_sessions: number;
    avg_engagement_time_sec: number;
    engagement_rate: number;
  };
  type GATopPage = {
    rank: number;
    page_path: string;
    page_title: string;
    sessions: number;
    pageviews: number;
    avg_engagement_time_sec: number;
  };
  const [gaDateRange, setGaDateRange] = useState(() => {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - 29);
    return { start: formatLocalYmd(start), end: formatLocalYmd(end) };
  });
  const [gaDailyData, setGaDailyData] = useState<GADailySnapshot[]>([]);
  const [gaTopPages, setGaTopPages] = useState<GATopPage[]>([]);
  const [gaLastRefresh, setGaLastRefresh] = useState<Date | null>(null);
  const [gaLoading, setGaLoading] = useState(false);
  const [gaError, setGaError] = useState<string | null>(null);
  const [gaTab, setGaTab] = useState<"analytics" | "newsletter">("analytics");
  const [gaDailyPage, setGaDailyPage] = useState(1);
  const [gaDailyPageSize, setGaDailyPageSize] = useState(25);
  const [gaRefreshing, setGaRefreshing] = useState(false);

  const selectedKpiPosts = useMemo(() => {
    if (!selectedKpiDate) return [] as KPIPost[];
    return (kpiPostData || [])
      .filter((p) => new Date(p.created_at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) === selectedKpiDate)
      .sort((a, b) => {
        const aImp = a.public_metrics?.impression_count || 0;
        const bImp = b.public_metrics?.impression_count || 0;
        if (bImp !== aImp) return bImp - aImp;
        return (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0);
      });
  }, [selectedKpiDate, kpiPostData]);

  const searchValue = searchQuery.trim().toLowerCase();
  const matchesSearch = useCallback((value?: string) => {
    if (!searchValue) return true;
    return (value || "").toLowerCase().includes(searchValue);
  }, [searchValue]);

  const bitchKey = useCallback((person: PersonEntry) => `${person.name}::${person.dateMet}`, []);

  const newBitchesCount = useMemo(() => {
    return bitchesList.filter((p) => !seenBitchKeys.includes(bitchKey(p))).length;
  }, [bitchesList, seenBitchKeys, bitchKey]);

  const tasksByStatus = useMemo(() => {
    const filtered = searchValue
      ? tasks.filter((task) => matchesSearch(task.title) || matchesSearch(task.description) || matchesSearch(task.id))
      : tasks;

    const doneNewestFirst = filtered
      .filter((task) => task.status === "done")
      .sort((a, b) => {
        const aTime = new Date(a.createdAt).getTime();
        const bTime = new Date(b.createdAt).getTime();
        return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
      });

    return {
      onhold: filtered.filter((task) => task.status === "onhold"),
      todo: filtered.filter((task) => task.status === "todo"),
      inprogress: filtered.filter((task) => task.status === "inprogress"),
      done: doneNewestFirst,
    };
  }, [tasks, searchValue, matchesSearch]);

  const filteredServices = useMemo(() => {
    if (!searchValue) return services;
    return services.filter(
      (service) =>
        matchesSearch(service.name) ||
        matchesSearch(service.description) ||
        matchesSearch(service.status)
    );
  }, [services, searchValue, matchesSearch]);

  const filteredReminders = useMemo(() => {
    const byStatus = reminders.filter((item) => {
      if (reminderFilter === "open") return !item.done;
      if (reminderFilter === "done") return item.done;
      return true;
    });

    if (!searchValue) return byStatus;

    return byStatus.filter(
      (item) => matchesSearch(item.text) || matchesSearch(item.createdAt)
    );
  }, [reminders, reminderFilter, searchValue, matchesSearch]);

  const isIdeaOverdue = useCallback((idea: Idea) => {
    if (!idea.revisitAt) return false;
    const dueDate = idea.revisitAt.length === 10 ? parseLocalDate(idea.revisitAt) : new Date(idea.revisitAt);
    dueDate.setHours(23, 59, 59, 999);
    return dueDate.getTime() < Date.now() && idea.status !== "archived";
  }, []);

  const ideasView = useMemo(() => {
    let filtered = [...ideas];

    if (ideaFilter === "due") {
      filtered = filtered.filter((idea) => isIdeaOverdue(idea));
    } else if (ideaFilter !== "all") {
      filtered = filtered.filter((idea) => idea.status === ideaFilter);
    }

    if (searchValue) {
      filtered = filtered.filter((idea) =>
        matchesSearch(idea.title) ||
        matchesSearch(idea.body) ||
        matchesSearch(idea.whyItMatters || "") ||
        matchesSearch(idea.nextStep || "") ||
        matchesSearch(idea.status) ||
        idea.tags.some((tag) => matchesSearch(tag))
      );
    }

    return filtered.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const aTime = new Date(a.updatedAt).getTime();
      const bTime = new Date(b.updatedAt).getTime();
      return (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0);
    });
  }, [ideas, ideaFilter, searchValue, isIdeaOverdue, matchesSearch]);

  const twitterItemsView = useMemo(() => {
    const baseItems = showPosted
      ? twitterItems
      : twitterItems.filter((item) => item.status !== "posted");

    const filtered = searchValue
      ? baseItems.filter(
          (item) =>
            matchesSearch(item.filename) ||
            matchesSearch(item.text) ||
            matchesSearch(item.status) ||
            matchesSearch(item.date)
        )
      : baseItems;

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      const dir = twitterSort.dir === "asc" ? 1 : -1;
      switch (twitterSort.col) {
        case "file":
          return a.filename.localeCompare(b.filename) * dir;
        case "status":
          return (a.status || "").localeCompare(b.status || "") * dir;
        case "preview":
          return (a.text || "").localeCompare(b.text || "") * dir;
        case "date":
        default:
          return (a.date > b.date ? 1 : -1) * dir;
      }
    });
    return sorted;
  }, [twitterItems, searchValue, twitterSort, showPosted, matchesSearch]);

  const twitterTotalPages = Math.max(1, Math.ceil(twitterItemsView.length / twitterPageSize));
  const twitterPageItems = useMemo(() => {
    const currentPage = Math.min(twitterPage, twitterTotalPages);
    const start = (currentPage - 1) * twitterPageSize;
    return twitterItemsView.slice(start, start + twitterPageSize);
  }, [twitterItemsView, twitterPage, twitterPageSize, twitterTotalPages]);

  const marketingArtifactsView = useMemo(() => {
    const filtered = searchValue
      ? marketingArtifacts.filter(
          (a) =>
            matchesSearch(a.title) ||
            matchesSearch(a.slug) ||
            matchesSearch(a.channel) ||
            matchesSearch(a.kind) ||
            matchesSearch(a.status) ||
            matchesSearch(a.body)
        )
      : marketingArtifacts;

    const sorted = [...filtered];
    sorted.sort((a, b) => {
      const dir = marketingSort.dir === "asc" ? 1 : -1;
      switch (marketingSort.col) {
        case "title":
          return (a.title || a.slug || "").localeCompare(b.title || b.slug || "") * dir;
        case "channel":
          return `${a.channel}/${a.kind}`.localeCompare(`${b.channel}/${b.kind}`) * dir;
        case "status":
          return (a.status || "").localeCompare(b.status || "") * dir;
        case "updated":
        default:
          return ((a.updated_at || 0) - (b.updated_at || 0)) * dir;
      }
    });
    return sorted;
  }, [marketingArtifacts, searchValue, marketingSort, matchesSearch]);

  const marketingPendingCount = useMemo(
    () => marketingArtifacts.filter((a) => a.status === "pending_review").length,
    [marketingArtifacts]
  );

  useEffect(() => {
    setTwitterPage(1);
  }, [searchValue, twitterSort.col, twitterSort.dir, showPosted, twitterPageSize]);

  useEffect(() => {
    setTwitterPage((prev) => Math.min(prev, twitterTotalPages));
  }, [twitterTotalPages]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 859px)");
    const syncMobile = (mobile: boolean) => {
      setIsMobile(mobile);
      setSidebarOpen(!mobile);
    };

    syncMobile(media.matches);
    setHydrated(true);

    const onChange = (event: MediaQueryListEvent) => syncMobile(event.matches);
    media.addEventListener("change", onChange);

    return () => {
      media.removeEventListener("change", onChange);
    };
  }, []);

  const toggleSidebar = () => {
    setSidebarOpen((prev) => !prev);
  };

  const openSidebar = () => {
    setSidebarOpen(true);
  };

  const closeSidebar = () => {
    setSidebarOpen(false);
  };

  const handlePanelChange = (panel: "none" | "goals" | "services" | "calendar" | "personalCalendar" | "twitter" | "marketing" | "reminders" | "ideas" | "contentIdeas" | "memory" | "agents" | "comms" | "bitches" | "kpi" | "ga" | "llamaswap" | "h3studio" | "blink" | "kb" | "llmUsage" | "tokenUsage" | "agentChat") => {
    setActivePanel((prev) => (panel === "none" ? "none" : prev === panel ? "none" : panel));
    if (isMobile) closeSidebar();
  };

  const handleEdgeSwipeStart = (event: TouchEvent<HTMLDivElement>) => {
    if (!isMobile || sidebarOpen) return;
    const touch = event.touches[0];
    if (!touch || touch.clientX > 24) return;
    edgeSwipeStartXRef.current = touch.clientX;
    edgeSwipeStartYRef.current = touch.clientY;
  };

  const handleEdgeSwipeMove = (event: TouchEvent<HTMLDivElement>) => {
    if (edgeSwipeStartXRef.current == null || edgeSwipeStartYRef.current == null) return;
    const touch = event.touches[0];
    if (!touch) return;

    const deltaX = touch.clientX - edgeSwipeStartXRef.current;
    const deltaY = Math.abs(touch.clientY - edgeSwipeStartYRef.current);

    if (deltaX > 56 && deltaY < 42) {
      openSidebar();
      edgeSwipeStartXRef.current = null;
      edgeSwipeStartYRef.current = null;
    }
  };

  const handleEdgeSwipeEnd = () => {
    edgeSwipeStartXRef.current = null;
    edgeSwipeStartYRef.current = null;
  };

  const fetchTasks = async () => {
    try {
      const response = await fetch("/api/tasks", { cache: "no-store" });
      const data = (await response.json()) as TaskFile;
      if (!isDraggingRef.current) {
        setTasks(Array.isArray(data.tasks) ? data.tasks : []);
      }
    } catch (error) {
      console.error("Failed to fetch tasks", error);
    } finally {
      setIsLoading(false);
    }
  };

  // During an active drag, throttle the 2s task poll. Every poll that lands
  // replaces the tasks array -> full board re-render -> Droppable
  // re-registration, which visibly stutters auto-scroll while dragging a card
  // toward a screen edge on mobile. A drag lasts seconds; deferring the next
  // poll until the drag ends is invisible otherwise.
  const dragPollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchGoals = async () => {
    try {
      const response = await fetch("/api/goals", { cache: "no-store" });
      const data = (await response.json()) as Goals;
      setGoals(data);
    } catch (error) {
      console.error("Failed to fetch goals", error);
    }
  };

  const fetchServices = async () => {
    try {
      const response = await fetch("/api/services", { cache: "no-store" });
      const data = await response.json();
      setServices(data.services || []);
    } catch (error) {
      console.error("Failed to fetch services", error);
    }
  };

  // silent=true (the default) refreshes in the background without flipping the
  // loading flag — the 15s poll and post-mutation refetches never blank the
  // list. Pass silent=false only for the initial load and the Refresh button.
  const fetchReminders = async (silent = true) => {
    try {
      if (!silent) setIsLoadingReminders(true);
      setReminderError(null);
      const response = await fetch("/api/reminders", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to fetch reminders");
      const data = await response.json();
      setReminders(Array.isArray(data.reminders) ? data.reminders : []);
    } catch (error) {
      console.error("Failed to fetch reminders", error);
      setReminderError("Could not load reminders.");
    } finally {
      if (!silent) setIsLoadingReminders(false);
    }
  };

  const addReminder = async () => {
    const text = newReminderText.trim();
    if (!text) return;

    try {
      setReminderError(null);
      const response = await fetch("/api/reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!response.ok) throw new Error("Failed to add reminder");
      setNewReminderText("");
      await fetchReminders();
    } catch (error) {
      console.error("Failed to add reminder", error);
      setReminderError("Could not add reminder.");
    }
  };

  const updateReminder = async (id: string, updates: { done?: boolean; text?: string }) => {
    try {
      setReminderError(null);
      const response = await fetch("/api/reminders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...updates }),
      });
      if (!response.ok) throw new Error("Failed to update reminder");
      await fetchReminders();
    } catch (error) {
      console.error("Failed to update reminder", error);
      setReminderError("Could not update reminder.");
    }
  };

  const deleteReminder = async (id: string) => {
    try {
      setReminderError(null);
      const response = await fetch("/api/reminders", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) throw new Error("Failed to delete reminder");
      await fetchReminders();
    } catch (error) {
      console.error("Failed to delete reminder", error);
      setReminderError("Could not delete reminder.");
    }
  };

  const [pendingIdeaFiles, setPendingIdeaFiles] = useState<File[]>([]);

  const resetIdeaForm = useCallback(() => {
    setIdeaForm({
      title: "",
      body: "",
      whyItMatters: "",
      nextStep: "",
      status: "inbox",
      tagsText: "",
      revisitAt: "",
      pinned: false,
    });
    setIdeaModalError(null);
    setEditingIdea(null);
    setPendingIdeaFiles([]);
  }, []);

  const openNewIdeaModal = useCallback(() => {
    resetIdeaForm();
    setShowIdeaModal(true);
  }, [resetIdeaForm]);

  const openIdeaEditor = useCallback((idea: Idea) => {
    setEditingIdea(idea);
    setIdeaModalError(null);
    setIdeaForm({
      title: idea.title,
      body: idea.body || "",
      whyItMatters: idea.whyItMatters || "",
      nextStep: idea.nextStep || "",
      status: idea.status,
      tagsText: idea.tags.join(", "),
      revisitAt: idea.revisitAt || "",
      pinned: idea.pinned,
    });
    setShowIdeaModal(true);
  }, []);

  const closeIdeaModal = useCallback(() => {
    setShowIdeaModal(false);
    resetIdeaForm();
  }, [resetIdeaForm]);

  const fetchIdeas = useCallback(async () => {
    try {
      setIsLoadingIdeas(true);
      setIdeaError(null);
      const response = await fetch("/api/ideas", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to fetch ideas");
      const data = await response.json();
      setIdeas(Array.isArray(data.ideas) ? data.ideas : []);
    } catch (error) {
      console.error("Failed to fetch ideas", error);
      setIdeaError("Could not load ideas.");
    } finally {
      setIsLoadingIdeas(false);
    }
  }, []);

  const fetchContentIdeas = useCallback(async () => {
    try {
      setIsLoadingContentIdeas(true);
      const response = await fetch("/api/content-ideas", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to fetch content ideas");
      const data = await response.json();
      setContentIdeas(Array.isArray(data.ideas) ? data.ideas : []);
    } catch (error) {
      console.error("Failed to fetch content ideas", error);
    } finally {
      setIsLoadingContentIdeas(false);
    }
  }, []);

  const fetchEngineTopics = useCallback(async () => {
    setIsLoadingEngineTopics(true);
    try {
      const response = await fetch("/api/topics", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to fetch engine topics");
      const data = await response.json();
      setEngineTopics(Array.isArray(data.topics) ? data.topics : []);
    } catch (error) {
      console.error("Failed to fetch engine topics", error);
    } finally {
      setIsLoadingEngineTopics(false);
    }
  }, []);

  const openEditTopic = (topic: EngineTopic) => {
    setEditingTopic(topic);
    setTopicForm({
      title: topic.title,
      keyword: topic.keyword || "",
      status: topic.status,
      notes: topic.notes || "",
    });
  };

  const saveTopicEdit = async () => {
    if (!editingTopic || !topicForm.title.trim()) return;
    setIsSavingTopic(true);
    try {
      const response = await fetch("/api/topics", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingTopic.id,
          title: topicForm.title.trim(),
          keyword: topicForm.keyword,
          status: topicForm.status,
          notes: topicForm.notes,
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || "Failed to update topic");
      }
      setEditingTopic(null);
      await fetchEngineTopics();
    } catch (error) {
      console.error("Failed to update topic", error);
      alert(error instanceof Error ? error.message : "Failed to update topic");
    } finally {
      setIsSavingTopic(false);
    }
  };

  const deleteTopic = async (topic: EngineTopic) => {
    if (
      !window.confirm(
        `Delete topic "${topic.title}" from the calendar?\n\n` +
          (topic.status === "planned"
            ? "It will no longer be drafted."
            : "Its drafts/articles are NOT deleted — only the calendar entry is removed.") +
          "\nThis cannot be undone."
      )
    )
      return;
    try {
      const response = await fetch(`/api/topics?id=${topic.id}`, { method: "DELETE" });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || "Failed to delete topic");
      }
      setEngineTopics((prev) => prev.filter((t) => t.id !== topic.id));
    } catch (error) {
      console.error("Failed to delete topic", error);
      alert(error instanceof Error ? error.message : "Failed to delete topic");
    }
  };

  const addContentIdea = async () => {
    const title = newContentIdeaTitle.trim();
    if (!title) return;
    try {
      const response = await fetch("/api/content-ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          body: newContentIdeaBody,
          tags: newContentIdeaTags.split(",").map(t => t.trim()).filter(Boolean),
        }),
      });
      if (!response.ok) throw new Error("Failed to add");
      const data = await response.json();
      setContentIdeas([data.idea, ...contentIdeas]);
      setNewContentIdeaTitle("");
      setNewContentIdeaBody("");
      setNewContentIdeaTags("");
      setShowContentIdeaModal(false);
    } catch (error) {
      console.error("Failed to add content idea", error);
    }
  };

  const markContentIdeaConsumed = async (idea: ContentIdea) => {
    try {
      await fetch("/api/content-ideas", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: idea.id, consumed: true, status: "published" }),
      });
      setContentIdeas(contentIdeas.map(i =>
        i.id === idea.id ? { ...i, consumed: true, status: "published" } : i
      ));
    } catch (error) {
      console.error("Failed to mark content idea consumed", error);
    }
  };

  const deleteContentIdea = async (id: string) => {
    try {
      await fetch("/api/content-ideas", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      setContentIdeas(contentIdeas.filter(i => i.id !== id));
    } catch (error) {
      console.error("Failed to delete content idea", error);
    }
  };

  const quickCaptureContentIdea = async () => {
    const title = newContentIdeaTitle.trim();
    if (!title) return;
    await addContentIdea();
  };

  const closeContentIdeaModal = () => {
    setShowContentIdeaModal(false);
    setNewContentIdeaTitle("");
    setNewContentIdeaBody("");
    setNewContentIdeaTags("");
  };

  const fetchStories = useCallback(async () => {
    try {
      setIsLoadingStories(true);
      const response = await fetch("/api/stories", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to fetch stories");
      const data = await response.json();
      setStories(Array.isArray(data.stories) ? data.stories : []);
    } catch (error) {
      console.error("Failed to fetch stories", error);
    } finally {
      setIsLoadingStories(false);
    }
  }, []);

  const openStoryModal = (story?: Story) => {
    setEditingStoryId(story ? story.id : null);
    setStoryForm(
      story
        ? { title: story.title, when: story.when, story: story.story, lesson: story.lesson, canNameOrg: story.canNameOrg }
        : emptyStoryForm
    );
    setStoryError("");
    setStoryModalOpen(true);
  };

  const closeStoryModal = () => {
    setStoryModalOpen(false);
    setEditingStoryId(null);
    setStoryForm(emptyStoryForm);
    setStoryError("");
  };

  const saveStory = async () => {
    if (!storyForm.title.trim() || !storyForm.story.trim()) return;
    setIsSavingStory(true);
    setStoryError("");
    try {
      const response = await fetch("/api/stories", {
        method: editingStoryId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingStoryId ? { id: editingStoryId, ...storyForm } : storyForm),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Couldn't save the story");
      closeStoryModal();
      await fetchStories();
    } catch (error) {
      setStoryError(error instanceof Error ? error.message : "Couldn't save the story");
    } finally {
      setIsSavingStory(false);
    }
  };

  const deleteStory = async (story: Story) => {
    if (!window.confirm(`Delete the story "${story.title}"?\n\nMark and Rich won't be able to use it any more. This cannot be undone.`)) return;
    try {
      const response = await fetch("/api/stories", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: story.id }),
      });
      if (!response.ok) throw new Error("Failed to delete story");
      setStories((prev) => prev.filter((s) => s.id !== story.id));
    } catch (error) {
      console.error("Failed to delete story", error);
      alert(error instanceof Error ? error.message : "Failed to delete story");
    }
  };

  const openNewContentIdeaModal = () => {
    setShowContentIdeaModal(true);
  };

  const quickCaptureIdea = async () => {
    const title = quickIdeaTitle.trim();
    if (!title) return;

    try {
      setIdeaError(null);
      const response = await fetch("/api/ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          body: "",
          status: "inbox",
        }),
      });
      if (!response.ok) throw new Error("Failed to create idea");
      setQuickIdeaTitle("");
      await fetchIdeas();
    } catch (error) {
      console.error("Failed to quick-capture idea", error);
      setIdeaError("Could not save your idea.");
    }
  };

  const saveIdea = async () => {
    const title = ideaForm.title.trim();
    if (!title) {
      setIdeaModalError("Title is required.");
      return;
    }

    if (ideaForm.status === "ready" && !ideaForm.nextStep.trim()) {
      setIdeaModalError("Ready ideas need a next tiny step.");
      return;
    }

    const payload = {
      title,
      body: ideaForm.body,
      whyItMatters: ideaForm.whyItMatters.trim(),
      nextStep: ideaForm.nextStep.trim(),
      status: ideaForm.status,
      tags: parseTagInput(ideaForm.tagsText),
      revisitAt: ideaForm.revisitAt || null,
      pinned: ideaForm.pinned,
    };

    try {
      setIdeaModalError(null);
      setIdeaError(null);

      const response = await fetch("/api/ideas", {
        method: editingIdea ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingIdea ? { id: editingIdea.id, ...payload } : payload),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data?.error || "Failed to save idea");
      }

      const data = await response.json().catch(() => ({}));
      const savedIdea: Idea | null = data?.idea || (editingIdea ? { ...editingIdea, ...payload, updatedAt: new Date().toISOString() } : null);

      // Upload staged files now that the idea has an ID
      if (pendingIdeaFiles.length > 0 && savedIdea?.id) {
        const fd = new FormData();
        pendingIdeaFiles.forEach((f) => fd.append("file", f));
        try {
          const upRes = await fetch(`/api/ideas/${savedIdea.id}/attachments`, { method: "POST", body: fd });
          if (!upRes.ok) {
            const upData = await upRes.json().catch(() => ({}));
            throw new Error(upData?.error || "Attachment upload failed");
          }
          setPendingIdeaFiles([]);
        } catch (uploadError: any) {
          console.error("Failed to upload attachments for idea", uploadError);
          setEditingIdea(savedIdea); // stay open in edit mode so a retry PATCHes instead of duplicating
          setIdeaModalError(`Idea saved, but attachment upload failed: ${uploadError?.message || "unknown error"}. Re-pick the files and save again.`);
          await fetchIdeas();
          return;
        }
      }

      await fetchIdeas();
      closeIdeaModal();
    } catch (error: any) {
      console.error("Failed to save idea", error);
      setIdeaModalError(error?.message || "Could not save idea.");
    }
  };

  const deleteIdea = async (id: string) => {
    try {
      setIdeaError(null);
      const response = await fetch("/api/ideas", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) throw new Error("Failed to delete idea");
      await fetchIdeas();
      if (editingIdea?.id === id) {
        closeIdeaModal();
      }
    } catch (error) {
      console.error("Failed to delete idea", error);
      setIdeaError("Could not delete idea.");
    }
  };

  const setIdeaRevisitPreset = (preset: "tomorrow" | "weekend" | "next-week" | "someday") => {
    const value =
      preset === "tomorrow"
        ? addDaysLocal(1)
        : preset === "weekend"
          ? nextSaturdayLocal()
          : preset === "next-week"
            ? addDaysLocal(7)
            : addDaysLocal(30);

    setIdeaForm((prev) => ({ ...prev, revisitAt: value }));
  };

  const convertIdeaToTask = async (idea: Idea) => {
    const title = idea.nextStep?.trim() || idea.title;
    const descriptionParts = [
      idea.body?.trim(),
      idea.whyItMatters ? `Why this matters:\n${idea.whyItMatters}` : "",
      idea.nextStep ? `Next tiny step:\n${idea.nextStep}` : "",
      idea.tags.length ? `Tags: ${idea.tags.join(", ")}` : "",
    ].filter(Boolean);

    const newTask: Task = {
      id: generateId(),
      title,
      description: descriptionParts.join("\n\n"),
      status: "todo",
      createdAt: new Date().toISOString(),
    };

    const nextTasks = [newTask, ...tasks];
    setTasks(nextTasks);
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newTask),
    });
    if (!res.ok) {
      console.error("Failed to create task via POST /api/tasks");
      setTasks(tasks);
    }
  };

  const fetchSchedule = async () => {
    try {
      const response = await fetch("/api/schedule", { cache: "no-store" });
      const data = await response.json();
      const filtered = Object.fromEntries(
        Object.entries(data || {}).map(([day, jobs]) => [
          day,
          Array.isArray(jobs) ? jobs.filter((job) => !isHeartbeatCronJob(job as any)) : [],
        ])
      );
      setScheduleData(filtered);
    } catch (error) {
      console.error("Failed to fetch schedule", error);
    }
  };

  const fetchScheduleCalendar = async (monthDate?: Date) => {
    try {
      const base = monthDate || scheduleMonth;
      const start = new Date(base.getFullYear(), base.getMonth(), 1);
      const end = new Date(base.getFullYear(), base.getMonth() + 1, 0);
      const response = await fetch(`/api/schedule/calendar?start=${formatLocalYmd(start)}&end=${formatLocalYmd(end)}`, { cache: "no-store" });
      const data = await response.json();
      const filteredDays = Object.fromEntries(
        Object.entries(data?.days || {}).map(([day, value]: [string, any]) => [
          day,
          {
            scheduled: Array.isArray(value?.scheduled) ? value.scheduled.filter((job: any) => !isHeartbeatCronJob(job)) : [],
            runs: Array.isArray(value?.runs) ? value.runs.filter((job: any) => !isHeartbeatCronJob(job)) : [],
          },
        ])
      );
      setScheduleCalendarData(filteredDays);
    } catch (error) {
      console.error("Failed to fetch calendar schedule", error);
      setScheduleCalendarData({});
    }
  };

  const fetchCronJobs = async () => {
    try {
      const response = await fetch("/api/cron", { cache: "no-store" });
      const data = await response.json();
      setCronJobs(Array.isArray(data.jobs) ? data.jobs.filter((job: CronJob) => !isHeartbeatCronJob(job)) : []);
    } catch (error) {
      console.error("Failed to fetch cron jobs", error);
    }
  };

  const fetchCronRuns = async (jobId: string) => {
    try {
      setLoadingCronRuns(true);
      const response = await fetch(`/api/cron/runs?jobId=${encodeURIComponent(jobId)}&limit=30`, { cache: "no-store" });
      const data = await response.json();
      setSelectedCronRuns(Array.isArray(data.runs) ? data.runs : []);
    } catch (error) {
      console.error("Failed to fetch cron runs", error);
      setSelectedCronRuns([]);
    } finally {
      setLoadingCronRuns(false);
    }
  };

  const fetchHermesCrons = async () => {
    setHermesLoading(true);
    try {
      const res = await fetch("/api/cron/hermes", { cache: "no-store" });
      const data = await res.json();
      setHermesInstances(Array.isArray(data.instances) ? data.instances : []);
    } catch (error) {
      console.error("Failed to fetch Hermes cron jobs", error);
    } finally {
      setHermesLoading(false);
    }
  };

  const hermesAction = async (instance: string, op: string, jobId?: string) => {
    if (op === "remove" && !confirm(`Remove this job from Hermes ${hermesSourceLabel(instance)}?`)) return;
    setHermesBusy(true);
    setHermesError(null);
    try {
      const res = await fetch("/api/cron/hermes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instance, op, id: jobId }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Action failed");
      await fetchHermesCrons();
    } catch (err: any) {
      setHermesError(err?.message || "Action failed");
    } finally {
      setHermesBusy(false);
    }
  };

  const saveHermesJob = async () => {
    if (!hermesJobForm) return;
    setHermesBusy(true);
    setHermesError(null);
    try {
      const res = await fetch("/api/cron/hermes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instance: cronSource,
          op: hermesEditingId ? "edit" : "create",
          id: hermesEditingId || undefined,
          name: hermesJobForm.name,
          schedule: hermesJobForm.schedule,
          prompt: hermesJobForm.prompt,
          deliver: hermesJobForm.deliver,
          repeat: hermesJobForm.repeat,
          script: hermesJobForm.script,
          noAgent: hermesJobForm.noAgent,
          model: hermesJobForm.model,
          provider: hermesJobForm.provider,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Save failed");
      setHermesJobForm(null);
      setHermesEditingId(null);
      await fetchHermesCrons();
    } catch (err: any) {
      setHermesError(err?.message || "Save failed");
    } finally {
      setHermesBusy(false);
    }
  };

  const fetchHermesRuns = async (source: string, jobId: string) => {
    setLoadingHermesRuns(true);
    try {
      const res = await fetch("/api/cron/hermes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instance: source, op: "history", id: jobId }),
      });
      const data = await res.json();
      setHermesRuns(Array.isArray(data.runs) ? data.runs : []);
    } catch (error) {
      console.error("Failed to fetch Hermes run history", error);
      setHermesRuns([]);
    } finally {
      setLoadingHermesRuns(false);
    }
  };

  const openHermesJobDetail = (source: HermesSource, id: string) => {
    setHermesRuns([]);
    setSelectedHermesJob({ source, id });
    // hermesInstances may not be loaded yet (only fetched when the Cron
    // Manager opens) — refresh so the modal has fresh job data.
    fetchHermesCrons();
    fetchHermesRuns(source, id);
  };

  const formatHermesSchedule = (job: HermesCronJob): string => {
    if (job.schedule?.display) return job.schedule.display;
    if (job.schedule_display) return job.schedule_display;
    if (job.schedule?.everyMs) return `every ${Math.round(job.schedule.everyMs / 60000)}m`;
    return "—";
  };

  const fetchTwitterItems = async () => {
    try {
      const response = await fetch("/api/twitter", { cache: "no-store" });
      const data = await response.json();
      setTwitterItems(Array.isArray(data.items) ? data.items : []);
    } catch (error) {
      console.error("Failed to fetch twitter items", error);
    }
  };

  const fetchKPIData = async (startDate?: string, endDate?: string) => {
    let start = startDate || kpiDateRange.start;
    let end = endDate || kpiDateRange.end;

    if (start && end && start > end) {
      [start, end] = [end, start];
      setKpiDateRange({ start, end });
    }

    setKpiLoading(true);
    setKpiError(null);
    setKpiDailyPage(1);
    try {
      const res = await fetch(`/api/kpi?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&type=cache`, { cache: "no-store" });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to load KPI data");
      if (json.data) {
        const enrichedPosts = (json.data.postData || [])
          .filter((p: any) => {
            const createdAt = typeof p?.created_at === "string" ? p.created_at : "";
            if (!createdAt) return false;
            const ymd = new Date(createdAt).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
            return ymd >= start && ymd <= end;
          })
          .map((p: any) => {
          const m = p.public_metrics || {};
          const engagements = (m.like_count || 0) + (m.reply_count || 0) + (m.retweet_count || 0) + (m.quote_count || 0) + (m.bookmark_count || 0);
          const impressions = m.impression_count || 0;
          return { ...p, engagements, engagementRate: impressions > 0 ? (engagements / impressions) * 100 : 0 };
        });

        let daily = (json.data.dailyData || []).filter(
          (d: any) => d && typeof d.date === "string" && d.date >= start && d.date <= end
        );
        // Safety fallback: if cache has posts but empty daily rows, derive daily rows from post metrics.
        if ((!Array.isArray(daily) || daily.length === 0) && enrichedPosts.length > 0) {
          const byDate = new Map<string, any>();
          for (const p of enrichedPosts) {
            const m = p.public_metrics || {};
            const date = new Date(p.created_at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
            if (!byDate.has(date)) {
              byDate.set(date, {
                date,
                posts: 0,
                impressions: 0,
                likes: 0,
                replies: 0,
                retweets: 0,
                quotes: 0,
                bookmarks: 0,
                followers: json.data.followerCount || 0,
                engagement_rate: 0,
              });
            }
            const row = byDate.get(date);
            row.posts += 1;
            row.impressions += m.impression_count || 0;
            row.likes += m.like_count || 0;
            row.replies += m.reply_count || 0;
            row.retweets += m.retweet_count || 0;
            row.quotes += m.quote_count || 0;
            row.bookmarks += m.bookmark_count || 0;
          }
          daily = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date)).map((d) => {
            const engagements = d.likes + d.replies + d.retweets + d.quotes + d.bookmarks;
            return { ...d, engagement_rate: d.impressions > 0 ? (engagements / d.impressions) * 100 : 0 };
          });
        }

        setKpiDailyData(daily);
        setKpiPostData(enrichedPosts);
        setKpiFollowerCount(json.data.followerCount || 0);
        setKpiLastRefresh(json.data.updatedAt ? new Date(json.data.updatedAt) : null);
      } else {
        // Fallback to snapshots
        const snapRes = await fetch(`/api/kpi?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&type=snapshots`, { cache: "no-store" });
        const snapJson = await snapRes.json();
        if (snapJson.success) {
          setKpiDailyData(snapJson.data || []);
          setKpiPostData([]);
          setKpiFollowerCount(0);
          setKpiLastRefresh(null);
        }
      }
    } catch (err: any) {
      console.error("Failed to fetch KPI data", err);
      setKpiError(err.message || "Failed to load KPI data");
    } finally {
      setKpiLoading(false);
    }
  };

  const fetchGAData = async (startDate?: string, endDate?: string) => {
    let start = startDate || gaDateRange.start;
    let end = endDate || gaDateRange.end;
    if (start && end && start > end) {
      [start, end] = [end, start];
      setGaDateRange({ start, end });
    }
    setGaLoading(true);
    setGaError(null);
    setGaDailyPage(1);
    try {
      const [snapRes, pagesRes] = await Promise.all([
        fetch(`/api/ga?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&type=snapshots`, { cache: 'no-store' }),
        fetch(`/api/ga?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&type=pages`, { cache: 'no-store' }),
      ]);
      const [snapJson, pagesJson] = await Promise.all([snapRes.json(), pagesRes.json()]);
      if (!snapJson.success) throw new Error(snapJson.error || 'Failed to load analytics data');
      setGaDailyData(snapJson.data || []);
      setGaTopPages(pagesJson.success ? (pagesJson.data || []) : []);
      if (snapJson.updatedAt) setGaLastRefresh(new Date(snapJson.updatedAt));
    } catch (err: any) {
      console.error('Failed to fetch GA data', err);
      setGaError(err.message || 'Failed to load analytics data');
    } finally {
      setGaLoading(false);
    }
  };

  const fetchMarketingArtifacts = async () => {
    try {
      const response = await fetch("/api/marketing", { cache: "no-store" });
      const data = await response.json();
      setMarketingArtifacts(Array.isArray(data.artifacts) ? data.artifacts : []);
      setXBudget(data.xBudget || null);
    } catch (error) {
      console.error("Failed to fetch marketing artifacts", error);
    }
  };

  const fetchMemoryFiles = async () => {
    try {
      const response = await fetch("/api/memory", { cache: "no-store" });
      const data = await response.json();
      setMemoryFiles(Array.isArray(data.files) ? data.files : []);
    } catch (error) {
      console.error("Failed to fetch memory files", error);
    }
  };

  const saveMemoryFile = async () => {
    if (!selectedMemoryFile || editingMemoryText === null) return;
    try {
      setIsSavingMemory(true);
      const response = await fetch("/api/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: selectedMemoryFile.path, text: editingMemoryText }),
      });
      if (!response.ok) throw new Error("Failed to save file");

      setSelectedMemoryFile({ ...selectedMemoryFile, text: editingMemoryText });
      setMemoryFiles((prev) => prev.map((f) => (f.path === selectedMemoryFile.path ? { ...f, text: editingMemoryText } : f)));
      setEditingMemoryText(null);
    } catch (error: any) {
      alert("Save failed: " + error.message);
    } finally {
      setIsSavingMemory(false);
    }
  };

  const fetchAgents = async (showLoading = false, isAutoRefresh = false) => {
    try {
      if (showLoading) setIsRefreshingAgents(true);
      const response = await fetch("/api/agents", { cache: "no-store" });
      const data = await response.json();
      setAgents(Array.isArray(data.agents) ? data.agents : []);
      if (isAutoRefresh) {
        setIsAgentsAutoRefreshHealthy(true);
        setLastAgentsAutoRefreshAt(Date.now());
      }
    } catch (error) {
      console.error("Failed to fetch agents", error);
      if (isAutoRefresh) setIsAgentsAutoRefreshHealthy(false);
    } finally {
      if (showLoading) setIsRefreshingAgents(false);
    }
  };

  

  const fetchSubagents = async () => {
    try {
      const response = await fetch("/api/subagents", { cache: "no-store" });
      const data = await response.json();
      setSubagents(Array.isArray(data.subagents) ? data.subagents : []);
    } catch (error) {
      console.error("Failed to fetch subagents", error);
    }
  };

  const fetchWakeQueue = async () => {
    try {
      const response = await fetch("/api/agents/wake-queue", { cache: "no-store" });
      const data = await response.json();
      setWakeQueueJobs(Array.isArray(data.wakeJobs) ? data.wakeJobs : []);
    } catch (error) {
      console.error("Failed to fetch wake queue", error);
    }
  };

  const clearStuckWakeJobs = async () => {
    setIsClearingWakeQueue(true);
    try {
      await fetch("/api/agents/wake-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clearStuck" }),
      });
      await fetchWakeQueue();
    } catch (error) {
      console.error("Failed to clear stuck wake jobs", error);
    } finally {
      setIsClearingWakeQueue(false);
    }
  };

  const clearWakeJobById = async (id: string) => {
    try {
      await fetch("/api/agents/wake-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clearById", id }),
      });
      await fetchWakeQueue();
    } catch (error) {
      console.error("Failed to clear wake job", error);
    }
  };

  const fetchWakeModels = async () => {
    try {
      const response = await fetch("/api/models", { cache: "no-store" });
      const data = await response.json();
      const dynamicModels = Array.isArray(data?.models) ? data.models : [];
      setWakeModels([
        { value: "", label: "Default (agent default model)" },
        ...dynamicModels,
      ]);
    } catch (error) {
      console.error("Failed to fetch wake models", error);
      setWakeModels([{ value: "", label: "Default (agent default model)" }]);
    }
  };

  const fetchAgentControls = async () => {
    try {
      setIsRefreshingAgentControls(true);
      const [statusRes, traceRes] = await Promise.all([
        fetch("/api/agents/control", { cache: "no-store" }),
        fetch("/api/agents/control?action=handoff-trace&hours=6", { cache: "no-store" }),
      ]);
      const statusData = await statusRes.json();
      const traceData = await traceRes.json();
      setAgentControls(statusData?.agents || {});
      setHandoffTrace(traceData || null);
    } catch (error) {
      console.error("Failed to fetch agent controls", error);
    } finally {
      setIsRefreshingAgentControls(false);
    }
  };

  const runAgentControlAction = async (
    action: "kill" | "revive" | "kill-all" | "revive-all",
    agent?: string,
    reason?: string
  ) => {
    const key = `${action}:${agent || "all"}`;
    try {
      setAgentActionBusy(key);
      const response = await fetch("/api/agents/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, agent, reason }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data?.error || `Failed: ${action}`);
      }
      await Promise.all([fetchAgentControls(), fetchAgents(true), fetchSubagents(), fetchWakeQueue()]);
    } catch (error: any) {
      alert(`Agent action failed: ${error?.message || "Unknown error"}`);
    } finally {
      setAgentActionBusy(null);
    }
  };

  const fetchComms = async () => {
    try {
      setIsRefreshingComms(true);
      const response = await fetch("/api/comms", { cache: "no-store" });
      const data = await response.json();
      if (data.inboxes) setCommsInboxes(data.inboxes);
      if (data.queue) setCommsQueue(data.queue);
      if (data.stats) setCommsStats(data.stats);
    } catch (error) {
      console.error("Failed to fetch comms", error);
    } finally {
      setIsRefreshingComms(false);
    }
  };

  const fetchBitches = async () => {
    try {
      setIsRefreshingBitches(true);
      const response = await fetch("/api/bitches", { cache: "no-store" });
      const data = await response.json();
      setBitchesList(Array.isArray(data.people) ? data.people : []);
    } catch (error) {
      console.error("Failed to fetch bitches", error);
    } finally {
      setIsRefreshingBitches(false);
    }
  };

  const addBitch = async () => {
    if (!newBitchName.trim()) return;
    try {
      const response = await fetch("/api/bitches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add",
          name: newBitchName.trim(),
          nickname: newBitchNickname.trim() || undefined,
          dateMet: newBitchDateMet || new Date().toISOString().split("T")[0],
          context: newBitchContext.trim(),
          note: newBitchNote.trim(),
        }),
      });
      if (!response.ok) throw new Error("Failed to add");
      await fetchBitches();
      setShowAddBitchModal(false);
      setNewBitchName("");
      setNewBitchNickname("");
      setNewBitchDateMet("");
      setNewBitchContext("");
      setNewBitchNote("");
    } catch (error: any) {
      alert("Failed to add: " + error.message);
    }
  };

  const updateBitch = async () => {
    if (!editingBitch) return;
    try {
      const response = await fetch("/api/bitches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          originalName: selectedBitch?.name,
          name: editingBitch.name,
          nickname: editingBitch.nickname,
          dateMet: editingBitch.dateMet,
          context: editingBitch.context,
          note: editingBitch.note,
          details: editingBitch.details,
        }),
      });
      if (!response.ok) throw new Error("Failed to update");
      await fetchBitches();
      setEditingBitch(null);
      setSelectedBitch(editingBitch);
    } catch (error: any) {
      alert("Failed to update: " + error.message);
    }
  };

  const deleteBitch = async (name: string) => {
    if (!confirm(`Remove ${name} from the list?`)) return;
    try {
      await fetch("/api/bitches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", name }),
      });
      await fetchBitches();
      setSelectedBitch(null);
    } catch (error) {
      console.error("Failed to delete", error);
    }
  };

  const fetchCalendarEvents = async () => {
    try {
      const response = await fetch("/api/calendar", { cache: "no-store" });
      const data = await response.json();
      setCalendarEvents(Array.isArray(data.events) ? data.events : []);
    } catch (error) {
      console.error("Failed to fetch calendar events", error);
    }
  };

  const addCalendarEvent = async () => {
    if (!newEventTitle.trim() || !newEventDate || isSavingCalendarEvent) return;

    const eventPayload = {
      title: newEventTitle.trim(),
      date: newEventDate,
      time: newEventTime || null,
      duration: newEventDuration ? parseInt(newEventDuration, 10) : null,
      location: newEventLocation.trim() || "",
    };

    try {
      setIsSavingCalendarEvent(true);
      const response = await fetch("/api/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add",
          event: eventPayload,
        }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Failed to add event");

      if (data?.event) {
        setCalendarEvents((prev) => [...prev, data.event]);
      }

      setShowAddEventModal(false);
      setEditingEvent(null);
      setNewEventTitle("");
      setNewEventDate("");
      setNewEventTime("");
      setNewEventDuration("");
      setNewEventLocation("");

      void fetchCalendarEvents();
    } catch (error: any) {
      alert("Failed to add event: " + error.message);
    } finally {
      setIsSavingCalendarEvent(false);
    }
  };

  const deleteCalendarEvent = async (eventId: string) => {
    if (!confirm("Delete this event?")) return;
    try {
      await fetch("/api/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", eventId }),
      });
      await fetchCalendarEvents();
    } catch (error) {
      console.error("Failed to delete event", error);
    }
  };

  const updateCalendarEvent = async () => {
    if (!editingEvent || !newEventTitle.trim() || !newEventDate || isSavingCalendarEvent) return;

    const updatedEvent = {
      title: newEventTitle.trim(),
      date: newEventDate,
      time: newEventTime || null,
      duration: newEventDuration ? parseInt(newEventDuration, 10) : null,
      location: newEventLocation.trim() || "",
    };

    try {
      setIsSavingCalendarEvent(true);
      const response = await fetch("/api/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          eventId: editingEvent.id,
          event: updatedEvent,
        }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Failed to update event");

      setCalendarEvents((prev) => prev.map((event) => (
        event.id === editingEvent.id ? { ...event, ...updatedEvent } : event
      )));

      setEditingEvent(null);
      setShowAddEventModal(false);
      setNewEventTitle("");
      setNewEventDate("");
      setNewEventTime("");
      setNewEventDuration("");
      setNewEventLocation("");

      void fetchCalendarEvents();
    } catch (error: any) {
      alert("Failed to update event: " + error.message);
    } finally {
      setIsSavingCalendarEvent(false);
    }
  };

  const openEditEvent = (event: CalendarEvent) => {
    setEditingEvent(event);
    setNewEventTitle(event.title);
    setNewEventDate(event.date);
    setNewEventTime(event.time || "");
    setNewEventDuration(event.duration?.toString() || "");
    setNewEventLocation(event.location || "");
    setShowAddEventModal(true);
  };

  const clearInbox = async (agentId: string) => {
    try {
      await fetch("/api/comms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clear", agentId }),
      });
      await fetchComms();
    } catch (error) {
      console.error("Failed to clear inbox", error);
    }
  };

  const markInboxRead = async (agentId: string) => {
    try {
      await fetch("/api/comms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "markRead", agentId }),
      });
      await fetchComms();
    } catch (error) {
      console.error("Failed to mark inbox read", error);
    }
  };

  const sendCommsMessage = async () => {
    if (!composeMessage.trim()) return;
    
    try {
      setIsSendingMessage(true);
      
      const payload: Record<string, string> = {
        message: composeMessage.trim(),
        from: composeFrom || "dashboard",
        type: composeType || "info",
      };
      
      if (composeTarget === "inbox") {
        payload.action = "sendInbox";
        payload.agentId = composeAgentId;
        if (!composeAgentId) {
          alert("Please select an agent");
          return;
        }
      } else {
        payload.action = "sendQueue";
        payload.to = composeTo || "all";
      }
      
      const response = await fetch("/api/comms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to send");
      
      // Reset form
      setComposeMessage("");
      setShowComposeModal(false);
      await fetchComms();
    } catch (error: any) {
      alert("Send failed: " + error.message);
    } finally {
      setIsSendingMessage(false);
    }
  };

  const saveAgentFile = async () => {
    if (!selectedAgentFile || editingAgentText === null) return;
    try {
      setIsSavingAgent(true);
      const response = await fetch("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: selectedAgentFile.path, text: editingAgentText }),
      });
      if (!response.ok) throw new Error("Failed to save file");

      setSelectedAgentFile({ ...selectedAgentFile, text: editingAgentText });
      // Update the agent's file in state
      if (selectedAgent) {
        setSelectedAgent({
          ...selectedAgent,
          files: selectedAgent.files.map((f) =>
            f.path === selectedAgentFile.path ? { ...f, text: editingAgentText } : f
          ),
        });
      }
      setEditingAgentText(null);
      await Promise.all([fetchAgents(), fetchSubagents()]);
    } catch (error: any) {
      alert("Save failed: " + error.message);
    } finally {
      setIsSavingAgent(false);
    }
  };

  const wakeAgent = async () => {
    if (!wakeModalAgent) return;
    try {
      setIsWakingAgent(true);
      const response = await fetch("/api/agents/wake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agent: wakeModalAgent.id,
          message: wakeMessage.trim() || "Check for tasks",
          ...(wakeModel ? { model: wakeModel } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || "Failed to wake agent");

      const modelNote = wakeModel ? ` using ${wakeModels.find(m => m.value === wakeModel)?.label || wakeModel}` : "";
      const statusLabel = data?.status === "skipped" ? "Checked" : data?.status === "dry-run" ? "Dry run for" : "Woke";
      const sessionText = data?.sessionId
        ? `\nSession: ${data?.sessionMode || "unknown"} ${data.sessionId}`
        : "";

      const preflightText =
        typeof data?.preflightText === "string"
          ? data.preflightText
          : Array.isArray(data?.preflight)
            ? data.preflight.join("\n")
            : "";

      const warningText = Array.isArray(data?.warnings) && data.warnings.length
        ? `\n\nNote:\n${data.warnings.map((w: string) => `- ${w}`).join("\n")}`
        : "";

      const preflightBlock = preflightText ? `\n\nPreflight:\n${preflightText}` : "";
      alert(`✅ ${statusLabel} ${wakeModalAgent.name}${modelNote}.${sessionText}${preflightBlock}${warningText}`);

      await Promise.all([fetchAgents(true), fetchSubagents(), fetchWakeQueue()]);
      setWakeModalAgent(null);
      setWakeMessage("");
      setWakeModel("");
    } catch (error: any) {
      alert("Wake failed: " + error.message);
    } finally {
      setIsWakingAgent(false);
    }
  };

  const splitThreadText = (value: string): string[] => {
    const raw = (value || "").replace(/\r\n/g, "\n").trim();
    if (!raw) return [];

    if (raw.includes("\n---\n")) {
      return raw
        .split(/\n\s*---\s*\n/g)
        .map((part) => part.trim())
        .filter(Boolean);
    }

    return [raw];
  };

  const postTweet = async (text: string, id: string) => {
    try {
      setIsPostingTweet(id);
      const response = await fetch("/api/twitter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to post");
      alert("Tweet posted" + (data.url ? `: ${data.url}` : ""));
      await fetchTwitterItems();
    } catch (error: any) {
      alert("Tweet failed: " + error.message);
    } finally {
      setIsPostingTweet(null);
    }
  };

  const postTweetThread = async (text: string, id: string) => {
    const tweets = splitThreadText(text);
    if (tweets.length < 2) {
      alert("Need at least 2 tweets. Separate each tweet with a line that contains only ---");
      return;
    }

    const overLimit = tweets
      .map((t, i) => ({ index: i + 1, len: t.length }))
      .filter((x) => x.len > 280);
    if (overLimit.length) {
      const msg = overLimit.map((x) => `Tweet ${x.index}: ${x.len}/280`).join("\n");
      alert("Thread failed: one or more tweets are over 280 chars\n\n" + msg);
      return;
    }

    try {
      setIsPostingTweet(id);
      const response = await fetch("/api/twitter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, thread: tweets }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to post thread");
      alert(`Thread posted (${data.count || tweets.length} tweets)` + (data.firstUrl ? `: ${data.firstUrl}` : ""));
      await fetchTwitterItems();
    } catch (error: any) {
      alert("Thread failed: " + error.message);
    } finally {
      setIsPostingTweet(null);
    }
  };

  const saveTweetEdit = async (id: string, newText: string) => {
    if (isSavingTweetEdit) return;

    const previousText = selectedTweet?.text;

    try {
      setIsSavingTweetEdit(true);
      setEditingTweetText(null);
      setSelectedTweet((prev: any) => prev && prev.id === id ? { ...prev, text: newText } : prev);
      setTwitterItems((prev) => prev.map((item) => item.id === id ? { ...item, text: newText } : item));

      const response = await fetch("/api/twitter", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, text: newText }),
      });

      if (!response.ok) throw new Error("Failed to save");

      void fetchTwitterItems();
    } catch (error: any) {
      if (typeof previousText === "string") {
        setSelectedTweet((prev: any) => prev && prev.id === id ? { ...prev, text: previousText } : prev);
        setTwitterItems((prev) => prev.map((item) => item.id === id ? { ...item, text: previousText } : item));
        setEditingTweetText(newText);
      }
      alert("Save failed: " + error.message);
    } finally {
      setIsSavingTweetEdit(false);
    }
  };

  const decideArtifact = async (slug: string, decision: "approved" | "rejected" | "redraft" | "unapproved" | "deleted") => {
    try {
      setIsDeciding(true);
      const response = await fetch("/api/marketing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, decision, notes: reviewNotes, lesson: noteIsLesson }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to apply decision");
      await fetchMarketingArtifacts();
      setSelectedArtifact(null);
      setReviewNotes("");
      setEditingBody(null);
    } catch (error: any) {
      alert("Review failed: " + error.message);
    } finally {
      setIsDeciding(false);
    }
  };

  // Saving re-runs the compliance gate server-side, so the response carries the
  // fresh verdict — fold it straight into the open modal rather than closing it,
  // so a blocked edit shows its reasons and can be fixed in place.
  const saveArtifactEdit = async (slug: string) => {
    if (editingBody === null) return;
    try {
      setIsSavingEdit(true);
      const response = await fetch("/api/marketing", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, body: editingBody }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to save edit");
      setSelectedArtifact((prev: any) =>
        prev && prev.slug === slug
          ? { ...prev, body: editingBody, compliance: data.compliance, status: data.status }
          : prev
      );
      setEditingBody(null);
      await fetchMarketingArtifacts();
    } catch (error: any) {
      alert("Save failed: " + error.message);
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Manual WordPress upload from the artifact modal. The engine decides what
  // is uploadable (approved blog content only, race-safe against the 1pm
  // cron) and its message is shown on failure; on success the modal folds in
  // the published state + notes (draft id) so it can be reviewed without
  // losing its place.
  const uploadArtifact = async (slug: string) => {
    try {
      setIsUploading(true);
      const response = await fetch("/api/marketing", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || data.message || "Upload failed");
      setSelectedArtifact((prev: any) =>
        prev && prev.slug === slug
          ? { ...prev, status: "published", notes: data.message }
          : prev
      );
      await fetchMarketingArtifacts();
    } catch (error: any) {
      alert("Upload failed: " + error.message);
      // The engine may have flipped the row while we were uploading — refresh
      // either way so the modal never shows a stale status.
      await fetchMarketingArtifacts();
    } finally {
      setIsUploading(false);
    }
  };

  const unpostTweet = async (item: any) => {
    if (!item?.tweetId) {
      alert("Missing tweet ID for un-post");
      return;
    }
    if (!confirm("Delete this posted tweet from X and move it back to queue?")) return;

    try {
      setIsPostingTweet(item.id);
      const response = await fetch("/api/twitter", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, tweetId: item.tweetId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to un-post tweet");
      alert("Tweet deleted and moved back to queue.");
      await fetchTwitterItems();
      setSelectedTweet((prev: any) => (prev ? { ...prev, status: "pending", tweetUrl: null, tweetId: null, postedAt: null } : null));
    } catch (error: any) {
      alert("Un-post failed: " + error.message);
    } finally {
      setIsPostingTweet(null);
    }
  };

  const archiveTweet = async (id: string) => {
    if (!confirm("Archive this tweet? It will be moved out of the dashboard.")) return;
    try {
      setIsArchiving(true);
      const response = await fetch("/api/twitter", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) throw new Error("Failed to archive");
      await fetchTwitterItems();
      setSelectedTweet(null);
      setEditingTweetText(null);
    } catch (error: any) {
      alert("Archive failed: " + error.message);
    } finally {
      setIsArchiving(false);
    }
  };

  // Per-task write helpers (Sep 2026 write-path migration): UI mutations send
  // deltas to POST/PATCH/DELETE /api/tasks and let the server do the locked
  // read-modify-write. `nextTasks`/`prevTasks` are optimistic-ui bookkeeping —
  // the 2s poll reconciles with the server state either way.
  const persistTaskPatch = async (
    taskId: string,
    updates: Record<string, unknown>,
    nextTasks?: Task[],
    prevTasks?: Task[]
  ) => {
    try {
      const res = await fetch("/api/tasks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: taskId, ...updates }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        console.error("PATCH /api/tasks failed", data?.error || res.status);
        if (prevTasks) setTasks(prevTasks);
      }
    } catch (error) {
      console.error("PATCH /api/tasks failed", error);
      if (prevTasks) setTasks(prevTasks);
    }
  };

  const persistTaskReorder = (
    orderedIds: string[],
    prevTasks: Task[],
    nextTasks: Task[],
    fileStartIndex: number
  ) => {
    void (async () => {
      try {
        for (let i = 0; i < orderedIds.length; i++) {
          const order = fileStartIndex + i;
          const res = await fetch("/api/tasks", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: orderedIds[i], order }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            console.error("PATCH reorder failed", data?.error || res.status);
            setTasks(prevTasks);
            return;
          }
        }
      } catch (error) {
        console.error("PATCH reorder failed", error);
        setTasks(prevTasks);
      }
    })();
  };

  const persistGoals = async (updatedGoals: Goals) => {
    try {
      await fetch("/api/goals", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updatedGoals),
      });
    } catch (error) {
      console.error("Failed to save goals", error);
    }
  };

  useEffect(() => {
    if (activePanel !== "calendar") return;
    fetchCronPause();
    const working = cronPause?.status === "pausing" || cronPause?.status === "resuming";
    const timer = setInterval(fetchCronPause, working ? 3000 : 60000);
    return () => clearInterval(timer);
  }, [activePanel, cronPause?.status, fetchCronPause]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("mission-control:bitches:seen");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setSeenBitchKeys(parsed);
      }
    } catch (error) {
      console.error("Failed to load seen bitches", error);
    }

    fetchTasks();
    fetchGoals();
    fetchServices();
    fetchReminders(false);
    fetchSchedule();
    fetchScheduleCalendar();
    fetchCronJobs();
    fetchTwitterItems();
    fetchMarketingArtifacts();
    fetchMemoryFiles();
    fetchAgents(false, true);
    fetchSubagents();
    fetchWakeQueue();
    fetchWakeModels();
    fetchAgentControls();
    fetchCalendarEvents();
    fetchBitches();
    const taskInterval = setInterval(fetchTasks, 2000);
    const serviceInterval = setInterval(fetchServices, 5000);
    const remindersInterval = setInterval(fetchReminders, 15000);
    const scheduleInterval = setInterval(fetchSchedule, 60000);
    const cronInterval = setInterval(fetchCronJobs, 60000);
    const twitterInterval = setInterval(fetchTwitterItems, 60000);
    const marketingInterval = setInterval(fetchMarketingArtifacts, 60000);
    const memoryInterval = setInterval(fetchMemoryFiles, 60000);
    const agentsInterval = setInterval(() => {
      fetchAgents(false, true);
      fetchSubagents();
    }, 30000);
    const agentControlsInterval = setInterval(fetchAgentControls, 10000);
    const modelsInterval = setInterval(fetchWakeModels, 60000);
    const calendarInterval = setInterval(fetchCalendarEvents, 60000);
    return () => {
      clearInterval(taskInterval);
      clearInterval(serviceInterval);
      clearInterval(remindersInterval);
      clearInterval(scheduleInterval);
      clearInterval(cronInterval);
      clearInterval(twitterInterval);
      clearInterval(marketingInterval);
      clearInterval(memoryInterval);
      clearInterval(agentsInterval);
      clearInterval(agentControlsInterval);
      clearInterval(modelsInterval);
      clearInterval(calendarInterval);
    };
  }, []);

  useEffect(() => {
    fetchIdeas();
    const ideasInterval = setInterval(fetchIdeas, 30000);
    return () => clearInterval(ideasInterval);
  }, [fetchIdeas]);

  useEffect(() => {
    if (!selectedCronJob?.id) {
      setSelectedCronRuns([]);
      return;
    }
    fetchCronRuns(selectedCronJob.id);
  }, [selectedCronJob?.id]);

  useEffect(() => {
    fetchScheduleCalendar(scheduleMonth);
  }, [scheduleMonth]);

  useEffect(() => {
    try {
      localStorage.setItem("mission-control:bitches:seen", JSON.stringify(seenBitchKeys));
    } catch (error) {
      console.error("Failed to save seen bitches", error);
    }
  }, [seenBitchKeys]);

  useEffect(() => {
    if (activePanel !== "bitches" || bitchesList.length === 0) return;
    const keys = bitchesList.map((p) => bitchKey(p));
    setSeenBitchKeys((prev) => Array.from(new Set([...prev, ...keys])));
  }, [activePanel, bitchesList, bitchKey]);

  useEffect(() => {
    const healthInterval = setInterval(() => {
      if (Date.now() - lastAgentsAutoRefreshAt > 75000) {
        setIsAgentsAutoRefreshHealthy(false);
      }
    }, 3000);

    return () => clearInterval(healthInterval);
  }, [lastAgentsAutoRefreshAt]);

  useEffect(() => {
    setSelectedAgent((prev) => {
      if (!prev) return prev;
      const latest = agents.find((agent) => agent.id === prev.id);
      return latest || prev;
    });
  }, [agents]);

  

  const formatSchedule = (job: CronJob) => {
    if (!job.schedule) return "Unknown";
    if (job.schedule.kind === "cron") return `cron: ${job.schedule.expr}`;
    if (job.schedule.kind === "every") return `every ${Math.round((job.schedule.everyMs || 0) / 60000)} min`;
    if (job.schedule.kind === "at") return `at ${job.schedule.at}`;
    return job.schedule.kind || "Unknown";
  };

  const openJobEditor = (job: CronJob) => {
    setEditingJob(job);
    setJobBase(job);
    setJobForm({
      name: job.name || "",
      enabled: job.enabled !== false,
      scheduleKind: job.schedule?.kind || "cron",
      cronExpr: job.schedule?.expr || "0 9 * * *",
      cronTz: job.schedule?.tz || "America/New_York",
      everyMinutes: job.schedule?.everyMs ? Math.round(job.schedule.everyMs / 60000) : 60,
      atTime: toLocalDateTime(job.schedule?.at),
      sessionTarget: job.sessionTarget || "isolated",
      payloadKind: job.payload?.kind || "agentTurn",
      payloadMessage: job.payload?.message || "",
      payloadModel: job.payload?.model || "",
      agentId: job.agentId || "",
      deliveryMode: job.delivery?.mode || "announce",
      deliveryChannel: job.delivery?.channel || "discord",
      deliveryTo: job.delivery?.to || "",
    });
    setJobError(null);
    setShowCronManager(true);
  };

  const createNewJob = () => {
    setEditingJob(null);
    setJobBase({});
    setJobForm({
      name: "new-job",
      enabled: true,
      scheduleKind: "cron",
      cronExpr: "0 9 * * *",
      cronTz: "America/New_York",
      everyMinutes: 60,
      atTime: "",
      sessionTarget: "isolated",
      payloadKind: "agentTurn",
      payloadMessage: "",
      payloadModel: "",
      agentId: "",
      deliveryMode: "announce",
      deliveryChannel: "discord",
      deliveryTo: DEFAULT_DISCORD_CHANNEL_TO,
    });
    setJobError(null);
    setShowCronManager(true);
  };

  // OpenClaw saves go through the gateway CLI, which takes ~30s on the Pi.
  const saveJob = async () => {
    if (!jobForm || savingJob) return;
    setSavingJob(true);
    setJobError(null);
    try {
      const schedule =
        jobForm.scheduleKind === "cron"
          ? { kind: "cron", expr: jobForm.cronExpr, tz: jobForm.cronTz }
          : jobForm.scheduleKind === "every"
          ? { kind: "every", everyMs: Number(jobForm.everyMinutes) * 60000 }
          : { kind: "at", atMs: jobForm.atTime ? new Date(jobForm.atTime).getTime() : Date.now() };

      const payload = {
        kind: jobForm.payloadKind,
        message: jobForm.payloadMessage,
        ...(jobForm.payloadModel ? { model: jobForm.payloadModel } : {}),
      };

      const updated = {
        ...jobBase,
        name: jobForm.name,
        enabled: !!jobForm.enabled,
        schedule,
        sessionTarget: jobForm.sessionTarget,
        ...(jobForm.agentId ? { agentId: jobForm.agentId } : {}),
        payload,
        delivery: {
          mode: jobForm.deliveryMode,
          channel: jobForm.deliveryChannel,
          to: jobForm.deliveryTo,
        },
      };

      const exists = updated.id && cronJobs.some((j) => j.id === updated.id);
      const res = await fetch("/api/cron", {
        method: exists ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updated),
      });
      if (!res.ok) throw new Error("Save failed");
      await fetchCronJobs();
      await fetchSchedule();
      setShowCronManager(false);
      setEditingJob(null);
      setJobForm(null);
      setJobBase(null);
    } catch (err: any) {
      setJobError(err?.message || "Save failed");
    } finally {
      setSavingJob(false);
    }
  };

  const deleteJob = async (id: string) => {
    if (!confirm("Delete this job?")) return;
    await fetch("/api/cron", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    await fetchCronJobs();
    await fetchSchedule();
  };

  const toggleJob = async (job: CronJob) => {
    await fetch("/api/cron", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: job.id, enabled: !job.enabled }),
    });
    await fetchCronJobs();
    await fetchSchedule();
  };

  // Pause or resume several jobs in the current Cron Manager source, one
  // request at a time through the same endpoints as the per-row toggles.
  const setCronJobsEnabled = async (ids: string[], enabled: boolean) => {
    if (ids.length === 0 || bulkCronBusy) return;
    setBulkCronBusy(true);
    setJobError(null);
    setHermesError(null);
    try {
      for (const id of ids) {
        const res = cronSource === "openclaw"
          ? await fetch("/api/cron", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id, enabled }),
            })
          : await fetch("/api/cron/hermes", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ instance: cronSource, op: enabled ? "resume" : "pause", id }),
            });
        const data = await res.json().catch(() => null);
        if (!res.ok || data?.ok === false) throw new Error(data?.error || `${enabled ? "Resume" : "Pause"} failed (${res.status})`);
      }
      setBulkCronIds([]);
    } catch (err: any) {
      const message = err?.message || "Bulk update failed";
      if (cronSource === "openclaw") setJobError(message);
      else setHermesError(message);
    } finally {
      if (cronSource === "openclaw") {
        await fetchCronJobs();
        await fetchSchedule();
      } else {
        await fetchHermesCrons();
      }
      setBulkCronBusy(false);
    }
  };

  const renderCronBulkBar = (jobs: { id: string; enabled?: boolean }[]) => {
    const selected = jobs.filter((j) => bulkCronIds.includes(j.id));
    const target = selected.length > 0 ? selected : jobs;
    const scope = selected.length > 0 ? `${selected.length} selected` : "all";
    const toPause = target.filter((j) => j.enabled !== false).map((j) => j.id);
    const toResume = target.filter((j) => j.enabled === false).map((j) => j.id);
    return (
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs text-linear-text-tertiary">
          {selected.length > 0 ? `${selected.length} of ${jobs.length} selected` : "Tick jobs to act on a group, or act on all."}
          {bulkCronBusy && " Updating…"}
        </div>
        <div className="flex items-center gap-2">
          {selected.length > 0 && (
            <button
              onClick={() => setBulkCronIds([])}
              disabled={bulkCronBusy}
              className="text-xs text-linear-text-tertiary hover:text-linear-text-secondary disabled:opacity-50"
            >
              Clear
            </button>
          )}
          <button
            onClick={() => {
              if (!confirm(`Pause ${toPause.length} job${toPause.length === 1 ? "" : "s"} (${scope})?`)) return;
              setCronJobsEnabled(toPause, false);
            }}
            disabled={bulkCronBusy || toPause.length === 0}
            className="px-2.5 py-1 rounded-md border border-linear-border bg-linear-bg-secondary hover:bg-linear-bg-tertiary text-xs text-linear-text disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Pause {scope}
          </button>
          <button
            onClick={() => setCronJobsEnabled(toResume, true)}
            disabled={bulkCronBusy || toResume.length === 0}
            className="px-2.5 py-1 rounded-md border border-linear-border bg-linear-bg-secondary hover:bg-linear-bg-tertiary text-xs text-linear-text disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Resume {scope}
          </button>
        </div>
      </div>
    );
  };

  const renderCronBulkCheckbox = (id: string) => (
    <input
      type="checkbox"
      checked={bulkCronIds.includes(id)}
      onChange={(e) =>
        setBulkCronIds((prev) => (e.target.checked ? [...prev, id] : prev.filter((x) => x !== id)))
      }
      aria-label="Select job"
      className="accent-linear-accent"
    />
  );

  const renderCronBulkHeaderCheckbox = (ids: string[]) => (
    <input
      type="checkbox"
      checked={ids.length > 0 && ids.every((id) => bulkCronIds.includes(id))}
      onChange={(e) => setBulkCronIds(e.target.checked ? ids : [])}
      aria-label="Select all jobs"
      className="accent-linear-accent"
    />
  );

  const runJobNow = async (job: CronJob) => {
    if (runningJobId) return;
    setRunningJobId(job.id);
    setJobError(null);
    try {
      const res = await fetch("/api/cron/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: job.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.ok === false) {
        throw new Error(data?.error || `Trigger failed (${res.status})`);
      }
      // Give the gateway a moment to register the run, then refresh history.
      setTimeout(() => {
        fetchCronRuns(job.id);
        fetchCronJobs();
      }, 2500);
    } catch (err: any) {
      setJobError(err?.message || "Failed to trigger job");
    } finally {
      setRunningJobId(null);
    }
  };

  const assigneeColorMap: Record<string, string> = {
    kevbot: "#10b981",
    main: "#10b981",
  };

  const getAssigneeBadgeStyle = (assignee?: string) => {
    if (!assignee) return undefined;
    const key = assignee.toLowerCase();
    const color = assigneeColorMap[key];
    if (!color) return undefined;
    return {
      color,
      borderColor: `${color}66`,
      backgroundColor: `${color}1f`,
    } as const;
  };

  const handleDragStart = () => {
    isDraggingRef.current = true;
    // Hold the 2s task poll for the duration of the drag; restart it when the
    // drag ends (see fetchTasks comment above). Keeps board auto-scroll smooth.
    if (dragPollTimerRef.current) {
      clearInterval(dragPollTimerRef.current);
      dragPollTimerRef.current = null;
    }
  };

  const handleDragEnd = (result: DropResult) => {
    isDraggingRef.current = false;
    dragPollTimerRef.current = setInterval(fetchTasks, 2000);

    const { destination, source } = result;
    if (!destination) return;
    if (
      destination.droppableId === source.droppableId &&
      destination.index === source.index
    ) {
      return;
    }

    const sourceStatus = source.droppableId as TaskStatus;
    const destinationStatus = destination.droppableId as TaskStatus;

    if (sourceStatus === destinationStatus) {
      const updatedColumn = reorder(
        tasksByStatus[sourceStatus],
        source.index,
        destination.index
      );
      const nextTasks: Task[] = [
        ...updatedColumn,
        ...tasks.filter((task) => task.status !== sourceStatus),
      ];
      setTasks(nextTasks);
      // Same-column drag = reorder; send target positions for this column.
      const startIndex = tasks.findIndex((t) => t.id === nextTasks[0]?.id);
      const ids = nextTasks.filter((t) => t.status === sourceStatus).map((t) => t.id);
      persistTaskReorder(ids, tasks, nextTasks, startIndex);
      return;
    }

    const sourceTasks = Array.from(tasksByStatus[sourceStatus]);
    const destinationTasks = Array.from(tasksByStatus[destinationStatus]);
    const [moved] = sourceTasks.splice(source.index, 1);
    const updatedMoved = { ...moved, status: destinationStatus };
    destinationTasks.splice(destination.index, 0, updatedMoved);

    const nextTasks = [
      ...sourceTasks,
      ...destinationTasks,
      ...tasks.filter(
        (task) =>
          task.status !== sourceStatus && task.status !== destinationStatus
      ),
    ];

    setTasks(nextTasks);
    // Cross-column drag: PATCH the moved card's status; the file array already
    // carries the new order for both affected columns.
    persistTaskPatch(moved.id, { status: destinationStatus }, nextTasks);
  };

  const handleAddTask = async () => {
      if (!newTaskTitle.trim()) return;

      const newTask: Task = {
        id: generateId(),
        title: newTaskTitle.trim(),
        description: newTaskDescription.trim() || undefined,
        status: newTaskStatus,
        createdAt: new Date().toISOString(),
        assignee: newTaskAssignee || undefined,
      };

      const updatedTasks = [...tasks, newTask];
      setTasks(updatedTasks);
      // Server assigns the canonical id via POST /api/tasks.
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...newTask, id: undefined }),
      });
      if (!res.ok) {
        setTasks(tasks);
        const data = await res.json().catch(() => ({}));
        alert(`Failed to create task: ${data?.error || res.status}`);
      }

      // Upload any staged files now that the task has an ID
      if (newTaskFiles.length > 0) {
        const fd = new FormData();
        newTaskFiles.forEach((f) => fd.append("file", f));
        try {
          const res = await fetch(`/api/tasks/${newTask.id}/attachments`, { method: "POST", body: fd });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data?.error || "Attachment upload failed");
          }
          await fetchTasks();
        } catch (error) {
          console.error("Failed to upload attachments for new task", error);
          alert(`Task created, but attachment upload failed: ${error instanceof Error ? error.message : "unknown error"}`);
        }
      }

      setNewTaskTitle("");
      setNewTaskDescription("");
      setNewTaskStatus("todo");
      setNewTaskAssignee("");
      setNewTaskFiles([]);
    setShowAddModal(false);
  };

  const handleDeleteTask = async (taskId: string) => {
    const updatedTasks = tasks.filter((task) => task.id !== taskId);
    setTasks(updatedTasks);
    const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      console.error("Failed to delete task", data?.error || res.status);
      setTasks(tasks);
    } else if (!isDraggingRef.current && !dragPollTimerRef.current) {
      // The 2s poll was held by a drag and the drag just ended — fetchTasks()
      // restarted but hasn't fired yet, so reconcile the server now.
      fetchTasks();
    }
  };

  const handleUpdateTask = (taskId: string, updates: Partial<Pick<Task, "title" | "description" | "assignee">>) => {
    const updatedTasks = tasks.map((t) => (t.id === taskId ? { ...t, ...updates } : t));
    setTasks(updatedTasks);
    persistTaskPatch(taskId, updates, updatedTasks);
    setSelectedTask((prev) => (prev ? { ...prev, ...updates } : null));
    setEditingTaskMode(false);
  };

  // ---- Attachments (tasks + Idea Vault) ----
  const formatBytes = (n: number) => {
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return `${(n / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  };

  const uploadAttachments = async (kind: "tasks" | "ideas", itemId: string, fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const fd = new FormData();
    Array.from(fileList).forEach((f) => fd.append("file", f));
    try {
      const res = await fetch(`/api/${kind}/${itemId}/attachments`, { method: "POST", body: fd });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || "Upload failed");
      }
      const added = ((await res.json().catch(() => ({})))?.attachments || []) as Attachment[];
      if (kind === "tasks") {
        await fetchTasks();
        setSelectedTask((prev) => (prev ? { ...prev, attachments: [...(prev.attachments || []), ...added] } : null));
      } else {
        await fetchIdeas();
        setEditingIdea((prev) => (prev ? { ...prev, attachments: [...(prev.attachments || []), ...added] } : prev));
      }
    } catch (error: any) {
      console.error("Failed to upload attachment", error);
      setIdeaModalError(kind === "ideas" ? (error?.message || "Upload failed") : ideaModalError);
    }
  };

  const removeAttachment = async (kind: "tasks" | "ideas", itemId: string, attachmentId: string) => {
    try {
      if (kind === "tasks") {
        const nextTasks = tasks.map((t) =>
          t.id === itemId ? { ...t, attachments: (t.attachments || []).filter((a) => a.id !== attachmentId) } : t
        );
        setTasks(nextTasks);
        persistTaskPatch(itemId, {}, nextTasks);
        setSelectedTask((prev) =>
          prev && prev.id === itemId ? { ...prev, attachments: (prev.attachments || []).filter((a) => a.id !== attachmentId) } : prev
        );
      } else {
        const idea = ideas.find((i) => i.id === itemId);
        if (!idea) return;
        const res = await fetch("/api/ideas", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: itemId,
            attachments: (idea.attachments || []).filter((a) => a.id !== attachmentId),
          }),
        });
        if (!res.ok) throw new Error("Failed to remove attachment");
        await fetchIdeas();
        setEditingIdea((prev) =>
          prev && prev.id === itemId ? { ...prev, attachments: (prev.attachments || []).filter((a) => a.id !== attachmentId) } : prev
        );
      }
    } catch (error) {
      console.error("Failed to remove attachment", error);
    }
  };

  const renderAttachments = (kind: "tasks" | "ideas", itemId: string, attachments?: Attachment[]) => (
    <div>
      <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-2">
        Attachments {attachments && attachments.length > 0 ? `(${attachments.length})` : ""}
      </div>
      {attachments && attachments.length > 0 && (
        <div className="space-y-2 mb-2">
          {attachments.map((a) => {
            const url = `/api/uploads/${kind}/${itemId}/${encodeURIComponent(a.file)}`;
            const isImage = a.type.startsWith("image/");
            return (
              <div key={a.id} className="flex items-center gap-2 rounded-md border border-linear-border bg-linear-bg-tertiary/60 px-2 py-1.5">
                {isImage ? (
                  <a href={url} target="_blank" rel="noreferrer" className="flex-shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt={a.name} className="h-12 w-12 object-cover rounded border border-linear-border" />
                  </a>
                ) : (
                  <span className="h-12 w-12 flex items-center justify-center rounded border border-linear-border bg-linear-bg text-lg flex-shrink-0">
                    {a.type === "application/pdf" ? "📄" : "📎"}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <a href={url} target="_blank" rel="noreferrer" className="text-xs text-linear-text hover:text-linear-accent truncate block">
                    {a.name}
                  </a>
                  <div className="text-[10px] text-linear-text-tertiary">
                    {formatBytes(a.size)} · {a.at ? new Date(a.at).toLocaleDateString() : ""}
                  </div>
                </div>
                <button
                  onClick={() => removeAttachment(kind, itemId, a.id)}
                  className="text-[10px] px-1.5 py-0.5 rounded border border-red-500/40 text-red-400 hover:bg-red-500/10 flex-shrink-0"
                >
                  Remove
                </button>
              </div>
            );
          })}
        </div>
      )}
      <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-linear-border bg-linear-bg text-xs text-linear-text-secondary hover:bg-linear-bg-tertiary cursor-pointer">
        <span>📎</span> Attach file
        <input
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            uploadAttachments(kind, itemId, e.target.files);
            e.target.value = "";
          }}
        />
      </label>
    </div>
  );

  const handleAddGoal = () => {
    if (!newGoalText.trim()) return;
    const updatedGoals = {
      ...goals,
      [newGoalCategory]: [...goals[newGoalCategory], newGoalText.trim()],
    };
    setGoals(updatedGoals);
    persistGoals(updatedGoals);
    setNewGoalText("");
  };

  const handleUpdateGoal = (category: keyof Goals, index: number, newText: string) => {
    const updatedGoals = {
      ...goals,
      [category]: goals[category].map((g, i) => (i === index ? newText : g)),
    };
    setGoals(updatedGoals);
    persistGoals(updatedGoals);
    setEditingGoal(null);
    setEditingGoalText("");
  };

  const handleDeleteGoal = (category: keyof Goals, index: number) => {
    const updatedGoals = {
      ...goals,
      [category]: goals[category].filter((_, i) => i !== index),
    };
    setGoals(updatedGoals);
    persistGoals(updatedGoals);
  };

  return (
    <div className="min-h-screen bg-linear-bg text-linear-text">
      {/* Mobile edge swipe zone (secondary to floating menu button) */}
      {isMobile && !sidebarOpen && (
        <div
          className="fixed inset-y-0 left-0 z-30 w-6"
          onTouchStart={handleEdgeSwipeStart}
          onTouchMove={handleEdgeSwipeMove}
          onTouchEnd={handleEdgeSwipeEnd}
          aria-hidden="true"
        />
      )}

      {/* Backdrop for mobile sidebar */}
      {isMobile && sidebarOpen && (
        <button
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-black/40"
          onClick={closeSidebar}
        />
      )}

      {/* Linear-style Sidebar */}
      <aside className={`fixed left-0 top-0 z-40 h-full bg-linear-bg-secondary border-r border-linear-border flex flex-col transition-all duration-200 ${sidebarShown ? 'w-56' : 'w-0 overflow-hidden border-r-0'}`}>
        {/* Logo */}
        <div className="h-14 flex items-center px-4 border-b border-linear-border">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded bg-linear-accent flex items-center justify-center flex-shrink-0">
              <span className="text-white text-xs font-bold">K</span>
            </div>
            <span className="font-semibold text-sm tracking-tight whitespace-nowrap">Mission Control</span>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-3 px-2 space-y-1 [scrollbar-width:thin] [scrollbar-color:rgb(42,42,46)_transparent]">
          <button
            onClick={() => handlePanelChange("agents")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "agents"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.robot />
            <span>Agents</span>
          </button>

          <button
            onClick={() => handlePanelChange("agentChat")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "agentChat"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.mail />
            <span>Agent Chat</span>
          </button>

          <button
            onClick={() => handlePanelChange("none")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "none"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.inbox />
            <span>Board</span>
          </button>

          <button
            onClick={() => handlePanelChange("goals")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "goals"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.target />
            <span>Goals</span>
          </button>

          <button
            onClick={() => handlePanelChange("calendar")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "calendar"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.calendar />
            <span>Scheduled Tasks</span>
          </button>

          <button
            onClick={() => handlePanelChange("personalCalendar")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "personalCalendar"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.calendar />
            <span>Calendar</span>
          </button>

          <button
            onClick={() => handlePanelChange("reminders")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "reminders"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.bell />
            <span>Reminders</span>
          </button>

          <button
            onClick={() => handlePanelChange("marketing")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "marketing"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.marketing />
            <span>Content</span>
            {marketingPendingCount > 0 && (
              <span className="ml-auto bg-linear-accent text-white text-xs px-1.5 py-0.5 rounded-full">{marketingPendingCount}</span>
            )}
          </button>

          <button
            onClick={() => handlePanelChange("twitter")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "twitter"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.twitter />
            <span>Tweets</span>
          </button>

          <button
            onClick={() => { handlePanelChange("kpi"); fetchKPIData(); }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "kpi"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.chart />
            <span>Twitter Dashboard</span>
          </button>

          <button
            onClick={() => { handlePanelChange("ga"); fetchGAData(); }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "ga"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.chart />
            <span className="whitespace-nowrap">kevteaches.ai Dashboard</span>
          </button>

          <button
            onClick={() => handlePanelChange("llmUsage")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "llmUsage"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.chart />
            <span>Handy Job Usage</span>
          </button>

          <button
            onClick={() => handlePanelChange("tokenUsage")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "tokenUsage"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.chart />
            <span>Token Usage</span>
          </button>

          <button
            onClick={() => handlePanelChange("llamaswap")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "llamaswap"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.chip />
            <span>Inference Core</span>
          </button>

          <button
            onClick={() => handlePanelChange("h3studio")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "h3studio"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.film />
            <span>Media Studio</span>
          </button>

          <button
            onClick={() => handlePanelChange("blink")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "blink"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.camera />
            <span>Blink</span>
          </button>

          <button
            onClick={() => handlePanelChange("kb")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "kb"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.book />
            <span>Knowledge Base</span>
          </button>

          <button
            onClick={() => { handlePanelChange("contentIdeas"); fetchContentIdeas(); fetchStories(); fetchEngineTopics(); }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "contentIdeas"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.brain />
            <span>Content Ideas</span>
          </button>

          <button
            onClick={() => handlePanelChange("ideas")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "ideas"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.idea />
            <span>Idea Vault</span>
          </button>

          <button
            onClick={() => { handlePanelChange("bitches"); fetchBitches(); }}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "bitches"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
            </svg>
            <span>Contacts</span>
            {newBitchesCount > 0 && (
              <span className="ml-auto bg-pink-500 text-white text-xs px-1.5 py-0.5 rounded-full">{newBitchesCount}</span>
            )}
          </button>

          <button
            onClick={() => handlePanelChange("services")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "services"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.settings />
            <span>Services</span>
          </button>

          <button
            onClick={() => handlePanelChange("memory")}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
              activePanel === "memory"
                ? "bg-linear-bg-tertiary text-linear-text"
                : "text-linear-text-secondary hover:bg-linear-bg-tertiary hover:text-linear-text"
            }`}
          >
            <Icons.brain />
            <span>Memory</span>
          </button>
        </nav>

        {/* User section */}
        <div className="p-3 border-t border-linear-border" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom, 0.75rem))" }}>
          <div className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-linear-bg-tertiary cursor-pointer transition-colors">
            <div className="w-6 h-6 rounded-full bg-linear-accent flex items-center justify-center">
              <span className="text-white text-xs font-medium">K</span>
            </div>
            <span className="text-sm text-linear-text-secondary">Kevin</span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className={`min-h-screen transition-all duration-200 ${sidebarShown && !isMobile ? 'ml-56' : 'ml-0' }`}>
        {/* Header */}
        <header className="min-h-14 border-b border-linear-border flex flex-wrap items-center justify-between gap-2 px-3 sm:px-6 py-2 bg-linear-bg">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <button
              onClick={toggleSidebar}
              className="p-1.5 rounded-md hover:bg-linear-bg-tertiary text-linear-text-secondary hover:text-linear-text transition-colors"
              title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            >
              {sidebarOpen ? <Icons.chevronLeft /> : <Icons.menu />}
            </button>
            <h1 className="text-sm font-medium text-linear-text">
              {activePanel === "goals" ? "Goals" : activePanel === "services" ? "System Services" : activePanel === "calendar" ? "Scheduled Tasks" : activePanel === "personalCalendar" ? "Calendar" : activePanel === "twitter" ? "Twitter" : activePanel === "kpi" ? "@kevteachesai KPIs" : activePanel === "ga" ? "kevteaches.ai Dashboard" : activePanel === "llamaswap" ? "Inference Core" : activePanel === "h3studio" ? "Media Studio" : activePanel === "blink" ? "Blink" : activePanel === "kb" ? "Knowledge Base" : activePanel === "llmUsage" ? "Handy Job LLM Usage" : activePanel === "tokenUsage" ? "Hermes Token Usage" : activePanel === "marketing" ? "Content Review" : activePanel === "reminders" ? "Reminders" : activePanel === "contentIdeas" ? "Content Ideas" : activePanel === "ideas" ? "Idea Vault" : activePanel === "memory" ? "Memory" : activePanel === "agents" ? "Agents & Subagents" : activePanel === "agentChat" ? "Agent Chat" : activePanel === "bitches" ? "Contacts" : "My Tasks"}
            </h1>
            {activePanel === "none" && (
              <span className="text-xs text-linear-text-tertiary">{tasks.length} tasks</span>
            )}
          </div>
          
          <div className="flex w-full sm:w-auto items-center gap-2 sm:gap-3 justify-end">
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-md bg-linear-bg-secondary border border-linear-border text-xs text-linear-text-secondary">
              <Icons.search />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  activePanel === "twitter"
                    ? "Search tweets"
                    : activePanel === "marketing"
                    ? "Search content"
                    : activePanel === "services"
                    ? "Search services"
                    : activePanel === "reminders"
                    ? "Search reminders"
                    : activePanel === "ideas"
                    ? "Search ideas"
                    : activePanel === "goals"
                    ? "Search goals"
                    : activePanel === "calendar"
                    ? "Search schedule"
                    : "Search issues"
                }
                className="bg-transparent outline-none text-xs text-linear-text-secondary placeholder:text-linear-text-tertiary w-40"
              />
              <kbd className="px-1.5 py-0.5 rounded bg-linear-bg-tertiary text-linear-text-tertiary text-[10px]">⌘K</kbd>
            </div>

            {activePanel === "calendar" && (
              <button
                onClick={() => cronPauseAction(cronPause?.status === "paused" ? "resume" : "pause")}
                disabled={cronPause === null || cronPause.status === "pausing" || cronPause.status === "resuming"}
                title={cronPause?.errors?.length ? cronPause.errors.join("\n") : undefined}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-sm font-medium transition-colors disabled:opacity-60 ${
                  cronPause?.status === "paused"
                    ? "border-amber-500/60 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
                    : "border-linear-border bg-linear-bg-secondary hover:bg-linear-bg-tertiary text-linear-text"
                }`}
              >
                <span>
                  {cronPause?.status === "pausing"
                    ? "Pausing all crons…"
                    : cronPause?.status === "resuming"
                      ? "Resuming…"
                      : cronPause?.status === "paused"
                        ? `Crons paused since ${new Date(cronPause.pausedAt || 0).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })} · Resume${cronPause.errors.length ? " ⚠" : ""}`
                        : "Pause all crons"}
                </span>
              </button>
            )}

            {activePanel === "calendar" && (
              <button
                onClick={() => setShowCronManager(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg-secondary hover:bg-linear-bg-tertiary text-linear-text text-sm font-medium transition-colors"
              >
                <Icons.settings />
                <span>Manage Jobs</span>
              </button>
            )}
            
            {activePanel === "ideas" && (
              <button
                onClick={openNewIdeaModal}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium transition-colors"
              >
                <Icons.plus />
                <span>New idea</span>
              </button>
            )}

            {activePanel === "none" && (
              <button
                onClick={() => setShowSummonPicker(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg-secondary text-linear-text-secondary hover:text-linear-text hover:border-linear-accent/60 text-sm font-medium transition-colors"
              >
                <span>⚡ Summon</span>
              </button>
            )}

            {activePanel === "none" && (
              <button
                onClick={() => setShowAddModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium transition-colors"
              >
                <Icons.plus />
                <span>New task</span>
              </button>
            )}
          </div>
        </header>

        {/* Content Area */}
        <div className="p-3 sm:p-6 overflow-x-hidden">
          {activePanel === "services" && (
            <div className="animate-fadeIn">
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                <div className="overflow-x-auto" style={{ WebkitOverflowScrolling: "touch" }}>
                  <table className="w-full min-w-[620px]">
                  <thead>
                    <tr className="border-b border-linear-border bg-linear-bg-tertiary">
                      <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Service</th>
                      <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Description</th>
                      <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Status</th>
                      <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Port(s)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredServices.map((service, index) => (
                      <tr key={index} className="border-b border-linear-border last:border-0 hover:bg-linear-bg-hover cursor-pointer" onClick={() => setSelectedService(service)}>
                        <td className="px-4 py-3 text-sm text-linear-text">{service.name}</td>
                        <td className="px-4 py-3 text-sm text-linear-text-secondary whitespace-normal break-words max-w-[280px]">{service.description}</td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center gap-1.5 text-xs ${
                            service.status === "running" ? "text-linear-success" : 
                            service.status === "failed" ? "text-linear-error" : "text-linear-text-tertiary"
                          }`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${
                              service.status === "running" ? "bg-linear-success" : 
                              service.status === "failed" ? "bg-linear-error" : "bg-linear-text-tertiary"
                            } ${service.status === "running" ? "animate-pulse" : ""}`} />
                            {service.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-sm text-linear-text-secondary">
                          {service.ports && service.ports.length > 0 ? service.ports.join(", ") : "—"}
                        </td>
                      </tr>
                    ))}
                    {filteredServices.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-sm text-linear-text-tertiary">
                          Loading services...
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                </div>
              </div>
            </div>
          )}

          {activePanel === "services" && selectedService && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
              onMouseDown={(e) => { if (e.target === e.currentTarget) setSelectedService(null); }}
            >
              <div className="w-full max-w-[calc(100vw-2rem)] max-w-xl rounded-lg border border-linear-border bg-linear-bg-secondary shadow-lg" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border">
                  <div>
                    <div className="text-sm font-medium text-linear-text">{selectedService.name}</div>
                    <div className="text-xs text-linear-text-tertiary">Service details</div>
                  </div>
                  <button
                    onClick={() => setSelectedService(null)}
                    className="text-linear-text-tertiary hover:text-linear-text"
                  >
                    <Icons.x />
                  </button>
                </div>
                <div className="p-4 space-y-3 text-sm">
                  <div>
                    <div className="text-xs uppercase tracking-wider text-linear-text-tertiary mb-1">Description</div>
                    <div className="text-linear-text-secondary">{selectedService.description}</div>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="text-xs uppercase tracking-wider text-linear-text-tertiary mb-1">Status</div>
                      <div className="text-linear-text">{selectedService.status}</div>
                    </div>
                    <div>
                      <div className="text-xs uppercase tracking-wider text-linear-text-tertiary mb-1">Listening Port(s)</div>
                      <div className="text-linear-text">{selectedService.ports && selectedService.ports.length > 0 ? selectedService.ports.join(", ") : "None detected"}</div>
                    </div>
                  </div>
                  {selectedService.details && (
                    <div>
                      <div className="text-xs uppercase tracking-wider text-linear-text-tertiary mb-1">Process</div>
                      <div className="text-linear-text-secondary">{selectedService.details}</div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activePanel === "calendar" && (
            <div className="animate-fadeIn space-y-4">
              {/* Schedule Views */}
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                <div className="px-4 py-3 border-b border-linear-border bg-linear-bg-tertiary flex items-center justify-between gap-3">
                  <h3 className="text-sm font-medium text-linear-text">Schedule</h3>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setScheduleViewMode("week")}
                      className={`px-2.5 py-1 text-xs rounded border ${scheduleViewMode === "week" ? "border-linear-accent text-linear-accent" : "border-linear-border text-linear-text-tertiary"}`}
                    >
                      Week
                    </button>
                    <button
                      onClick={() => setScheduleViewMode("calendar")}
                      className={`px-2.5 py-1 text-xs rounded border ${scheduleViewMode === "calendar" ? "border-linear-accent text-linear-accent" : "border-linear-border text-linear-text-tertiary"}`}
                    >
                      Calendar
                    </button>
                  </div>
                </div>

                {scheduleViewMode === "week" ? (
                  Object.keys(scheduleData).length === 0 ? (
                    <div className="px-4 py-8 text-center text-sm text-linear-text-tertiary">Loading schedule...</div>
                  ) : (
                    <div className="overflow-x-auto p-3">
                      <div className="grid grid-cols-1 md:grid-cols-[repeat(7,minmax(150px,1fr))] gap-2">
                        {getWeekDates().map((date) => {
                        const key = formatLocalYmd(date);
                        const jobs = scheduleData[key] || [];
                        const filteredJobs = searchValue
                          ? jobs.filter((job) => matchesSearch(job.name) || matchesSearch(job.id) || matchesSearch(job.lastStatus || ""))
                          : jobs;
                        return (
                          <div key={key} className="min-h-[550px] rounded-lg border border-linear-border bg-linear-bg-tertiary/40 shadow-sm">
                            <div className="px-3 py-2 border-b border-linear-border text-xs font-medium text-linear-text-secondary">
                              {date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
                            </div>
                            <div className="p-2 space-y-2 max-h-[500px] overflow-y-auto">
                              {filteredJobs.length === 0 ? (
                                <div className="text-xs text-linear-text-tertiary">No tasks</div>
                              ) : (
                                filteredJobs.map((job, jobIdx) => {
                                  const pretty = prettyScheduleName(job.name);
                                  return (
                                  <div
                                    key={`${job.id}-${job.nextRun}-${jobIdx}`}
                                    onClick={() => {
                                      if ((HERMES_SOURCES as string[]).includes(job.source || "")) {
                                        // hermes ids are prefixed "<source>:<id>" (mac/pc/mark/rich)
                                        openHermesJobDetail(job.source as HermesSource, job.id.split(":").slice(1).join(":"));
                                        return;
                                      }
                                      const fullJob = cronJobs.find((cj) => cj.id === job.id);
                                      if (fullJob) setSelectedCronJob(fullJob);
                                    }}
                                    className={`border rounded-md px-2 py-1.5 shadow-sm cursor-pointer hover:opacity-80 transition-opacity ${colorForName(job.name)} ${job.enabled ? "" : "opacity-50"}`}
                                  >
                                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0">
                                      <span className={`w-2 h-2 rounded-full shrink-0 ${job.enabled ? "bg-linear-accent" : "bg-linear-text-tertiary"}`} />
                                      <span className="text-[11px] font-semibold tabular-nums whitespace-nowrap">
                                        {job.nextRun ? new Date(job.nextRun).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "—"}
                                      </span>
                                      <span className="ml-auto flex items-center gap-1 shrink-0">
                                        {job.runStatus ? (
                                          <span className={`text-[9px] px-1 rounded border uppercase ${job.runStatus === "ok" ? "border-emerald-500/40 text-emerald-300" : job.runStatus === "error" ? "border-red-500/50 text-red-300" : "border-linear-border text-linear-text-tertiary"}`}>
                                            {job.runStatus}
                                          </span>
                                        ) : job.runStatus === null && job.enabled ? (
                                          <span
                                            title="No run recorded for this slot — missed, or still running"
                                            className="text-[9px] px-1 rounded border border-linear-border text-linear-text-tertiary uppercase"
                                          >
                                            no run
                                          </span>
                                        ) : null}
                                        {!job.enabled && (
                                          <span className="text-[9px] px-1 rounded border border-linear-border text-linear-text-tertiary uppercase">off</span>
                                        )}
                                        {job.source && job.source !== "openclaw" && (
                                          <span className={`text-[9px] px-1 rounded border ${hermesSourceBorder(job.source)} ${hermesSourceText(job.source)}`}>
                                            {hermesSourceLabel(job.source)}
                                          </span>
                                        )}
                                      </span>
                                    </div>
                                    <div className="mt-1 text-xs leading-snug break-words">
                                      {pretty.base}
                                      {pretty.time && !job.nextRun && (
                                        <span className="whitespace-nowrap"> · {pretty.time}</span>
                                      )}
                                    </div>
                                  </div>
                                );
                                })
                              )}
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    </div>
                  )
                ) : (
                  <div className="p-3 space-y-3">
                    <div className="flex items-center justify-between">
                      <button
                        onClick={() => setScheduleMonth(new Date(scheduleMonth.getFullYear(), scheduleMonth.getMonth() - 1, 1))}
                        className="px-2 py-1 text-xs rounded border border-linear-border text-linear-text-secondary"
                      >
                        ← Prev
                      </button>
                      <div className="text-sm text-linear-text font-medium">
                        {scheduleMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
                      </div>
                      <button
                        onClick={() => setScheduleMonth(new Date(scheduleMonth.getFullYear(), scheduleMonth.getMonth() + 1, 1))}
                        className="px-2 py-1 text-xs rounded border border-linear-border text-linear-text-secondary"
                      >
                        Next →
                      </button>
                    </div>
                    <div className="grid grid-cols-7 gap-2 text-[11px] text-linear-text-tertiary px-1">
                      {['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d) => <div key={d}>{d}</div>)}
                    </div>
                    <div className="grid grid-cols-7 gap-2">
                      {(() => {
                        const first = new Date(scheduleMonth.getFullYear(), scheduleMonth.getMonth(), 1);
                        const last = new Date(scheduleMonth.getFullYear(), scheduleMonth.getMonth() + 1, 0);
                        const cells: Array<Date | null> = [];
                        for (let i = 0; i < first.getDay(); i++) cells.push(null);
                        for (let d = 1; d <= last.getDate(); d++) cells.push(new Date(scheduleMonth.getFullYear(), scheduleMonth.getMonth(), d));
                        while (cells.length % 7 !== 0) cells.push(null);
                        return cells.map((day, idx) => {
                          if (!day) return <div key={`empty-${idx}`} className="min-h-[92px] rounded border border-transparent" />;
                          const key = formatLocalYmd(day);
                          const dayData = scheduleCalendarData[key] || { scheduled: [], runs: [] };
                          const merged = [
                            ...dayData.scheduled.map((x: any) => ({ ...x, _kind: 'scheduled' })),
                            ...dayData.runs.map((x: any) => ({ ...x, _kind: 'run' })),
                          ].sort((a: any, b: any) => (a.timeMs || 0) - (b.timeMs || 0));
                          const preview = merged.slice(0, 3);
                          return (
                            <button
                              key={key}
                              onClick={() => setSelectedScheduleDay(key)}
                              className="min-h-[92px] rounded border border-linear-border bg-linear-bg-tertiary/30 p-1 text-left hover:border-linear-accent/50"
                            >
                              <div className="text-xs text-linear-text-secondary mb-1">{day.getDate()}</div>
                              <div className="space-y-1">
                                {preview.length === 0 ? (
                                  <div className="text-[10px] text-linear-text-tertiary">No tasks</div>
                                ) : preview.map((item: any, i: number) => (
                                  <div key={`${item.id}-${item.timeMs}-${i}`} className="text-[10px] truncate">
                                    <span className={item._kind === 'run' ? 'text-linear-success' : item.enabled === false ? 'text-linear-text-tertiary' : 'text-linear-accent'}>{item._kind === 'run' ? 'Ran' : 'Set'}</span>
                                    {item._kind === 'scheduled' && item.enabled === false && (
                                      <span className="text-linear-text-tertiary"> · off</span>
                                    )}
                                    <span className="text-linear-text-secondary"> · {item.name}</span>
                                    {item.source && item.source !== 'openclaw' && (
                                      <span className={hermesSourceText(item.source)}> ({hermesSourceLabel(item.source)})</span>
                                    )}
                                  </div>
                                ))}
                                {merged.length > 3 && <div className="text-[10px] text-linear-text-tertiary">+{merged.length - 3} more</div>}
                              </div>
                            </button>
                          );
                        });
                      })()}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activePanel === "personalCalendar" && (
            <div className="animate-fadeIn space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium text-linear-text">Calendar ({calendarEvents.filter((e) => parseLocalDate(e.date) >= new Date(new Date().toDateString())).length} upcoming)</h3>
                <div className="flex items-center gap-2">
                  <button
                    onClick={fetchCalendarEvents}
                    className="px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary hover:border-linear-accent/50"
                  >
                    Refresh
                  </button>
                  <button
                    onClick={() => setShowAddEventModal(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium transition-colors"
                  >
                    <Icons.plus />
                    <span>Add Event</span>
                  </button>
                </div>
              </div>

              {/* Upcoming Events */}
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                <div className="px-4 py-2 border-b border-linear-border text-xs font-medium text-linear-text-secondary uppercase">Upcoming Events</div>
                <div className="divide-y divide-linear-border">
                  {calendarEvents
                    .filter((e) => parseLocalDate(e.date) >= new Date(new Date().toDateString()))
                    .sort((a, b) => parseLocalDate(a.date).getTime() - parseLocalDate(b.date).getTime())
                    .slice(0, 10)
                    .map((event) => (
                      <div key={event.id} className="px-4 py-3 flex items-center justify-between hover:bg-linear-bg-hover group">
                        <div className="flex items-center gap-4">
                          <div className="text-center min-w-[50px]">
                            <div className="text-xs text-linear-text-tertiary uppercase">
                              {parseLocalDate(event.date).toLocaleDateString("en-US", { month: "short" })}
                            </div>
                            <div className="text-lg font-semibold text-linear-text">
                              {parseLocalDate(event.date).getDate()}
                            </div>
                          </div>
                          <div>
                            <div className="text-sm font-medium text-linear-text">{event.title}</div>
                            <div className="text-xs text-linear-text-tertiary">
                              {event.time && <span>{event.time}</span>}
                              {event.time && event.duration && <span> · {event.duration} min</span>}
                              {event.location && <span> · {event.location}</span>}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-all">
                          <button
                            onClick={() => openEditEvent(event)}
                            className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text"
                          >
                            <Icons.edit />
                          </button>
                          <button
                            onClick={() => deleteCalendarEvent(event.id)}
                            className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-error"
                          >
                            <Icons.trash />
                          </button>
                        </div>
                      </div>
                    ))}
                  {calendarEvents.filter((e) => parseLocalDate(e.date) >= new Date(new Date().toDateString())).length === 0 && (
                    <div className="px-4 py-8 text-center text-sm text-linear-text-tertiary">
                      No upcoming events
                    </div>
                  )}
                </div>
              </div>

              {/* Past Events */}
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                <div className="px-4 py-2 border-b border-linear-border text-xs font-medium text-linear-text-secondary uppercase">Past Events</div>
                <div className="divide-y divide-linear-border max-h-[300px] overflow-y-auto">
                  {calendarEvents
                    .filter((e) => parseLocalDate(e.date) < new Date(new Date().toDateString()))
                    .sort((a, b) => parseLocalDate(b.date).getTime() - parseLocalDate(a.date).getTime())
                    .map((event) => (
                      <div key={event.id} className="px-4 py-2 flex items-center justify-between hover:bg-linear-bg-hover group opacity-60">
                        <div className="flex items-center gap-4">
                          <div className="text-xs text-linear-text-tertiary min-w-[80px]">
                            {parseLocalDate(event.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                          </div>
                          <div className="text-sm text-linear-text-secondary">{event.title}</div>
                        </div>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-all">
                          <button
                            onClick={() => openEditEvent(event)}
                            className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text"
                          >
                            <Icons.edit />
                          </button>
                          <button
                            onClick={() => deleteCalendarEvent(event.id)}
                            className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-error"
                          >
                            <Icons.trash />
                          </button>
                        </div>
                      </div>
                    ))}
                  {calendarEvents.filter((e) => parseLocalDate(e.date) < new Date(new Date().toDateString())).length === 0 && (
                    <div className="px-4 py-6 text-center text-xs text-linear-text-tertiary">
                      No past events
                    </div>
                  )}
                </div>
              </div>

              {/* Add/Edit Event Modal */}
              {showAddEventModal && (
                <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50" onMouseDown={(e) => { if (e.target === e.currentTarget) { setShowAddEventModal(false); setEditingEvent(null); } }}>
                  <div className="w-full max-w-md bg-linear-bg-secondary rounded-lg border border-linear-border shadow-linear-lg animate-fadeIn" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border">
                      <h2 className="text-sm font-medium text-linear-text">{editingEvent ? "Edit Event" : "Add Event"}</h2>
                      <button
                        onClick={() => { setShowAddEventModal(false); setEditingEvent(null); }}
                        className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary"
                      >
                        <Icons.x />
                      </button>
                    </div>
                    <div className="p-4 space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-linear-text-secondary mb-1">Title</label>
                        <input
                          type="text"
                          value={newEventTitle}
                          onChange={(e) => setNewEventTitle(e.target.value)}
                          className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                          placeholder="Event title"
                          autoFocus
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary mb-1">Date</label>
                          <input
                            type="date"
                            value={newEventDate}
                            onChange={(e) => setNewEventDate(e.target.value)}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary mb-1">Time (optional)</label>
                          <input
                            type="time"
                            value={newEventTime}
                            onChange={(e) => setNewEventTime(e.target.value)}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary mb-1">Duration (min)</label>
                          <input
                            type="number"
                            value={newEventDuration}
                            onChange={(e) => setNewEventDuration(e.target.value)}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                            placeholder="60"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary mb-1">Location</label>
                          <input
                            type="text"
                            value={newEventLocation}
                            onChange={(e) => setNewEventLocation(e.target.value)}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                            placeholder="Optional"
                          />
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-linear-border bg-linear-bg-tertiary rounded-b-lg">
                      <button
                        onClick={() => { setShowAddEventModal(false); setEditingEvent(null); }}
                        disabled={isSavingCalendarEvent}
                        className="px-3 py-1.5 text-sm text-linear-text-secondary hover:text-linear-text transition-colors disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={editingEvent ? updateCalendarEvent : addCalendarEvent}
                        disabled={isSavingCalendarEvent || !newEventTitle.trim() || !newEventDate}
                        className="px-3 py-1.5 bg-linear-accent hover:bg-linear-accent-hover disabled:opacity-50 text-white text-sm font-medium rounded-md transition-colors"
                      >
                        {isSavingCalendarEvent ? (editingEvent ? "Saving…" : "Adding…") : (editingEvent ? "Save Changes" : "Add Event")}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activePanel === "twitter" && (
            <div className="animate-fadeIn space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h3 className="text-sm font-medium text-linear-text">Twitter Queue</h3>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1 text-xs text-linear-text-secondary">
                    <input
                      type="checkbox"
                      checked={showPosted}
                      onChange={(e) => setShowPosted(e.target.checked)}
                    />
                    Show posted
                  </label>
                  <label className="flex items-center gap-1 text-xs text-linear-text-secondary">
                    Per page
                    <select
                      value={twitterPageSize}
                      onChange={(e) => setTwitterPageSize(Number(e.target.value))}
                      className="rounded-md border border-linear-border bg-linear-bg-secondary px-2 py-1 text-xs text-linear-text"
                    >
                      {[10, 25, 50, 100].map((size) => (
                        <option key={size} value={size}>{size}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    onClick={fetchTwitterItems}
                    className="px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary"
                  >
                    Refresh
                  </button>
                </div>
              </div>
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                <div className="overflow-x-auto" style={{ WebkitOverflowScrolling: "touch" }}>
                  <table className="w-full min-w-[760px]">
                  <thead>
                    <tr className="border-b border-linear-border bg-linear-bg-tertiary">
                      <th 
                        onClick={() => setTwitterSort(s => ({ col: "date", dir: s.col === "date" && s.dir === "asc" ? "desc" : "asc" }))}
                        className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider cursor-pointer hover:text-linear-text select-none"
                      >
                        <span className="inline-flex items-center gap-1">Date {twitterSort.col === "date" && (twitterSort.dir === "asc" ? <Icons.sortAsc /> : <Icons.sortDesc />)}</span>
                      </th>
                      <th 
                        onClick={() => setTwitterSort(s => ({ col: "file", dir: s.col === "file" && s.dir === "asc" ? "desc" : "asc" }))}
                        className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider cursor-pointer hover:text-linear-text select-none"
                      >
                        <span className="inline-flex items-center gap-1">File {twitterSort.col === "file" && (twitterSort.dir === "asc" ? <Icons.sortAsc /> : <Icons.sortDesc />)}</span>
                      </th>
                      <th 
                        onClick={() => setTwitterSort(s => ({ col: "status", dir: s.col === "status" && s.dir === "asc" ? "desc" : "asc" }))}
                        className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider cursor-pointer hover:text-linear-text select-none"
                      >
                        <span className="inline-flex items-center gap-1">Status {twitterSort.col === "status" && (twitterSort.dir === "asc" ? <Icons.sortAsc /> : <Icons.sortDesc />)}</span>
                      </th>
                      <th 
                        onClick={() => setTwitterSort(s => ({ col: "preview", dir: s.col === "preview" && s.dir === "asc" ? "desc" : "asc" }))}
                        className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider cursor-pointer hover:text-linear-text select-none"
                      >
                        <span className="inline-flex items-center gap-1">Preview {twitterSort.col === "preview" && (twitterSort.dir === "asc" ? <Icons.sortAsc /> : <Icons.sortDesc />)}</span>
                      </th>
                      <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {twitterPageItems.map((item) => (
                      <tr key={item.id} className="border-b border-linear-border last:border-0 hover:bg-linear-bg-hover cursor-pointer" onClick={() => setSelectedTweet(item)}>
                        <td className="px-4 py-3 text-xs text-linear-text-secondary">{item.date}</td>
                        <td className="px-4 py-3 text-sm text-linear-text">{item.filename}</td>
                        <td className="px-4 py-3 text-xs">
                          {item.status === "posted" ? (
                            <span className="inline-flex items-center gap-1.5 text-linear-success">
                              <span className="w-1.5 h-1.5 rounded-full bg-linear-success" />
                              {item.tweetUrl ? (
                                <a href={item.tweetUrl} target="_blank" rel="noreferrer" className="underline">
                                  Posted
                                </a>
                              ) : (
                                "Posted"
                              )}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-linear-text-tertiary">
                              <span className="w-1.5 h-1.5 rounded-full bg-linear-text-tertiary" />
                              Queued
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-linear-text-secondary whitespace-normal break-words max-w-[320px]">
                          {item.isReply && (item.replyToUrl || item.replyToTweetId) && (
                            <a
                              href={item.replyToUrl || `https://x.com/kevteachesai/status/${item.replyToTweetId}`}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              title="Open the tweet this reply goes under"
                              className="inline-flex items-center gap-1 mr-1 text-linear-accent hover:underline"
                            >
                              ↩ Parent
                            </a>
                          )}
                          {item.isReply && !(item.replyToUrl || item.replyToTweetId) && (
                            <span
                              title={item.replyToFilename ? `Reply draft — post ${item.replyToFilename} (same day) first, then post this as a reply to it` : "Reply draft — post the parent tweet first, then post this as a reply to it"}
                              className="inline-flex items-center gap-1 mr-1 text-linear-text-tertiary cursor-help"
                            >
                              ↩ Reply{item.replyToFilename ? ` to ${item.replyToFilename}` : ""}
                            </span>
                          )}
                          {item.text?.slice(0, 120)}{item.text?.length > 120 ? "…" : ""}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={(e) => { e.stopPropagation(); postTweet(item.text || "", item.id); }}
                            disabled={!!isPostingTweet || item.status === "posted"}
                            className="px-3 py-1.5 rounded-md bg-linear-accent hover:bg-linear-accent-hover text-white text-xs font-medium disabled:opacity-50"
                          >
                            {item.status === "posted"
                              ? "Posted"
                              : isPostingTweet === item.id
                              ? "Posting…"
                              : "Post"}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {twitterItemsView.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-sm text-linear-text-tertiary">
                          No tweets found
                        </td>
                      </tr>
                    )}
                  </tbody>
                  </table>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-linear-text-secondary">
                <span>
                  Showing {twitterItemsView.length === 0 ? 0 : (Math.min(twitterPage, twitterTotalPages) - 1) * twitterPageSize + 1}
                  –{Math.min(Math.min(twitterPage, twitterTotalPages) * twitterPageSize, twitterItemsView.length)} of {twitterItemsView.length}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setTwitterPage((p) => Math.max(1, p - 1))}
                    disabled={Math.min(twitterPage, twitterTotalPages) <= 1}
                    className="px-2 py-1 rounded-md border border-linear-border bg-linear-bg-secondary disabled:opacity-50"
                  >
                    Prev
                  </button>
                  <span>Page {Math.min(twitterPage, twitterTotalPages)} / {twitterTotalPages}</span>
                  <button
                    onClick={() => setTwitterPage((p) => Math.min(twitterTotalPages, p + 1))}
                    disabled={Math.min(twitterPage, twitterTotalPages) >= twitterTotalPages}
                    className="px-2 py-1 rounded-md border border-linear-border bg-linear-bg-secondary disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          )}

          {activePanel === "kpi" && (
            <div className="animate-fadeIn space-y-4">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h3 className="text-sm font-medium text-linear-text">@kevteachesai KPI Dashboard</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => {
                        const end = new Date();
                        const start = new Date();
                        start.setDate(end.getDate() - 6);
                        const startStr = formatLocalYmd(start);
                        const endStr = formatLocalYmd(end);
                        setKpiDateRange({ start: startStr, end: endStr });
                        fetchKPIData(startStr, endStr);
                      }}
                      className="px-2 py-1 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary hover:bg-linear-bg-tertiary"
                    >
                      7d
                    </button>
                    <button
                      onClick={() => {
                        const end = new Date();
                        const start = new Date();
                        start.setDate(end.getDate() - 29);
                        const startStr = formatLocalYmd(start);
                        const endStr = formatLocalYmd(end);
                        setKpiDateRange({ start: startStr, end: endStr });
                        fetchKPIData(startStr, endStr);
                      }}
                      className="px-2 py-1 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary hover:bg-linear-bg-tertiary"
                    >
                      30d
                    </button>
                    <button
                      onClick={() => {
                        const now = new Date();
                        const start = new Date(now.getFullYear(), now.getMonth(), 1);
                        const startStr = formatLocalYmd(start);
                        const endStr = formatLocalYmd(now);
                        setKpiDateRange({ start: startStr, end: endStr });
                        fetchKPIData(startStr, endStr);
                      }}
                      className="px-2 py-1 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary hover:bg-linear-bg-tertiary"
                    >
                      This Month
                    </button>
                    <label className="flex items-center gap-1 text-xs text-linear-text-secondary">
                      <input
                        type="date"
                        value={kpiDateRange.start}
                        onChange={(e) => {
                          const startStr = e.target.value;
                          const endStr = kpiDateRange.end;
                          setKpiDateRange({ start: startStr, end: endStr });
                          if (startStr && endStr) fetchKPIData(startStr, endStr);
                        }}
                        className="rounded-md border border-linear-border bg-linear-bg-secondary px-2 py-1 text-xs text-linear-text"
                      />
                    </label>
                    <span className="text-xs text-linear-text-tertiary">to</span>
                    <label className="flex items-center gap-1 text-xs text-linear-text-secondary">
                      <input
                        type="date"
                        value={kpiDateRange.end}
                        onChange={(e) => {
                          const startStr = kpiDateRange.start;
                          const endStr = e.target.value;
                          setKpiDateRange({ start: startStr, end: endStr });
                          if (startStr && endStr) fetchKPIData(startStr, endStr);
                        }}
                        className="rounded-md border border-linear-border bg-linear-bg-secondary px-2 py-1 text-xs text-linear-text"
                      />
                    </label>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={async () => {
                      setKpiRefreshing(true);
                      setKpiError(null);
                      try {
                        const res = await fetch('/api/kpi/refresh', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ start: kpiDateRange.start, end: kpiDateRange.end }),
                        });
                        const json = await res.json();
                        if (!json.success) throw new Error(json.error || 'Refresh failed');
                        await fetchKPIData();
                      } catch (err: any) {
                        setKpiError(err.message || 'Failed to refresh from Twitter');
                      } finally {
                        setKpiRefreshing(false);
                      }
                    }}
                    disabled={kpiRefreshing || kpiLoading}
                    className="px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
                  >
                    {kpiRefreshing ? "Refreshing..." : "🔄 Refresh from Twitter"}
                  </button>
                  {kpiLastRefresh && (
                    <span className="text-xs text-linear-text-tertiary">
                      Last refresh: {kpiLastRefresh.toLocaleString()}
                    </span>
                  )}
                </div>
              </div>

              {kpiError && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400">
                  {kpiError}
                </div>
              )}

              {/* Top KPI Cards */}
              {(() => {
                const totalPosts = kpiDailyData.reduce((sum, d) => sum + d.posts, 0);
                const totalImpressions = kpiDailyData.reduce((sum, d) => sum + d.impressions, 0);
                const totalLikes = kpiDailyData.reduce((sum, d) => sum + d.likes, 0);
                const totalReplies = kpiDailyData.reduce((sum, d) => sum + d.replies, 0);
                const totalRetweets = kpiDailyData.reduce((sum, d) => sum + d.retweets, 0);
                const totalBookmarks = kpiDailyData.reduce((sum, d) => sum + d.bookmarks, 0);
                const totalQuotes = kpiDailyData.reduce((sum, d) => sum + d.quotes, 0);
                const totalEngagements = totalLikes + totalReplies + totalRetweets + totalQuotes + totalBookmarks;
                const engagementRate = totalImpressions > 0 ? (totalEngagements / totalImpressions) * 100 : 0;
                const avgImpPerPost = totalPosts > 0 ? totalImpressions / totalPosts : 0;

                const formatNum = (n: number) => new Intl.NumberFormat().format(Math.round(n));

                return (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Posts</div>
                      <div className="text-xl font-bold text-linear-text">{formatNum(totalPosts)}</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Impressions</div>
                      <div className="text-xl font-bold text-linear-text">{formatNum(totalImpressions)}</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Engagement Rate</div>
                      <div className={`text-xl font-bold ${engagementRate >= 3 ? "text-green-400" : "text-linear-text"}`}>{engagementRate.toFixed(2)}%</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Followers</div>
                      <div className="text-xl font-bold text-linear-text">{formatNum(kpiFollowerCount)}</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Avg Imp/Post</div>
                      <div className="text-xl font-bold text-linear-text">{formatNum(avgImpPerPost)}</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Likes</div>
                      <div className="text-xl font-bold text-linear-text">{formatNum(totalLikes)}</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Replies</div>
                      <div className="text-xl font-bold text-linear-text">{formatNum(totalReplies)}</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Retweets</div>
                      <div className="text-xl font-bold text-linear-text">{formatNum(totalRetweets)}</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Bookmarks</div>
                      <div className="text-xl font-bold text-linear-text">{formatNum(totalBookmarks)}</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Total Engagements</div>
                      <div className="text-xl font-bold text-linear-text">{formatNum(totalEngagements)}</div>
                    </div>
                  </div>
                );
              })()}

              {/* Trend Charts */}
              {kpiDailyData.length > 0 && (
                <div key={`charts-${kpiDateRange.start}-${kpiDateRange.end}-${kpiDailyData.length}`} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {(() => {
                    const { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } = require('recharts');
                    const chartData = kpiDailyData.map(d => ({
                      date: d.date,
                      impressions: d.impressions,
                      engagements: d.likes + d.replies + d.retweets + d.quotes + d.bookmarks,
                      posts: d.posts,
                    }));
                    return (
                      <>
                        <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-4">
                          <h4 className="text-sm font-medium text-linear-text mb-3">Impressions Trend ({chartData.length} days)</h4>
                          <ResponsiveContainer width="100%" height={250}>
                            <LineChart data={chartData}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#253251" />
                              <XAxis dataKey="date" stroke="#9fb0d0" style={{ fontSize: '10px' }} tickFormatter={(v: string) => `${new Date(v).getMonth()+1}/${new Date(v).getDate()}`} />
                              <YAxis stroke="#9fb0d0" style={{ fontSize: '10px' }} />
                              <Tooltip contentStyle={{ backgroundColor: '#131a2e', border: '1px solid #253251', borderRadius: '8px', color: '#eef3ff' }} />
                              <Line type="monotone" dataKey="impressions" name="Impressions" stroke="#7aa2ff" strokeWidth={2} dot={{ fill: '#7aa2ff', r: 3 }} />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                        <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-4">
                          <h4 className="text-sm font-medium text-linear-text mb-3">Engagements & Posts</h4>
                          <ResponsiveContainer width="100%" height={250}>
                            <LineChart data={chartData}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#253251" />
                              <XAxis dataKey="date" stroke="#9fb0d0" style={{ fontSize: '10px' }} tickFormatter={(v: string) => `${new Date(v).getMonth()+1}/${new Date(v).getDate()}`} />
                              <YAxis stroke="#9fb0d0" style={{ fontSize: '10px' }} />
                              <Tooltip contentStyle={{ backgroundColor: '#131a2e', border: '1px solid #253251', borderRadius: '8px', color: '#eef3ff' }} />
                              <Legend wrapperStyle={{ color: '#9fb0d0' }} />
                              <Line type="monotone" dataKey="engagements" name="Engagements" stroke="#44d19d" strokeWidth={2} dot={{ fill: '#44d19d', r: 3 }} />
                              <Line type="monotone" dataKey="posts" name="Posts" stroke="#ffd166" strokeWidth={2} dot={{ fill: '#ffd166', r: 3 }} />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              {/* Top Posts Table */}
              {kpiPostData.length > 0 && (
                <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                  <div className="px-4 py-3 border-b border-linear-border">
                    <h4 className="text-sm font-medium text-linear-text">Top Posts (by Impressions)</h4>
                  </div>
                  <div className="overflow-x-auto" style={{ WebkitOverflowScrolling: "touch" }}>
                    <table className="w-full min-w-[800px]">
                      <thead>
                        <tr className="border-b border-linear-border bg-linear-bg-tertiary">
                          <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Date</th>
                          <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Post</th>
                          <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Impr</th>
                          <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Likes</th>
                          <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Replies</th>
                          <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">RTs</th>
                          <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Eng%</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...kpiPostData]
                          .sort((a, b) => (b.public_metrics?.impression_count || 0) - (a.public_metrics?.impression_count || 0))
                          .slice(0, 15)
                          .map((post) => (
                            <tr key={post.id} className="border-b border-linear-border hover:bg-linear-bg-tertiary">
                              <td className="px-4 py-2.5 text-xs text-linear-text-secondary whitespace-nowrap">
                                {new Date(post.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                              </td>
                              <td className="px-4 py-2.5 text-xs text-linear-text max-w-[400px]">
                                <a
                                  href={`https://x.com/i/web/status/${post.id}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="hover:text-linear-accent"
                                >
                                  {(post.text || '').replace(/\s+/g, ' ').slice(0, 100)}{(post.text || '').length > 100 ? '…' : ''}
                                </a>
                              </td>
                              <td className="px-4 py-2.5 text-xs text-linear-text text-right">{new Intl.NumberFormat().format(post.public_metrics?.impression_count || 0)}</td>
                              <td className="px-4 py-2.5 text-xs text-linear-text text-right">{post.public_metrics?.like_count || 0}</td>
                              <td className="px-4 py-2.5 text-xs text-linear-text text-right">{post.public_metrics?.reply_count || 0}</td>
                              <td className="px-4 py-2.5 text-xs text-linear-text text-right">{post.public_metrics?.retweet_count || 0}</td>
                              <td className="px-4 py-2.5 text-xs text-linear-text text-right">{(post.engagementRate || 0).toFixed(2)}%</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Daily Breakdown */}
              {kpiDailyData.length > 0 && (() => {
                const totalPages = Math.max(1, Math.ceil(kpiDailyData.length / kpiDailyPageSize));
                const startIdx = (kpiDailyPage - 1) * kpiDailyPageSize;
                const pageRows = kpiDailyData.slice(startIdx, startIdx + kpiDailyPageSize);
                return (
                  <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                    <div className="px-4 py-3 border-b border-linear-border flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-sm font-medium text-linear-text">Daily Breakdown</h4>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-linear-text-tertiary">Show</span>
                        <select
                          value={kpiDailyPageSize}
                          onChange={(e) => { setKpiDailyPageSize(Number(e.target.value)); setKpiDailyPage(1); }}
                          className="rounded-md border border-linear-border bg-linear-bg-tertiary px-2 py-1 text-xs text-linear-text"
                        >
                          {[10, 25, 50, 100].map((size) => (
                            <option key={size} value={size}>{size}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="overflow-x-auto" style={{ WebkitOverflowScrolling: "touch" }}>
                      <table className="w-full min-w-[700px]">
                        <thead>
                          <tr className="border-b border-linear-border bg-linear-bg-tertiary">
                            <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Date</th>
                            <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Posts</th>
                            <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Impressions</th>
                            <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Likes</th>
                            <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Replies</th>
                            <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">RTs</th>
                            <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase">Eng%</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pageRows.map((row, idx) => (
                            <tr key={`${row.date}-${idx}`} className="border-b border-linear-border hover:bg-linear-bg-tertiary">
                              <td className="px-4 py-2.5 text-xs text-linear-text-secondary whitespace-nowrap">
                                <button
                                  onClick={() => { setSelectedKpiDate(row.date); setSelectedKpiPost(null); }}
                                  className="text-linear-accent hover:underline"
                                  title="View posts for this date"
                                >
                                  {new Date(row.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                                </button>
                              </td>
                              <td className="px-4 py-2.5 text-xs text-linear-text text-right">{row.posts}</td>
                              <td className="px-4 py-2.5 text-xs text-linear-text text-right">{new Intl.NumberFormat().format(row.impressions)}</td>
                              <td className="px-4 py-2.5 text-xs text-linear-text text-right">{row.likes}</td>
                              <td className="px-4 py-2.5 text-xs text-linear-text text-right">{row.replies}</td>
                              <td className="px-4 py-2.5 text-xs text-linear-text text-right">{row.retweets}</td>
                              <td className="px-4 py-2.5 text-xs text-linear-text text-right">{row.engagement_rate.toFixed(2)}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="px-4 py-3 border-t border-linear-border flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-linear-text-tertiary">
                        Showing {startIdx + 1}-{Math.min(startIdx + kpiDailyPageSize, kpiDailyData.length)} of {kpiDailyData.length}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setKpiDailyPage(p => Math.max(1, p - 1))}
                          disabled={kpiDailyPage <= 1}
                          className="px-2 py-1 rounded-md border border-linear-border bg-linear-bg-tertiary disabled:opacity-40"
                        >
                          Prev
                        </button>
                        <span className="text-linear-text-tertiary">Page {kpiDailyPage} / {totalPages}</span>
                        <button
                          onClick={() => setKpiDailyPage(p => Math.min(totalPages, p + 1))}
                          disabled={kpiDailyPage >= totalPages}
                          className="px-2 py-1 rounded-md border border-linear-border bg-linear-bg-tertiary disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {kpiLoading && kpiDailyData.length === 0 && (
                <div className="text-center py-8 text-linear-text-tertiary">Loading KPI data...</div>
              )}
            </div>
          )}

          {activePanel === "ga" && (
            <div className="mb-4 flex gap-1 border-b border-linear-border">
              {(["analytics", "newsletter"] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setGaTab(tab)}
                  className={`px-3 py-2 -mb-px border-b-2 text-sm font-medium ${
                    gaTab === tab
                      ? "border-blue-500 text-linear-text"
                      : "border-transparent text-linear-text-secondary hover:text-linear-text"
                  }`}
                >
                  {tab === "analytics" ? "Analytics" : "Newsletter"}
                </button>
              ))}
            </div>
          )}

          {activePanel === "ga" && gaTab === "newsletter" && <NewsletterDashboard />}

          {activePanel === "ga" && gaTab === "analytics" && (
            <div className="animate-fadeIn space-y-4">
              {/* Controls */}
              <div className="flex flex-col gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h3 className="text-sm font-medium text-linear-text">kevteaches.ai Analytics</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => { const end = new Date(); const start = new Date(); start.setDate(end.getDate() - 6); const s = formatLocalYmd(start); const e = formatLocalYmd(end); setGaDateRange({ start: s, end: e }); fetchGAData(s, e); }}
                      className="px-2 py-1 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary hover:bg-linear-bg-tertiary"
                    >7d</button>
                    <button
                      onClick={() => { const end = new Date(); const start = new Date(); start.setDate(end.getDate() - 29); const s = formatLocalYmd(start); const e = formatLocalYmd(end); setGaDateRange({ start: s, end: e }); fetchGAData(s, e); }}
                      className="px-2 py-1 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary hover:bg-linear-bg-tertiary"
                    >30d</button>
                    <button
                      onClick={() => { const now = new Date(); const start = new Date(now.getFullYear(), now.getMonth(), 1); const s = formatLocalYmd(start); const e = formatLocalYmd(now); setGaDateRange({ start: s, end: e }); fetchGAData(s, e); }}
                      className="px-2 py-1 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary hover:bg-linear-bg-tertiary"
                    >This Month</button>
                    <input type="date" value={gaDateRange.start} onChange={(e) => setGaDateRange(prev => ({ ...prev, start: e.target.value }))} className="rounded-md border border-linear-border bg-linear-bg-secondary px-2 py-1 text-xs text-linear-text" />
                    <span className="text-xs text-linear-text-tertiary">to</span>
                    <input type="date" value={gaDateRange.end} onChange={(e) => setGaDateRange(prev => ({ ...prev, end: e.target.value }))} className="rounded-md border border-linear-border bg-linear-bg-secondary px-2 py-1 text-xs text-linear-text" />
                    <button onClick={() => fetchGAData()} disabled={gaLoading} className="px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary disabled:opacity-50">
                      {gaLoading ? "Loading..." : "Apply"}
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={async () => {
                      setGaRefreshing(true);
                      setGaError(null);
                      try {
                        const res = await fetch('/api/ga/refresh', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ start: gaDateRange.start, end: gaDateRange.end }),
                        });
                        const json = await res.json();
                        if (!json.success) throw new Error(json.error || 'Refresh failed');
                        await fetchGAData();
                      } catch (err: any) {
                        setGaError(err.message || 'Failed to refresh from Google Analytics');
                      } finally {
                        setGaRefreshing(false);
                      }
                    }}
                    disabled={gaRefreshing || gaLoading}
                    className="px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
                  >
                    {gaRefreshing ? "Refreshing..." : "🔄 Refresh from Analytics"}
                  </button>
                  {gaLastRefresh && (
                    <span className="text-xs text-linear-text-tertiary">Last refresh: {gaLastRefresh.toLocaleString()}</span>
                  )}
                </div>
              </div>

              {gaError && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400">{gaError}</div>
              )}

              {/* KPI Cards */}
              {gaDailyData.length > 0 && (() => {
                const fmtN = (n: number) => new Intl.NumberFormat().format(Math.round(n));
                const fmtT = (sec: number) => { if (sec < 60) return `${Math.round(sec)}s`; const m = Math.floor(sec / 60); const s = Math.round(sec % 60); return s > 0 ? `${m}m ${s}s` : `${m}m`; };
                const totalSessions = gaDailyData.reduce((s, d) => s + d.sessions, 0);
                const totalNewUsers = gaDailyData.reduce((s, d) => s + d.new_users, 0);
                const totalOrganic = gaDailyData.reduce((s, d) => s + d.organic_sessions, 0);
                const totalPageviews = gaDailyData.reduce((s, d) => s + d.pageviews, 0);
                const weightedEngTime = totalSessions > 0 ? gaDailyData.reduce((s, d) => s + d.avg_engagement_time_sec * d.sessions, 0) / totalSessions : 0;
                const weightedEngRate = totalSessions > 0 ? gaDailyData.reduce((s, d) => s + d.engagement_rate * d.sessions, 0) / totalSessions : 0;
                const pagesPerSession = totalSessions > 0 ? totalPageviews / totalSessions : 0;
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Sessions</div>
                      <div className="text-xl font-bold text-linear-text">{fmtN(totalSessions)}</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">New Users</div>
                      <div className="text-xl font-bold text-linear-text">{fmtN(totalNewUsers)}</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Organic Search</div>
                      <div className="text-xl font-bold text-linear-text">{fmtN(totalOrganic)}</div>
                      {totalSessions > 0 && <div className="text-xs text-linear-text-tertiary mt-0.5">{((totalOrganic / totalSessions) * 100).toFixed(1)}% of sessions</div>}
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Avg Engagement Time</div>
                      <div className="text-xl font-bold text-linear-text">{fmtT(weightedEngTime)}</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Engagement Rate</div>
                      <div className="text-xl font-bold text-linear-text">{weightedEngRate.toFixed(1)}%</div>
                    </div>
                    <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-3">
                      <div className="text-xs text-linear-text-tertiary mb-1">Pages / Session</div>
                      <div className="text-xl font-bold text-linear-text">{pagesPerSession.toFixed(2)}</div>
                    </div>
                  </div>
                );
              })()}

              {/* Trend Chart */}
              {gaDailyData.length > 0 && (() => {
                const { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } = require('recharts');
                const chartData = gaDailyData.map(d => ({ date: d.date.slice(5), sessions: d.sessions, organic: d.organic_sessions }));
                return (
                  <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-4">
                    <div className="text-xs font-medium text-linear-text-secondary mb-3">Sessions Trend</div>
                    <ResponsiveContainer width="100%" height={180}>
                      <LineChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                        <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#888' }} tickLine={false} />
                        <YAxis tick={{ fontSize: 10, fill: '#888' }} tickLine={false} axisLine={false} width={35} />
                        <Tooltip contentStyle={{ background: '#1a1a2e', border: '1px solid #333', borderRadius: '6px', fontSize: '12px' }} />
                        <Legend wrapperStyle={{ fontSize: '11px' }} />
                        <Line type="monotone" dataKey="sessions" stroke="#5b6fe6" strokeWidth={2} dot={false} name="Sessions" />
                        <Line type="monotone" dataKey="organic" stroke="#22c55e" strokeWidth={2} dot={false} name="Organic" />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                );
              })()}

              {/* Top Pages */}
              {gaTopPages.length > 0 && (() => {
                const fmtN = (n: number) => new Intl.NumberFormat().format(Math.round(n));
                const fmtT = (sec: number) => { if (sec < 60) return `${Math.round(sec)}s`; const m = Math.floor(sec / 60); const s = Math.round(sec % 60); return s > 0 ? `${m}m ${s}s` : `${m}m`; };
                return (
                  <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                    <div className="flex items-center justify-between px-4 py-2.5 border-b border-linear-border">
                      <span className="text-xs font-medium text-linear-text-secondary">Top Pages</span>
                      <span className="text-xs text-linear-text-tertiary">{gaTopPages.length} pages</span>
                    </div>
                    <div className="divide-y divide-linear-border">
                      {gaTopPages.slice(0, 15).map((page, i) => (
                        <div key={i} className="px-4 py-2.5 flex items-center gap-3">
                          <span className="text-xs text-linear-text-tertiary w-5 shrink-0 text-right">{page.rank}</span>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs text-linear-text truncate font-mono">{page.page_path}</div>
                            {page.page_title && page.page_title !== page.page_path && (
                              <div className="text-xs text-linear-text-tertiary truncate">{page.page_title}</div>
                            )}
                          </div>
                          <div className="text-xs text-linear-text-secondary shrink-0">{fmtN(page.sessions)} sess</div>
                          <div className="text-xs text-linear-text-tertiary shrink-0">{fmtT(page.avg_engagement_time_sec)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Daily Breakdown Table */}
              {gaDailyData.length > 0 && (() => {
                const fmtN = (n: number) => new Intl.NumberFormat().format(Math.round(n));
                const fmtT = (sec: number) => { if (sec < 60) return `${Math.round(sec)}s`; const m = Math.floor(sec / 60); const s = Math.round(sec % 60); return s > 0 ? `${m}m ${s}s` : `${m}m`; };
                const totalPages = Math.max(1, Math.ceil(gaDailyData.length / gaDailyPageSize));
                const startIdx = (gaDailyPage - 1) * gaDailyPageSize;
                const pageRows = [...gaDailyData].reverse().slice(startIdx, startIdx + gaDailyPageSize);
                return (
                  <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                    <div className="flex items-center justify-between px-4 py-2.5 border-b border-linear-border">
                      <span className="text-xs font-medium text-linear-text-secondary">Daily Breakdown</span>
                      <select value={gaDailyPageSize} onChange={(e) => { setGaDailyPageSize(Number(e.target.value)); setGaDailyPage(1); }} className="text-xs bg-linear-bg-tertiary border border-linear-border rounded px-1.5 py-0.5 text-linear-text-secondary">
                        <option value={10}>10/page</option>
                        <option value={25}>25/page</option>
                        <option value={50}>50/page</option>
                      </select>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-linear-border">
                            <th className="text-left px-4 py-2 text-linear-text-tertiary font-medium">Date</th>
                            <th className="text-right px-3 py-2 text-linear-text-tertiary font-medium">Sessions</th>
                            <th className="text-right px-3 py-2 text-linear-text-tertiary font-medium">New Users</th>
                            <th className="text-right px-3 py-2 text-linear-text-tertiary font-medium">Organic</th>
                            <th className="text-right px-3 py-2 text-linear-text-tertiary font-medium">Pageviews</th>
                            <th className="text-right px-3 py-2 text-linear-text-tertiary font-medium">Eng. Rate</th>
                            <th className="text-right px-4 py-2 text-linear-text-tertiary font-medium">Avg Time</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-linear-border/50">
                          {pageRows.map((d) => (
                            <tr key={d.date} className="hover:bg-linear-bg-tertiary/40 transition-colors">
                              <td className="px-4 py-2.5 text-linear-text-secondary">{d.date}</td>
                              <td className="px-3 py-2.5 text-right text-linear-text">{fmtN(d.sessions)}</td>
                              <td className="px-3 py-2.5 text-right text-linear-text-secondary">{fmtN(d.new_users)}</td>
                              <td className="px-3 py-2.5 text-right text-linear-text-secondary">{fmtN(d.organic_sessions)}</td>
                              <td className="px-3 py-2.5 text-right text-linear-text-secondary">{fmtN(d.pageviews)}</td>
                              <td className="px-3 py-2.5 text-right text-linear-text-secondary">{d.engagement_rate.toFixed(1)}%</td>
                              <td className="px-4 py-2.5 text-right text-linear-text-secondary">{fmtT(d.avg_engagement_time_sec)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {totalPages > 1 && (
                      <div className="flex items-center justify-between px-4 py-2.5 border-t border-linear-border">
                        <span className="text-xs text-linear-text-tertiary">
                          Showing {startIdx + 1}–{Math.min(startIdx + gaDailyPageSize, gaDailyData.length)} of {gaDailyData.length}
                        </span>
                        <div className="flex items-center gap-2">
                          <button onClick={() => setGaDailyPage(p => Math.max(1, p - 1))} disabled={gaDailyPage <= 1} className="px-2 py-1 rounded border border-linear-border text-xs text-linear-text-secondary disabled:opacity-40">Prev</button>
                          <span className="text-xs text-linear-text-tertiary">Page {gaDailyPage} / {totalPages}</span>
                          <button onClick={() => setGaDailyPage(p => Math.min(totalPages, p + 1))} disabled={gaDailyPage >= totalPages} className="px-2 py-1 rounded border border-linear-border text-xs text-linear-text-secondary disabled:opacity-40">Next</button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {gaLoading && gaDailyData.length === 0 && (
                <div className="text-center py-8 text-linear-text-tertiary">Loading analytics data...</div>
              )}
              {!gaLoading && gaDailyData.length === 0 && !gaError && (
                <div className="text-center py-8 text-linear-text-tertiary">
                  No data yet — click &quot;Refresh from Analytics&quot; to fetch your GA4 data.
                </div>
              )}
            </div>
          )}

          {activePanel === "llamaswap" && <LlamaSwapDashboard />}

          {activePanel === "h3studio" && <MediaStudio />}
          {activePanel === "blink" && <BlinkDashboard />}

          {activePanel === "kb" && <KnowledgeBase />}

          {activePanel === "llmUsage" && <LlmUsageDashboard />}

          {activePanel === "tokenUsage" && <TokenUsageDashboard />}
          {activePanel === "agentChat" && <AgentChat />}

          {activePanel === "marketing" && (
            <div className="animate-fadeIn space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <h3 className="text-sm font-medium text-linear-text">Content</h3>
                <button
                  onClick={fetchMarketingArtifacts}
                  className="px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary"
                >
                  Refresh
                </button>
              </div>

              {marketingPendingCount > 0 && (
                <div className="rounded-lg border border-linear-warning/40 bg-linear-warning/10 px-4 py-3 text-sm text-linear-text">
                  <b>{marketingPendingCount}</b> artifact{marketingPendingCount === 1 ? "" : "s"} waiting on your review before they can publish.
                </div>
              )}

              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                <div className="px-4 py-2 border-b border-linear-border text-xs font-medium text-linear-text-secondary">Review Queue</div>
                <div className="overflow-x-auto">
                <table className="w-full min-w-[760px]">
                  <thead>
                    <tr className="border-b border-linear-border bg-linear-bg-tertiary">
                      <th 
                        onClick={() => setMarketingSort(s => ({ col: "title", dir: s.col === "title" && s.dir === "asc" ? "desc" : "asc" }))}
                        className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider cursor-pointer hover:text-linear-text select-none"
                      >
                        <span className="inline-flex items-center gap-1">Title {marketingSort.col === "title" && (marketingSort.dir === "asc" ? <Icons.sortAsc /> : <Icons.sortDesc />)}</span>
                      </th>
                      <th 
                        onClick={() => setMarketingSort(s => ({ col: "channel", dir: s.col === "channel" && s.dir === "asc" ? "desc" : "asc" }))}
                        className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider cursor-pointer hover:text-linear-text select-none"
                      >
                        <span className="inline-flex items-center gap-1">Channel {marketingSort.col === "channel" && (marketingSort.dir === "asc" ? <Icons.sortAsc /> : <Icons.sortDesc />)}</span>
                      </th>
                      <th 
                        onClick={() => setMarketingSort(s => ({ col: "status", dir: s.col === "status" && s.dir === "asc" ? "desc" : "asc" }))}
                        className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider cursor-pointer hover:text-linear-text select-none"
                      >
                        <span className="inline-flex items-center gap-1">Status {marketingSort.col === "status" && (marketingSort.dir === "asc" ? <Icons.sortAsc /> : <Icons.sortDesc />)}</span>
                      </th>
                      <th 
                        onClick={() => setMarketingSort(s => ({ col: "updated", dir: s.col === "updated" && s.dir === "asc" ? "desc" : "asc" }))}
                        className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider cursor-pointer hover:text-linear-text select-none"
                      >
                        <span className="inline-flex items-center gap-1">Updated {marketingSort.col === "updated" && (marketingSort.dir === "asc" ? <Icons.sortAsc /> : <Icons.sortDesc />)}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {marketingArtifactsView.map((item) => (
                      <tr
                        key={item.slug}
                        className="border-b border-linear-border last:border-0 hover:bg-linear-bg-hover cursor-pointer"
                        onClick={() => { setSelectedArtifact(item); setReviewNotes(""); setNoteIsLesson(false); setEditingBody(null); }}
                      >
                        <td className="px-4 py-3 text-sm text-linear-text">
                          <span>{item.title || item.slug}</span>
                          <div className="text-xs text-linear-text-tertiary font-mono">{item.slug}</div>
                        </td>
                        <td className="px-4 py-3 text-xs text-linear-text-secondary">
                          {item.channel}<span className="text-linear-text-tertiary">/{item.kind}</span>
                        </td>
                        <td className="px-4 py-3 text-xs text-linear-text-secondary">
                          <span className="inline-flex items-center gap-1.5">
                            <span className={`w-1.5 h-1.5 rounded-full ${marketingStatusStyles[item.status] || "bg-linear-text-tertiary"}`} />
                            <span className="capitalize">{(item.status || "").replace("_", " ")}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-linear-text-secondary">
                          {item.updated_at ? new Date(item.updated_at * 1000).toLocaleString() : "—"}
                        </td>
                      </tr>
                    ))}
                    {marketingArtifactsView.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-sm text-linear-text-tertiary">
                          No marketing artifacts yet
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                </div>
              </div>

              {selectedArtifact && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
                  onMouseDown={(e) => { if (e.target === e.currentTarget && editingBody === null) { setSelectedArtifact(null); setReviewNotes(""); } }}
                >
                  <div className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-lg border border-linear-border bg-linear-bg-secondary shadow-lg" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border flex-shrink-0">
                      <div className="space-y-1">
                        <div className="text-sm font-medium text-linear-text">{selectedArtifact.title || selectedArtifact.slug}</div>
                        <div className="text-xs text-linear-text-tertiary">
                          <span className="inline-flex items-center gap-1.5">
                            <span className={`w-1.5 h-1.5 rounded-full ${marketingStatusStyles[selectedArtifact.status] || "bg-linear-text-tertiary"}`} />
                            <span className="capitalize">{(selectedArtifact.status || "").replace("_", " ")}</span>
                          </span>
                          {" · "}{selectedArtifact.channel}/{selectedArtifact.kind}
                          {" · "}<span className="font-mono">{selectedArtifact.slug}</span>
                        </div>
                      </div>
                      <button
                        onClick={() => { setSelectedArtifact(null); setReviewNotes(""); setEditingBody(null); }}
                        className="text-linear-text-tertiary hover:text-linear-text"
                      >
                        <Icons.x />
                      </button>
                    </div>
                    <div className="p-4 space-y-4 flex-1 min-h-0 overflow-y-auto">
                      {(selectedArtifact.status === "blocked" || selectedArtifact.compliance?.ok === false) && (
                        <div className="rounded-lg border border-linear-error/50 bg-linear-error/10 px-3 py-2 text-xs text-linear-error">
                          Compliance gate BLOCKED this: {(selectedArtifact.compliance?.reasons || []).join("; ") || "no reason recorded"}. Fix the draft and re-run before it can be approved.
                        </div>
                      )}
                      {selectedArtifact.notes && (
                        <div className="text-xs text-linear-text-tertiary">Notes: {selectedArtifact.notes}</div>
                      )}
                      {editingBody !== null ? (
                        <div className="space-y-2">
                          <textarea
                            value={editingBody}
                            onChange={(e) => setEditingBody(e.target.value)}
                            spellCheck
                            className="w-full h-[45vh] px-3 py-2 bg-linear-bg border border-linear-border rounded-lg text-sm text-linear-text font-mono leading-relaxed resize-y focus:border-linear-accent focus:outline-none"
                          />
                          {selectedArtifact.kind === "x" && xBudget ? (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between text-xs text-linear-text-tertiary">
                                <span>Tweets are separated by a line containing only ---</span>
                                <span>
                                  hook ≤{xBudget.hook} · body ≤{xBudget.body}
                                  {xBudget.target ? ` · target ${xBudget.target[0]}–${xBudget.target[1]}` : ""}
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {splitTweets(editingBody).map((tweet, i) => {
                                  const isHook = i === 0;
                                  const cap = isHook ? xBudget.hook : xBudget.body;
                                  const over = tweet.length > cap;
                                  // The target is what body tweets aim for; the hook is
                                  // deliberately short, so it is only judged on the cap.
                                  const short =
                                    !over && !isHook && xBudget.target !== null &&
                                    tweet.length < xBudget.target[0];
                                  return (
                                    <span
                                      key={i}
                                      title={over ? `Over the ${cap} character cap — the gate will block this` : short ? `Below the ${xBudget.target![0]} character target` : undefined}
                                      className={`px-1.5 py-0.5 rounded font-mono text-[11px] border ${
                                        over
                                          ? "border-linear-error/50 text-linear-error bg-linear-error/10"
                                          : short
                                          ? "border-linear-warning/40 text-linear-warning bg-linear-warning/10"
                                          : "border-linear-border text-linear-text-secondary"
                                      }`}
                                    >
                                      {isHook ? "hook" : i + 1} {tweet.length}/{cap}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between text-xs text-linear-text-tertiary">
                              <span>Markdown</span>
                              <span>{editingBody.length} chars</span>
                            </div>
                          )}
                        </div>
                      ) : selectedArtifact.body ? (
                        <div
                          className="marketing-preview text-sm text-linear-text-secondary"
                          dangerouslySetInnerHTML={{ __html: markdownToHtml(selectedArtifact.body) }}
                        />
                      ) : (
                        <p className="text-sm text-linear-text-tertiary">No content found.</p>
                      )}
                    </div>
                    <div className="px-4 py-3 border-t border-linear-border bg-linear-bg-tertiary rounded-b-lg space-y-3 flex-shrink-0">
                      {editingBody !== null ? (
                        <>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => setEditingBody(null)}
                              disabled={isSavingEdit}
                              className="px-4 py-2 border border-linear-border text-linear-text-secondary text-sm font-medium rounded-md hover:bg-linear-bg transition-colors disabled:opacity-50"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={() => saveArtifactEdit(selectedArtifact.slug)}
                              disabled={isSavingEdit || !editingBody.trim()}
                              className="px-4 py-2 bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium rounded-md transition-colors disabled:opacity-50"
                            >
                              {isSavingEdit ? "Saving…" : "Save changes"}
                            </button>
                          </div>
                          <div className="text-xs text-linear-text-tertiary">
                            Saving re-runs the compliance gate on your edited text.
                          </div>
                        </>
                      ) : ["pending_review", "draft", "blocked"].includes(selectedArtifact.status) ? (
                        <>
                          <input
                            value={reviewNotes}
                            onChange={(e) => setReviewNotes(e.target.value)}
                            placeholder={selectedArtifact.channel === "content"
                              ? "Notes — what to change (Redraft rewrites this post with them)"
                              : "Notes — why it's rejected"}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-lg text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                          />
                          <label className="flex items-center gap-2 text-xs text-linear-text-secondary">
                            <input
                              type="checkbox"
                              checked={noteIsLesson}
                              onChange={(e) => setNoteIsLesson(e.target.checked)}
                            />
                            Apply this note to future posts too
                          </label>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => { setSelectedArtifact(null); setReviewNotes(""); setEditingBody(null); }}
                              className="px-4 py-2 border border-linear-border text-linear-text-secondary text-sm font-medium rounded-md hover:bg-linear-bg transition-colors"
                            >
                              Close
                            </button>
                            <button
                              onClick={() => setEditingBody(selectedArtifact.body || "")}
                              className="px-4 py-2 border border-linear-border text-linear-text-secondary text-sm font-medium rounded-md hover:bg-linear-bg hover:text-linear-text transition-colors"
                            >
                              Edit
                            </button>
                            <button
                              onClick={() => {
                                if (confirm("Delete this draft permanently? This cannot be undone.")) {
                                  decideArtifact(selectedArtifact.slug, "deleted");
                                }
                              }}
                              disabled={isDeciding}
                              className="px-4 py-2 border border-linear-error/30 text-linear-error/80 text-sm font-medium rounded-md hover:bg-linear-error/10 hover:text-linear-error transition-colors disabled:opacity-50"
                            >
                              {isDeciding ? "Saving…" : "Delete"}
                            </button>
                            <button
                              onClick={() => decideArtifact(selectedArtifact.slug, "rejected")}
                              disabled={isDeciding}
                              className="px-4 py-2 border border-linear-error/50 text-linear-error text-sm font-medium rounded-md hover:bg-linear-error/10 transition-colors disabled:opacity-50"
                            >
                              {isDeciding ? "Saving…" : "Reject"}
                            </button>
                            {selectedArtifact.channel === "content" && (
                              <button
                                onClick={() => decideArtifact(selectedArtifact.slug, "redraft")}
                                disabled={isDeciding}
                                title="Retire this version and rewrite the post on the next autopilot tick, using your notes"
                                className="px-4 py-2 border border-linear-warning/50 text-linear-warning text-sm font-medium rounded-md hover:bg-linear-warning/10 transition-colors disabled:opacity-50"
                              >
                                {isDeciding ? "Saving…" : "Redraft"}
                              </button>
                            )}
                            <button
                              onClick={() => decideArtifact(selectedArtifact.slug, "approved")}
                              disabled={isDeciding || selectedArtifact.status === "blocked" || selectedArtifact.compliance?.ok === false}
                              className="px-4 py-2 bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium rounded-md transition-colors disabled:opacity-50"
                            >
                              {isDeciding ? "Saving…" : "Approve"}
                            </button>
                          </div>
                          <div className="text-xs text-linear-text-tertiary">
                            Approving clears it for publishing on the next autopilot tick. Nothing publishes without approval.
                          </div>
                        </>
                      ) : selectedArtifact.status === "approved" ? (
                        <>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => { setSelectedArtifact(null); setReviewNotes(""); setEditingBody(null); }}
                              className="px-4 py-2 border border-linear-border text-linear-text-secondary text-sm font-medium rounded-md hover:bg-linear-bg transition-colors"
                            >
                              Close
                            </button>
                            <button
                              onClick={() => decideArtifact(selectedArtifact.slug, "unapproved")}
                              disabled={isDeciding || isUploading}
                              className="px-4 py-2 border border-linear-warning/50 text-linear-warning text-sm font-medium rounded-md hover:bg-linear-warning/10 transition-colors disabled:opacity-50"
                            >
                              {isDeciding ? "Saving…" : "Unapprove"}
                            </button>
                            {selectedArtifact.channel === "content" && (
                              <button
                                onClick={() => uploadArtifact(selectedArtifact.slug)}
                                disabled={isDeciding || isUploading}
                                title="Push to WordPress as a draft right now (same as the 1pm cron: generates the feature image, marks it published)"
                                className="px-4 py-2 bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium rounded-md transition-colors disabled:opacity-50"
                              >
                                {isUploading ? "Uploading…" : "Upload"}
                              </button>
                            )}
                          </div>
                          <div className="text-xs text-linear-text-tertiary">
                            Upload pushes it to WordPress as a draft right now — no waiting for the 1pm cron. Unapprove moves it back to pending review.
                          </div>
                        </>
                      ) : (
                        <button
                          onClick={() => { setSelectedArtifact(null); setReviewNotes(""); setEditingBody(null); }}
                          className="px-4 py-2 border border-linear-border text-linear-text-secondary text-sm font-medium rounded-md hover:bg-linear-bg transition-colors"
                        >
                          Close
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activePanel === "reminders" && (
            <div className="animate-fadeIn space-y-4">
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-medium text-linear-text">Quick Reminders</h3>
                  <button
                    onClick={() => fetchReminders(false)}
                    className="px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg text-xs text-linear-text-secondary"
                  >
                    Refresh
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    value={newReminderText}
                    onChange={(e) => setNewReminderText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addReminder();
                      }
                    }}
                    placeholder="Write a thought or to-do..."
                    className="flex-1 px-3 py-2 rounded-md bg-linear-bg border border-linear-border text-sm text-linear-text placeholder:text-linear-text-tertiary focus:border-linear-accent focus:outline-none"
                  />
                  <button
                    onClick={addReminder}
                    className="px-3 py-2 rounded-md bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium"
                  >
                    Add
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {([
                    ["all", "All"],
                    ["open", "Open"],
                    ["done", "Done"],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      onClick={() => setReminderFilter(value)}
                      className={`px-2.5 py-1 rounded-md text-xs border transition-colors ${
                        reminderFilter === value
                          ? "border-linear-accent text-linear-text bg-linear-accent/10"
                          : "border-linear-border text-linear-text-secondary hover:bg-linear-bg"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {reminderError && (
                  <div className="text-xs text-red-400">{reminderError}</div>
                )}
              </div>

              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                {isLoadingReminders ? (
                  <div className="px-4 py-8 text-sm text-linear-text-tertiary text-center">Loading reminders...</div>
                ) : filteredReminders.length === 0 ? (
                  <div className="px-4 py-8 text-sm text-linear-text-tertiary text-center">No reminders yet.</div>
                ) : (
                  <div className="divide-y divide-linear-border">
                    {filteredReminders.map((item) => (
                      <div key={item.id} className="px-4 py-3 flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={item.done}
                          onChange={(e) => updateReminder(item.id, { done: e.target.checked })}
                          className="mt-1 h-4 w-4 rounded border-linear-border bg-linear-bg text-linear-accent focus:ring-linear-accent"
                        />

                        <div className="flex-1 min-w-0">
                          {editingReminderId === item.id ? (
                            <input
                              value={editingReminderText}
                              onChange={(e) => setEditingReminderText(e.target.value)}
                              onBlur={async () => {
                                const text = editingReminderText.trim();
                                if (text && text !== item.text) {
                                  await updateReminder(item.id, { text });
                                }
                                setEditingReminderId(null);
                                setEditingReminderText("");
                              }}
                              onKeyDown={async (e) => {
                                if (e.key === "Enter") {
                                  const text = editingReminderText.trim();
                                  if (text && text !== item.text) {
                                    await updateReminder(item.id, { text });
                                  }
                                  setEditingReminderId(null);
                                  setEditingReminderText("");
                                }
                                if (e.key === "Escape") {
                                  setEditingReminderId(null);
                                  setEditingReminderText("");
                                }
                              }}
                              autoFocus
                              className="w-full px-2 py-1 rounded-md bg-linear-bg border border-linear-border text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                            />
                          ) : (
                            <button
                              onClick={() => {
                                setEditingReminderId(item.id);
                                setEditingReminderText(item.text);
                              }}
                              className={`text-left text-sm ${item.done ? "text-linear-text-tertiary line-through" : "text-linear-text"}`}
                            >
                              {item.text}
                            </button>
                          )}
                          <div className="text-xs text-linear-text-tertiary mt-1">
                            {new Date(item.createdAt).toLocaleString()}
                          </div>
                        </div>

                        <button
                          onClick={() => deleteReminder(item.id)}
                          className="text-linear-text-tertiary hover:text-linear-error"
                          title="Delete reminder"
                        >
                          <Icons.trash />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activePanel === "contentIdeas" && (
            <div className="animate-fadeIn space-y-4">
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">Content Ideas</h2>
                    <p className="text-sm text-linear-text-secondary">
                      Ideas you provide for the kevteaches marketing engine to turn into content.
                    </p>
                  </div>
                  <button
                    onClick={openNewContentIdeaModal}
                    className="px-4 py-2 bg-linear-accent text-white rounded-md text-sm font-medium hover:bg-linear-accent/90 transition-colors"
                  >
                    + New Idea
                  </button>
                </div>

                {isLoadingContentIdeas ? (
                  <div className="py-8 text-center text-linear-text-secondary">
                    Loading content ideas...
                  </div>
                ) : contentIdeas.length === 0 ? (
                  <div className="py-8 text-center text-linear-text-secondary">
                    No content ideas yet. Add one above to get started!
                  </div>
                ) : (
                  <div className="space-y-3">
                    {contentIdeas.map((idea) => (
                      <div
                        key={idea.id}
                        className={`p-3 rounded-md border transition-colors ${
                          idea.consumed
                            ? "border-linear-border bg-linear-bg-tertiary/30 opacity-60"
                            : "border-linear-border bg-linear-bg-tertiary"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex-1">
                            <div className="flex items-center gap-2">
                              <h3 className={`font-medium ${idea.consumed ? "line-through" : ""}`}>
                                {idea.title}
                              </h3>
                              {idea.consumed && (
                                <span className="text-xs px-2 py-0.5 bg-linear-accent/10 text-linear-accent rounded-full">
                                  Used
                                </span>
                              )}
                            </div>
                            {idea.body && (
                              <p className="text-sm text-linear-text-secondary mt-1 line-clamp-2">
                                {idea.body}
                              </p>
                            )}
                            {idea.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-2">
                                {idea.tags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="text-xs px-2 py-0.5 bg-linear-bg-tertiary/50 rounded"
                                  >
                                    #{tag}
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className="text-xs text-linear-text-tertiary mt-2">
                              Added {new Date(idea.createdAt).toLocaleDateString()}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            {!idea.consumed && (
                              <button
                                onClick={() => markContentIdeaConsumed(idea)}
                                title="Mark as consumed by the engine"
                                className="p-1 text-linear-text-secondary hover:text-linear-text rounded hover:bg-linear-bg-tertiary"
                              >
                                ✓
                              </button>
                            )}
                            <button
                              onClick={() => deleteContentIdea(idea.id)}
                              title="Delete"
                              className="p-1 text-linear-text-secondary hover:text-red-500 rounded hover:bg-linear-bg-tertiary"
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {showContentIdeaModal && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
                  onMouseDown={(e) => { if (e.target === e.currentTarget) closeContentIdeaModal(); }}
                >
                  <div
                    className="bg-linear-bg-secondary rounded-lg shadow-xl w-full max-w-lg border border-linear-border"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="p-4 border-b border-linear-border">
                      <h3 className="text-lg font-semibold">New Content Idea</h3>
                      <p className="text-sm text-linear-text-secondary">
                        Describe the content you'd like the marketing engine to create.
                      </p>
                    </div>
                    <div className="p-4 space-y-3">
                      <div>
                        <label className="block text-sm font-medium mb-1">Title</label>
                        <input
                          type="text"
                          value={newContentIdeaTitle}
                          onChange={(e) => setNewContentIdeaTitle(e.target.value)}
                          className="w-full px-3 py-2 rounded-md border border-linear-border bg-linear-bg-tertiary text-sm"
                          placeholder="e.g. How to automate LinkedIn posting with Make.com"
                          autoFocus
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1">Details</label>
                        <textarea
                          value={newContentIdeaBody}
                          onChange={(e) => setNewContentIdeaBody(e.target.value)}
                          className="w-full px-3 py-2 rounded-md border border-linear-border bg-linear-bg-tertiary text-sm"
                          placeholder="What should the content cover? Why does it matter?"
                          rows={3}
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1">Tags</label>
                        <input
                          type="text"
                          value={newContentIdeaTags}
                          onChange={(e) => setNewContentIdeaTags(e.target.value)}
                          className="w-full px-3 py-2 rounded-md border border-linear-border bg-linear-bg-tertiary text-sm"
                          placeholder="e.g. linkedin, automation, social-media"
                        />
                      </div>
                    </div>
                    <div className="p-4 border-t border-linear-border flex justify-end gap-2">
                      <button
                        onClick={closeContentIdeaModal}
                        className="px-4 py-2 text-sm text-linear-text-secondary hover:bg-linear-bg-tertiary rounded-md transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={quickCaptureContentIdea}
                        disabled={!newContentIdeaTitle.trim()}
                        className="px-4 py-2 text-sm bg-linear-accent text-white rounded-md hover:bg-linear-accent/90 disabled:opacity-50 transition-colors"
                      >
                        Save Idea
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* My Stories — Kev's real stories; Mark and Rich may only tell first-person stories from here */}
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">My Stories</h2>
                    <p className="text-sm text-linear-text-secondary">
                      Real things that happened to you. Mark and Rich only tell first-person stories from this list.
                    </p>
                  </div>
                  <button
                    onClick={() => openStoryModal()}
                    className="px-4 py-2 bg-linear-accent text-white rounded-md text-sm font-medium hover:bg-linear-accent/90 transition-colors"
                  >
                    + New Story
                  </button>
                </div>

                {isLoadingStories && stories.length === 0 ? (
                  <div className="py-8 text-center text-linear-text-secondary">Loading stories...</div>
                ) : stories.length === 0 ? (
                  <div className="py-8 text-center text-linear-text-secondary">
                    No stories yet. Add a real teaching moment, a client win, or a mistake you learned from.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {stories.map((story) => {
                      const expanded = expandedStoryId === story.id;
                      return (
                        <div key={story.id} className="p-3 rounded-md border border-linear-border bg-linear-bg-tertiary">
                          <div className="flex items-start justify-between gap-3">
                            <button
                              onClick={() => setExpandedStoryId(expanded ? null : story.id)}
                              className="flex-1 min-w-0 text-left"
                              title={expanded ? "Collapse" : "Show the whole story"}
                            >
                              <h3 className="font-medium">{story.title}</h3>
                              {story.when && (
                                <div className="text-xs text-linear-text-tertiary mt-0.5">{story.when}</div>
                              )}
                              <p className={`text-sm text-linear-text-secondary mt-1 whitespace-pre-wrap ${expanded ? "" : "line-clamp-2"}`}>
                                {story.story}
                              </p>
                              {expanded && story.lesson && (
                                <p className="text-sm mt-2">
                                  <span className="text-linear-text-tertiary">What I'd tell someone now: </span>
                                  {story.lesson}
                                </p>
                              )}
                              <div className="text-xs text-linear-text-tertiary mt-2">
                                {story.canNameOrg ? "OK to name the organization" : "Don't name the organization"}
                              </div>
                            </button>
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => openStoryModal(story)}
                                title="Edit"
                                className="p-1 text-linear-text-secondary hover:text-linear-text rounded hover:bg-linear-bg-tertiary"
                              >
                                ✎
                              </button>
                              <button
                                onClick={() => deleteStory(story)}
                                title="Delete"
                                className="p-1 text-linear-text-secondary hover:text-red-500 rounded hover:bg-linear-bg-tertiary"
                              >
                                ✕
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {storyModalOpen && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
                  onMouseDown={(e) => { if (e.target === e.currentTarget) closeStoryModal(); }}
                >
                  <div
                    className="bg-linear-bg-secondary rounded-lg shadow-xl w-full max-w-lg border border-linear-border max-h-[90vh] overflow-y-auto"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="p-4 border-b border-linear-border">
                      <h3 className="text-lg font-semibold">{editingStoryId ? "Edit Story" : "New Story"}</h3>
                      <p className="text-sm text-linear-text-secondary">
                        Only things that really happened. Mark and Rich use these details as written and never add to them.
                      </p>
                    </div>
                    <div className="p-4 space-y-3">
                      <div>
                        <label htmlFor="story-title" className="block text-sm font-medium mb-1">Title</label>
                        <input
                          id="story-title"
                          type="text"
                          value={storyForm.title}
                          onChange={(e) => setStoryForm({ ...storyForm, title: e.target.value })}
                          className="w-full px-3 py-2 rounded-md border border-linear-border bg-linear-bg-tertiary text-sm"
                          placeholder="e.g. The Copilot demo that froze in front of 200 people"
                          autoFocus
                        />
                      </div>
                      <div>
                        <label htmlFor="story-when" className="block text-sm font-medium mb-1">When / where</label>
                        <input
                          id="story-when"
                          type="text"
                          value={storyForm.when}
                          onChange={(e) => setStoryForm({ ...storyForm, when: e.target.value })}
                          className="w-full px-3 py-2 rounded-md border border-linear-border bg-linear-bg-tertiary text-sm"
                          placeholder="e.g. Spring 2025, agency AI training"
                        />
                      </div>
                      <div>
                        <label htmlFor="story-body" className="block text-sm font-medium mb-1">What happened</label>
                        <textarea
                          id="story-body"
                          value={storyForm.story}
                          onChange={(e) => setStoryForm({ ...storyForm, story: e.target.value })}
                          className="w-full px-3 py-2 rounded-md border border-linear-border bg-linear-bg-tertiary text-sm"
                          placeholder="A few sentences: who, what you tried, what went wrong or surprised you, rough numbers if you know them."
                          rows={6}
                        />
                      </div>
                      <div>
                        <label htmlFor="story-lesson" className="block text-sm font-medium mb-1">What you'd tell someone now</label>
                        <textarea
                          id="story-lesson"
                          value={storyForm.lesson}
                          onChange={(e) => setStoryForm({ ...storyForm, lesson: e.target.value })}
                          className="w-full px-3 py-2 rounded-md border border-linear-border bg-linear-bg-tertiary text-sm"
                          placeholder="The takeaway, in your words (optional)"
                          rows={2}
                        />
                      </div>
                      <label htmlFor="story-name-org" className="flex items-center gap-2 text-sm">
                        <input
                          id="story-name-org"
                          type="checkbox"
                          checked={storyForm.canNameOrg}
                          onChange={(e) => setStoryForm({ ...storyForm, canNameOrg: e.target.checked })}
                        />
                        OK to name the organization or people involved
                      </label>
                      {storyError && <p className="text-sm text-red-500">{storyError}</p>}
                    </div>
                    <div className="p-4 border-t border-linear-border flex justify-end gap-2">
                      <button
                        onClick={closeStoryModal}
                        className="px-4 py-2 text-sm text-linear-text-secondary hover:bg-linear-bg-tertiary rounded-md transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={saveStory}
                        disabled={isSavingStory || !storyForm.title.trim() || !storyForm.story.trim()}
                        className="px-4 py-2 text-sm bg-linear-accent text-white rounded-md hover:bg-linear-accent/90 disabled:opacity-50 transition-colors"
                      >
                        {isSavingStory ? "Saving..." : editingStoryId ? "Save Changes" : "Save Story"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Current Topics — the marketing engine's self-replenishing content calendar */}
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">Current Topics</h2>
                    <p className="text-sm text-linear-text-secondary">
                      The kevteaches marketing engine's topic plan. Planned topics are drafted next.
                    </p>
                  </div>
                  <button
                    onClick={fetchEngineTopics}
                    className="px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg text-xs text-linear-text-secondary hover:text-linear-text transition-colors"
                  >
                    Refresh
                  </button>
                </div>

                {isLoadingEngineTopics ? (
                  <div className="py-8 text-center text-linear-text-secondary">
                    Loading current topics...
                  </div>
                ) : engineTopics.length === 0 ? (
                  <div className="py-8 text-center text-linear-text-secondary">
                    No topics in the engine's plan yet.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {engineTopics.map((topic) => (
                      <div
                        key={topic.id}
                        className="p-3 rounded-md border border-linear-border bg-linear-bg-tertiary flex items-start justify-between gap-3"
                      >
                        <div className="flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-medium">{topic.title}</h3>
                            <span
                              className={`text-xs px-2 py-0.5 rounded-full ${
                                topic.status === "planned"
                                  ? "bg-linear-accent/10 text-linear-accent"
                                  : topic.status === "published"
                                  ? "bg-green-500/10 text-green-400"
                                  : "bg-linear-bg-tertiary/50 text-linear-text-tertiary"
                              }`}
                            >
                              {topic.status}
                            </span>
                          </div>
                          {topic.keyword && (
                            <div className="text-xs text-linear-text-tertiary mt-1">
                              Keyword: <span className="text-linear-text-secondary">{topic.keyword}</span>
                              {topic.intent && <span> · {topic.intent}</span>}
                            </div>
                          )}
                        </div>
                        <div className="flex flex-col gap-1.5 shrink-0">
                          <button
                            onClick={() => openEditTopic(topic)}
                            className="px-2.5 py-1 rounded-md border border-linear-border bg-linear-bg text-xs text-linear-text-secondary hover:text-linear-text transition-colors"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => deleteTopic(topic)}
                            className="px-2.5 py-1 rounded-md border border-linear-border bg-linear-bg text-xs text-red-400/80 hover:text-red-400 hover:border-red-400/30 transition-colors"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {editingTopic && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditingTopic(null); }}>
                  <div className="w-full max-w-lg rounded-lg border border-linear-border bg-linear-bg-secondary shadow-xl" onClick={(e) => e.stopPropagation()}>
                    <div className="p-4 border-b border-linear-border">
                      <h3 className="font-semibold">Edit Topic</h3>
                      <p className="text-xs text-linear-text-tertiary mt-0.5">
                        slug: <span className="font-mono">{editingTopic.slug}</span> (immutable — referenced by drafts)
                      </p>
                    </div>
                    <div className="p-4 space-y-3">
                      <div>
                        <label className="text-xs text-linear-text-tertiary block mb-1">Title</label>
                        <input
                          value={topicForm.title}
                          onChange={(e) => setTopicForm({ ...topicForm, title: e.target.value })}
                          className="w-full px-3 py-2 rounded-md bg-linear-bg border border-linear-border text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-linear-text-tertiary block mb-1">Keyword</label>
                        <input
                          value={topicForm.keyword}
                          onChange={(e) => setTopicForm({ ...topicForm, keyword: e.target.value })}
                          placeholder="SEO keyword the engine drafts against"
                          className="w-full px-3 py-2 rounded-md bg-linear-bg border border-linear-border text-sm text-linear-text placeholder:text-linear-text-tertiary focus:border-linear-accent focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-linear-text-tertiary block mb-1">Status</label>
                        <select
                          value={topicForm.status}
                          onChange={(e) => setTopicForm({ ...topicForm, status: e.target.value })}
                          className="w-full px-3 py-2 rounded-md bg-linear-bg border border-linear-border text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                        >
                          {["planned", "drafted", "published", "skipped"].map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                        <p className="text-xs text-linear-text-tertiary mt-1">
                          Only <span className="text-linear-text-secondary">planned</span> topics get drafted. Set skipped to retire a topic without deleting it.
                        </p>
                      </div>
                      <div>
                        <label className="text-xs text-linear-text-tertiary block mb-1">Notes</label>
                        <textarea
                          rows={2}
                          value={topicForm.notes}
                          onChange={(e) => setTopicForm({ ...topicForm, notes: e.target.value })}
                          className="w-full px-3 py-2 rounded-md bg-linear-bg border border-linear-border text-sm text-linear-text focus:border-linear-accent focus:outline-none resize-none"
                        />
                      </div>
                    </div>
                    <div className="p-4 border-t border-linear-border flex justify-end gap-2">
                      <button
                        onClick={() => setEditingTopic(null)}
                        className="px-4 py-2 text-sm text-linear-text-secondary hover:bg-linear-bg-tertiary rounded-md transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={saveTopicEdit}
                        disabled={!topicForm.title.trim() || isSavingTopic}
                        className="px-4 py-2 text-sm bg-linear-accent text-white rounded-md hover:bg-linear-accent/90 disabled:opacity-50 transition-colors"
                      >
                        {isSavingTopic ? "Saving..." : "Save Changes"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activePanel === "ideas" && (
            <div className="animate-fadeIn space-y-4">
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-medium text-linear-text">Idea Vault</h3>
                    <div className="text-xs text-linear-text-tertiary">Capture now, expand later. {ideas.length} total ideas.</div>
                  </div>
                  <button
                    onClick={fetchIdeas}
                    className="px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg text-xs text-linear-text-secondary"
                  >
                    Refresh
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={quickIdeaTitle}
                    onChange={(e) => setQuickIdeaTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        quickCaptureIdea();
                      }
                    }}
                    placeholder="Quick capture: one-line idea title..."
                    className="flex-1 px-3 py-2 rounded-md bg-linear-bg border border-linear-border text-sm text-linear-text placeholder:text-linear-text-tertiary focus:border-linear-accent focus:outline-none"
                  />
                  <button
                    onClick={quickCaptureIdea}
                    className="px-3 py-2 rounded-md bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium"
                  >
                    Capture
                  </button>
                  <button
                    onClick={openNewIdeaModal}
                    className="px-3 py-2 rounded-md border border-linear-border bg-linear-bg text-sm text-linear-text-secondary hover:bg-linear-bg-tertiary"
                  >
                    Full editor
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => setIdeaFilter("all")}
                    className={`px-2.5 py-1 rounded-md text-xs border transition-colors ${
                      ideaFilter === "all"
                        ? "border-linear-accent text-linear-text bg-linear-accent/10"
                        : "border-linear-border text-linear-text-secondary hover:bg-linear-bg"
                    }`}
                  >
                    All ({ideas.length})
                  </button>
                  {ideaStatuses.map((status) => {
                    const count = ideas.filter((idea) => idea.status === status).length;
                    return (
                      <button
                        key={status}
                        onClick={() => setIdeaFilter(status)}
                        className={`px-2.5 py-1 rounded-md text-xs border transition-colors ${
                          ideaFilter === status
                            ? "border-linear-accent text-linear-text bg-linear-accent/10"
                            : "border-linear-border text-linear-text-secondary hover:bg-linear-bg"
                        }`}
                      >
                        {ideaStatusLabels[status]} ({count})
                      </button>
                    );
                  })}
                  <button
                    onClick={() => setIdeaFilter("due")}
                    className={`px-2.5 py-1 rounded-md text-xs border transition-colors ${
                      ideaFilter === "due"
                        ? "border-red-400/60 text-red-300 bg-red-500/10"
                        : "border-linear-border text-linear-text-secondary hover:bg-linear-bg"
                    }`}
                  >
                    Due ({ideas.filter((idea) => isIdeaOverdue(idea)).length})
                  </button>
                </div>

                {ideaError && (
                  <div className="text-xs text-red-400">{ideaError}</div>
                )}
              </div>

              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                {/* Placeholder only on first load: background refreshes keep the list on screen. */}
                {isLoadingIdeas && ideas.length === 0 ? (
                  <div className="px-4 py-8 text-sm text-linear-text-tertiary text-center">Loading ideas...</div>
                ) : ideasView.length === 0 ? (
                  <div className="px-4 py-8 text-sm text-linear-text-tertiary text-center">No ideas found. Capture one above.</div>
                ) : (
                  <div className="divide-y divide-linear-border">
                    {ideasView.map((idea) => {
                      const preview = idea.body || idea.whyItMatters || idea.nextStep || "No details yet";
                      const overdue = isIdeaOverdue(idea);
                      return (
                        <div
                          key={idea.id}
                          className={`px-4 py-3 flex items-start justify-between gap-3 ${overdue ? "bg-red-500/5" : ""}`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 mb-1">
                              <button
                                onClick={() => openIdeaEditor(idea)}
                                className="text-left text-sm font-medium text-linear-text hover:text-linear-accent truncate"
                              >
                                {idea.pinned ? "★ " : ""}{idea.title}
                              </button>
                              <span className="text-[10px] px-1.5 py-0.5 rounded border border-linear-border text-linear-text-tertiary">
                                {ideaStatusLabels[idea.status]}
                              </span>
                              {overdue && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded border border-red-500/40 text-red-300 bg-red-500/10">Overdue</span>
                              )}
                            </div>

                            <p className="text-xs text-linear-text-secondary line-clamp-2">{preview}</p>

                            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-linear-text-tertiary">
                              {idea.tags.length > 0 && (
                                <span>#{idea.tags.join(" #")}</span>
                              )}
                              {idea.revisitAt && (
                                <span>Revisit: {idea.revisitAt.length === 10 ? parseLocalDate(idea.revisitAt).toLocaleDateString() : new Date(idea.revisitAt).toLocaleDateString()}</span>
                              )}
                              {idea.attachments && idea.attachments.length > 0 && (
                                <span>📎 {idea.attachments.length}</span>
                              )}
                              <span>Updated {new Date(idea.updatedAt).toLocaleString()}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 flex-shrink-0">
                            <button
                              onClick={() => openIdeaEditor(idea)}
                              className="px-2.5 py-1 rounded-md border border-linear-border text-xs text-linear-text-secondary hover:bg-linear-bg-tertiary"
                            >
                              Open
                            </button>
                            <button
                              onClick={async () => {
                                await convertIdeaToTask(idea);
                                await fetchIdeas();
                              }}
                              className="px-2.5 py-1 rounded-md border border-linear-accent/40 text-xs text-linear-accent hover:bg-linear-accent/10"
                            >
                              To Task
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {showIdeaModal && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
                  onMouseDown={(e) => { if (e.target === e.currentTarget) closeIdeaModal(); }}
                >
                  <div className="w-full max-w-2xl rounded-lg border border-linear-border bg-linear-bg-secondary shadow-linear-lg" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border">
                      <div>
                        <h4 className="text-sm font-medium text-linear-text">{editingIdea ? "Edit Idea" : "New Idea"}</h4>
                        <div className="text-xs text-linear-text-tertiary">Capture details now or expand later.</div>
                      </div>
                      <button onClick={closeIdeaModal} className="text-linear-text-tertiary hover:text-linear-text">
                        <Icons.x />
                      </button>
                    </div>

                    <div className="p-4 grid grid-cols-1 gap-3 max-h-[70vh] overflow-y-auto">
                      <input
                        value={ideaForm.title}
                        onChange={(e) => setIdeaForm((prev) => ({ ...prev, title: e.target.value }))}
                        placeholder="Idea title"
                        className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                        autoFocus
                      />

                      <textarea
                        value={ideaForm.body}
                        onChange={(e) => setIdeaForm((prev) => ({ ...prev, body: e.target.value }))}
                        placeholder="Raw idea dump"
                        className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text min-h-[120px]"
                      />

                      <textarea
                        value={ideaForm.whyItMatters}
                        onChange={(e) => setIdeaForm((prev) => ({ ...prev, whyItMatters: e.target.value }))}
                        placeholder="Why this matters (optional)"
                        className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text min-h-[80px]"
                      />

                      <textarea
                        value={ideaForm.nextStep}
                        onChange={(e) => setIdeaForm((prev) => ({ ...prev, nextStep: e.target.value }))}
                        placeholder="Next tiny step"
                        className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text min-h-[80px]"
                      />

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary mb-1">Status</label>
                          <select
                            value={ideaForm.status}
                            onChange={(e) => setIdeaForm((prev) => ({ ...prev, status: e.target.value as IdeaStatus }))}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                          >
                            {ideaStatuses.map((status) => (
                              <option key={status} value={status}>{ideaStatusLabels[status]}</option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary mb-1">Revisit</label>
                          <input
                            type="date"
                            value={ideaForm.revisitAt}
                            onChange={(e) => setIdeaForm((prev) => ({ ...prev, revisitAt: e.target.value }))}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                          />
                        </div>

                        <label className="flex items-end gap-2 text-sm text-linear-text-secondary">
                          <input
                            type="checkbox"
                            checked={ideaForm.pinned}
                            onChange={(e) => setIdeaForm((prev) => ({ ...prev, pinned: e.target.checked }))}
                          />
                          Pinned
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => setIdeaRevisitPreset("tomorrow")}
                          className="px-2.5 py-1 rounded-md border border-linear-border text-xs text-linear-text-secondary hover:bg-linear-bg"
                        >
                          Tomorrow
                        </button>
                        <button
                          onClick={() => setIdeaRevisitPreset("weekend")}
                          className="px-2.5 py-1 rounded-md border border-linear-border text-xs text-linear-text-secondary hover:bg-linear-bg"
                        >
                          This weekend
                        </button>
                        <button
                          onClick={() => setIdeaRevisitPreset("next-week")}
                          className="px-2.5 py-1 rounded-md border border-linear-border text-xs text-linear-text-secondary hover:bg-linear-bg"
                        >
                          Next week
                        </button>
                        <button
                          onClick={() => setIdeaRevisitPreset("someday")}
                          className="px-2.5 py-1 rounded-md border border-linear-border text-xs text-linear-text-secondary hover:bg-linear-bg"
                        >
                          Someday
                        </button>
                      </div>

                      <input
                        value={ideaForm.tagsText}
                        onChange={(e) => setIdeaForm((prev) => ({ ...prev, tagsText: e.target.value }))}
                        placeholder="Tags (comma separated)"
                        className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                      />

                      {ideaModalError && (
                        <div className="text-xs text-red-400">{ideaModalError}</div>
                      )}

                      {editingIdea && (
                        <div className="text-[11px] text-linear-text-tertiary">
                          Created {new Date(editingIdea.createdAt).toLocaleString()} · Updated {new Date(editingIdea.updatedAt).toLocaleString()}
                        </div>
                      )}

                      {editingIdea ? (
                        <div className="border-t border-linear-border pt-3">
                          {renderAttachments("ideas", editingIdea.id, editingIdea.attachments)}
                        </div>
                      ) : (
                        <div className="border-t border-linear-border pt-3">
                          <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-2">
                            Attachments
                          </div>
                          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-linear-border bg-linear-bg text-xs text-linear-text-secondary hover:bg-linear-bg-tertiary cursor-pointer">
                            <span>📎</span> Attach files
                            <input
                              type="file"
                              multiple
                              className="hidden"
                              onChange={(e) => {
                                const picked = Array.from(e.target.files || []);
                                setPendingIdeaFiles((prev) => [...prev, ...picked]);
                                e.target.value = "";
                              }}
                            />
                          </label>
                          {pendingIdeaFiles.length > 0 && (
                            <div className="mt-2 space-y-1.5">
                              {pendingIdeaFiles.map((f, i) => (
                                <div key={i} className="flex items-center justify-between gap-2 text-xs text-linear-text-secondary bg-linear-bg border border-linear-border rounded-md px-2.5 py-1.5">
                                  <span className="truncate">{f.name}</span>
                                  <button
                                    onClick={() => setPendingIdeaFiles((prev) => prev.filter((_, j) => j !== i))}
                                    className="text-red-400 hover:text-red-300 shrink-0"
                                  >
                                    Remove
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-linear-border bg-linear-bg-tertiary rounded-b-lg">
                      <div className="flex items-center gap-2">
                        {editingIdea && (
                          <>
                            <button
                              onClick={() => deleteIdea(editingIdea.id)}
                              className="px-3 py-1.5 text-xs rounded-md border border-red-500/40 text-red-400 hover:bg-red-500/10"
                            >
                              Delete
                            </button>
                            <button
                              onClick={async () => {
                                await convertIdeaToTask(editingIdea);
                                closeIdeaModal();
                              }}
                              className="px-3 py-1.5 text-xs rounded-md border border-linear-accent/40 text-linear-accent hover:bg-linear-accent/10"
                            >
                              Convert to task
                            </button>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={closeIdeaModal}
                          className="px-3 py-1.5 text-sm text-linear-text-secondary hover:text-linear-text"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={saveIdea}
                          className="px-3 py-1.5 bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium rounded-md"
                        >
                          Save idea
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activePanel === "memory" && (
            <div className="animate-fadeIn space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium text-linear-text">Memory Files</h3>
                <button
                  onClick={fetchMemoryFiles}
                  className="px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary"
                >
                  Refresh
                </button>
              </div>

              {/* Context Files */}
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                <div className="px-4 py-2 border-b border-linear-border text-xs font-medium text-linear-text-secondary">Context Files</div>
                <div className="divide-y divide-linear-border">
                  {memoryFiles.filter(f => f.type === "context").map((file) => (
                    <div
                      key={file.path}
                      onClick={() => setSelectedMemoryFile(file)}
                      className="px-4 py-3 hover:bg-linear-bg-hover cursor-pointer flex items-center justify-between"
                    >
                      <span className="text-sm text-linear-text">{file.name}</span>
                      <span className="text-xs text-linear-text-tertiary">{file.path.split('/').slice(-2, -1)[0]}/</span>
                    </div>
                  ))}
                  {memoryFiles.filter(f => f.type === "context").length === 0 && (
                    <div className="px-4 py-8 text-center text-sm text-linear-text-tertiary">No context files found</div>
                  )}
                </div>
              </div>

              {/* Daily Logs */}
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                <div className="px-4 py-2 border-b border-linear-border text-xs font-medium text-linear-text-secondary">Daily Logs</div>
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-linear-border bg-linear-bg-tertiary">
                      <th
                        onClick={() => setMemorySort(s => ({ col: "date", dir: s.col === "date" && s.dir === "desc" ? "asc" : "desc" }))}
                        className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider cursor-pointer hover:text-linear-text select-none"
                      >
                        <span className="inline-flex items-center gap-1">Date {memorySort.col === "date" && (memorySort.dir === "asc" ? <Icons.sortAsc /> : <Icons.sortDesc />)}</span>
                      </th>
                      <th
                        onClick={() => setMemorySort(s => ({ col: "name", dir: s.col === "name" && s.dir === "asc" ? "desc" : "asc" }))}
                        className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider cursor-pointer hover:text-linear-text select-none"
                      >
                        <span className="inline-flex items-center gap-1">File {memorySort.col === "name" && (memorySort.dir === "asc" ? <Icons.sortAsc /> : <Icons.sortDesc />)}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {memoryFiles
                      .filter(f => f.type === "daily")
                      .filter(f => matchesSearch(f.name) || matchesSearch(f.date || ""))
                      .sort((a, b) => {
                        const dir = memorySort.dir === "asc" ? 1 : -1;
                        if (memorySort.col === "name") return a.name.localeCompare(b.name) * dir;
                        return ((a.date || "") > (b.date || "") ? 1 : -1) * dir;
                      })
                      .map((file) => (
                        <tr
                          key={file.path}
                          onClick={() => setSelectedMemoryFile(file)}
                          className="border-b border-linear-border last:border-0 hover:bg-linear-bg-hover cursor-pointer"
                        >
                          <td className="px-4 py-3 text-sm text-linear-text">{file.date || "—"}</td>
                          <td className="px-4 py-3 text-sm text-linear-text-secondary">{file.name}</td>
                        </tr>
                      ))}
                    {memoryFiles.filter(f => f.type === "daily").length === 0 && (
                      <tr>
                        <td colSpan={2} className="px-4 py-8 text-center text-sm text-linear-text-tertiary">No daily logs found</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Memory File Detail Modal */}
              {selectedMemoryFile && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
                  onMouseDown={(e) => { if (e.target === e.currentTarget) { setSelectedMemoryFile(null); setEditingMemoryText(null); } }}
                >
                  <div className="w-full max-w-4xl rounded-lg border border-linear-border bg-linear-bg-secondary shadow-lg max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border flex-shrink-0">
                      <div>
                        <div className="text-sm font-medium text-linear-text">{selectedMemoryFile.name}</div>
                        <div className="text-xs text-linear-text-tertiary">{selectedMemoryFile.path}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        {editingMemoryText === null ? (
                          <button
                            onClick={() => setEditingMemoryText(selectedMemoryFile.text || "")}
                            className="px-3 py-1.5 border border-linear-border text-linear-text-secondary text-xs font-medium rounded-md hover:bg-linear-bg-tertiary transition-colors"
                          >
                            Edit
                          </button>
                        ) : (
                          <>
                            <button
                              onClick={() => setEditingMemoryText(null)}
                              className="px-3 py-1.5 border border-linear-border text-linear-text-secondary text-xs font-medium rounded-md hover:bg-linear-bg-tertiary transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={saveMemoryFile}
                              disabled={isSavingMemory}
                              className="px-3 py-1.5 bg-linear-accent hover:bg-linear-accent-hover text-white text-xs font-medium rounded-md transition-colors disabled:opacity-50"
                            >
                              {isSavingMemory ? "Saving…" : "Save"}
                            </button>
                          </>
                        )}
                        <button
                          onClick={() => { setSelectedMemoryFile(null); setEditingMemoryText(null); }}
                          className="text-linear-text-tertiary hover:text-linear-text"
                        >
                          <Icons.x />
                        </button>
                      </div>
                    </div>
                    <div className="p-4 overflow-y-auto flex-1">
                      {editingMemoryText === null ? (
                        <pre className="whitespace-pre-wrap text-sm text-linear-text-secondary font-mono">
                          {selectedMemoryFile.text || "Loading..."}
                        </pre>
                      ) : (
                        <textarea
                          value={editingMemoryText}
                          onChange={(e) => setEditingMemoryText(e.target.value)}
                          className="w-full h-full min-h-[400px] px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text font-mono focus:border-linear-accent focus:outline-none resize-y"
                        />
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activePanel === "agents" && (
            <div className="animate-fadeIn space-y-4 overflow-x-hidden">
              <div className="rounded-lg border border-linear-border bg-gradient-to-r from-linear-bg-secondary to-linear-bg p-3">
                <div className="flex items-center justify-between min-w-0">
                  <h3 className="text-sm font-medium text-linear-text truncate">Agents & Subagents ({agents.length + subagents.length})</h3>
                  <span className={`text-[10px] px-2 py-1 rounded-full border ${isAgentsAutoRefreshHealthy ? "border-linear-success/40 text-linear-success bg-linear-success/10" : "border-red-500/40 text-red-400 bg-red-500/10"}`}>
                    {isAgentsAutoRefreshHealthy ? "Live Ops" : "Offline"}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <button
                  onClick={() => { fetchAgents(true); fetchSubagents(); }}
                  disabled={isRefreshingAgents}
                  className="px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary transition-all hover:border-linear-accent/60 hover:text-linear-text hover:bg-linear-bg disabled:opacity-60 disabled:cursor-not-allowed active:scale-[0.98]"
                >
                  {isRefreshingAgents ? "Refreshing..." : "Refresh"}
                </button>
              </div>

              {/* Agent Cards Grid */}
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 overflow-hidden">
                {agents.map((agent) => (
                  <div
                    key={agent.id}
                    onClick={() => setSelectedAgent(agent)}
                    className="rounded-lg border border-linear-border bg-linear-bg-secondary p-4 hover:border-linear-accent/50 cursor-pointer transition-colors overflow-hidden min-w-0"
                    style={{
                      borderLeftWidth: 3,
                      borderLeftColor:
                        agent.id === "kevbot"
                          ? "#10b981" // emerald
                          : agent.id === "bernie"
                          ? "#0ea5e9" // sky
                          : agent.id === "ricky"
                          ? "#a3a3a3" // gray
                          : "#a3a3a3",
                    }}
                  >
                    <div className="flex items-center gap-3 mb-3">
                      <span className="text-2xl">{agent.emoji}</span>
                      <div>
                        <div className="text-sm font-medium text-linear-text">{agent.name}</div>
                        <div className="text-xs text-linear-text-tertiary">{agent.role}</div>
                        <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-linear-border bg-linear-bg text-[10px] text-linear-text-tertiary">
                          <span
                            className="inline-block w-1.5 h-1.5 rounded-full"
                            style={{
                              backgroundColor:
                                agent.presence === "working"
                                  ? "#22c55e"
                                  : agent.presence === "waking"
                                  ? "#f59e0b"
                                  : "#6b7280",
                            }}
                          />
                          {agent.presence === "working"
                            ? "Working"
                            : agent.presence === "waking"
                            ? "Awake"
                            : "Idle"}
                        </div>
                        {agent.model && (
                          <div className="mt-1 text-[10px] text-linear-accent font-mono">{agent.model}</div>
                        )}
                      </div>
                    </div>
                    {(agent.presenceTask || agent.currentWork) && (
                      <div className="text-xs text-linear-text-secondary mb-2 line-clamp-2">
                        {agent.presenceTask || agent.currentWork}
                      </div>
                    )}

                    {agent.liveActivity && (
                      <div className="mb-2 px-2 py-1.5 rounded border border-linear-border bg-linear-bg">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-[11px] text-linear-text line-clamp-1">
                            {agent.liveActivity.now}
                          </div>
                          {typeof agent.liveActivity.elapsedMs === "number" && (
                            <div className="text-[10px] text-linear-text-tertiary whitespace-nowrap">
                              {formatDurationCompact(agent.liveActivity.elapsedMs)}
                            </div>
                          )}
                        </div>

                        {agent.liveActivity.detail && (
                          <div className="mt-1 text-[10px] text-linear-text-secondary line-clamp-1">
                            {agent.liveActivity.detail}
                          </div>
                        )}

                        {agent.liveActivity.command && (
                          <div className="mt-1 text-[10px] text-linear-text-tertiary font-mono line-clamp-1">
                            {agent.liveActivity.command}
                          </div>
                        )}

                        {agent.liveActivity.history.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {agent.liveActivity.history.map((step, idx) => (
                              <span key={`${agent.id}-${idx}-${step.label}`} className="text-[9px] px-1.5 py-0.5 rounded border border-linear-border text-linear-text-tertiary bg-linear-bg-secondary">
                                {step.label.replace(/…$/, "")}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-between text-[10px] text-linear-text-tertiary mb-2">
                      <span>{agent.files.filter(f => f.type === "daily").length} daily notes</span>
                      <span>
                        {agent.lastActive
                          ? `Active ${new Date(agent.lastActive).toLocaleDateString()}`
                          : "No activity"}
                      </span>
                    </div>
                    {/* Token Usage / Context Window */}
                    {agent.tokenUsage && (agent.tokenUsage.totals.totalTokens > 0 || !!agent.tokenUsage.contextMaxTokens) && (
                      <div className="mb-3 px-2 py-1.5 rounded border border-linear-border bg-linear-bg">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-linear-text-tertiary">Recent tokens</span>
                          <span className="text-linear-text font-medium">
                            {agent.tokenUsage.totals.totalTokens >= 1000
                              ? `${(agent.tokenUsage.totals.totalTokens / 1000).toFixed(1)}k tokens`
                              : `${agent.tokenUsage.totals.totalTokens} tokens`}
                          </span>
                        </div>
                        {agent.tokenUsage.contextCurrentTokens && agent.tokenUsage.contextMaxTokens ? ((contextUsed: number, contextMax: number) => {
                          const contextPercent = Math.min(999, Math.round((contextUsed / contextMax) * 100));
                          return (
                            <div className="mt-0.5">
                              <div className="flex items-center justify-between text-[10px]">
                                <span className="text-linear-text-tertiary">Context window</span>
                                <span className="text-linear-text-secondary">
                                  {`${(contextUsed / 1000).toFixed(1)}k / ${(contextMax / 1000).toFixed(0)}k`}
                                  {` (${contextPercent}%)`}
                                </span>
                              </div>
                              <div className="mt-1 h-1.5 rounded-full border border-linear-border bg-linear-bg-secondary overflow-hidden">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${Math.min(100, contextPercent)}%`,
                                    backgroundColor: contextPercent >= 85 ? "#ef4444" : contextPercent >= 60 ? "#f59e0b" : "#22c55e",
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })(agent.tokenUsage.contextCurrentTokens, agent.tokenUsage.contextMaxTokens) : agent.tokenUsage.current && agent.tokenUsage.current.usage.totalTokens > 0 ? (
                          <div className="flex items-center justify-between text-[10px] mt-0.5">
                            <span className="text-linear-text-tertiary">Current session</span>
                            <span className="text-linear-text-secondary">
                              {agent.tokenUsage.current.usage.totalTokens >= 1000
                                ? `${(agent.tokenUsage.current.usage.totalTokens / 1000).toFixed(1)}k`
                                : agent.tokenUsage.current.usage.totalTokens}
                            </span>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                ))}
                {/* Hermes kanban worker (build-studio) — one tile, fed by shared/bernie/build-workers.json */}
                <BuildWorkerTile />
                {subagents.map((sub) => (
                  <div
                    key={sub.sessionKey}
                    className="rounded-lg border border-linear-border bg-linear-bg-secondary/60 p-4 transition-colors overflow-hidden min-w-0"
                    style={{ borderLeftWidth: 3, borderLeftColor: "#7aa2ff" }}
                  >
                    <div className="flex items-center gap-3 mb-3">
                      <span className="text-2xl">{sub.sessionKey.includes(":cron:") ? "⏰" : "🧩"}</span>
                      <div>
                        <div className="text-sm font-medium text-linear-text">{sub.sessionKey.includes(":cron:") ? "Cron run" : "Subagent"}</div>
                        <div className="text-xs text-linear-text-tertiary">{sub.label || sub.id.slice(0, 8)}</div>
                        <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-linear-border bg-linear-bg text-[10px] text-linear-text-tertiary">
                          <span
                            className="inline-block w-1.5 h-1.5 rounded-full"
                            style={{
                              backgroundColor:
                                sub.presence === "working"
                                  ? "#22c55e"
                                  : sub.presence === "recent"
                                  ? "#f59e0b"
                                  : "#6b7280",
                            }}
                          />
                          {sub.presence === "working" ? "Working" : sub.presence === "recent" ? "Awake" : "Idle"}
                        </div>
                      </div>
                    </div>
                    <div className="text-xs text-linear-text-secondary mb-2 line-clamp-2">
                      {sub.task || "Running sub-agent task"}
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-linear-text-tertiary">
                      <span>{sub.model || "model n/a"}</span>
                      <span>{sub.updatedAt ? `Active ${new Date(sub.updatedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "No activity"}</span>
                    </div>
                  </div>
                ))}
                {agents.length === 0 && subagents.length === 0 && (
                  <div className="col-span-full text-center py-8 text-sm text-linear-text-tertiary">
                    Loading agents...
                  </div>
                )}
              </div>

              <HermesSubagents />
              {/* Shinny and Edward (Hermes on the PC) always; Lucy only when she has runs. */}
              <HermesSubagents agent="shinny" />
              <HermesSubagents agent="edward" />
              <HermesSubagents agent="lucy" hideWhenEmpty />
              {/* Mark (Mac) and Rich (PC): Sterling Cooper marketing team. */}
              <HermesSubagents agent="mark" />
              <HermesSubagents agent="rich" />
              {/* Local-model subagents Claude Code spawns (local-subagents MCP on the PC). */}
              <HermesSubagents agent="claude" />

              {/* Agent Detail Modal */}
              {selectedAgent && !selectedAgentFile && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
                  onMouseDown={(e) => { if (e.target === e.currentTarget) setSelectedAgent(null); }}
                >
                  <div className="w-full max-w-[calc(100vw-2rem)] max-w-4xl rounded-lg border border-linear-border bg-linear-bg-secondary shadow-lg max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border flex-shrink-0">
                      <div className="flex items-center gap-3">
                        <span className="text-2xl">{selectedAgent.emoji}</span>
                        <div>
                          <div className="text-sm font-medium text-linear-text">{selectedAgent.name}</div>
                          <div className="text-xs text-linear-text-tertiary">{selectedAgent.role}</div>
                          <div className="mt-1 text-[10px] text-linear-text-tertiary">
                            Status: {selectedAgent.presence === "working" ? "Working" : selectedAgent.presence === "waking" ? "Awake" : "Idle"}
                          </div>
                        </div>
                      </div>
                      <button
                        onClick={() => setSelectedAgent(null)}
                        className="text-linear-text-tertiary hover:text-linear-text"
                      >
                        <Icons.x />
                      </button>
                    </div>
                    <div className="p-4 overflow-y-auto flex-1 space-y-4">
                      {selectedAgent.liveActivity && (
                        <div>
                          <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-2">Live Activity</div>
                          <div className="rounded-lg border border-linear-border bg-linear-bg p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="text-sm text-linear-text">{selectedAgent.liveActivity.now}</div>
                              {typeof selectedAgent.liveActivity.elapsedMs === "number" && (
                                <span className="text-xs text-linear-text-tertiary">{formatDurationCompact(selectedAgent.liveActivity.elapsedMs)}</span>
                              )}
                            </div>
                            {selectedAgent.liveActivity.detail && (
                              <div className="text-xs text-linear-text-secondary">{selectedAgent.liveActivity.detail}</div>
                            )}
                            {selectedAgent.liveActivity.command && (
                              <div className="text-xs text-linear-text-tertiary font-mono break-all">{selectedAgent.liveActivity.command}</div>
                            )}
                            {selectedAgent.liveActivity.history.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {selectedAgent.liveActivity.history.map((step, idx) => (
                                  <span key={`modal-live-${idx}-${step.label}`} className="text-[10px] px-1.5 py-0.5 rounded border border-linear-border text-linear-text-tertiary bg-linear-bg-secondary">
                                    {step.label.replace(/…$/, "")}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {isHermesAgent(selectedAgent.id) && <HermesActivityTimeline id="main" agent={selectedAgent.id} />}

                      {/* Context Files */}
                      <div>
                        <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-2">Context Files</div>
                        <div className="grid gap-2 md:grid-cols-2">
                          {selectedAgent.files.filter(f => f.type === "context").map((file) => (
                            <div
                              key={file.path}
                              onClick={() => setSelectedAgentFile(file)}
                              className="px-3 py-2 rounded-md border border-linear-border bg-linear-bg hover:border-linear-accent/50 cursor-pointer transition-colors"
                            >
                              <div className="text-sm text-linear-text">{file.name}</div>
                              <div className="text-[10px] text-linear-text-tertiary">
                                {file.modifiedAt ? new Date(file.modifiedAt).toLocaleString() : "—"}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Token Usage */}
                      {isHermesAgent(selectedAgent.id) && <HermesTokenUsage agent={selectedAgent.id} />}
                      {!isHermesAgent(selectedAgent.id) && selectedAgent.tokenUsage && selectedAgent.tokenUsage.totals.totalTokens > 0 && (
                        <div>
                          <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-2">Token Usage (Recent Sessions)</div>
                          <div className="rounded-lg border border-linear-border bg-linear-bg overflow-hidden">
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4 border-b border-linear-border bg-linear-bg-tertiary">
                              <div>
                                <div className="text-[10px] text-linear-text-tertiary uppercase">Total Tokens</div>
                                <div className="text-lg font-medium text-linear-text">{(selectedAgent.tokenUsage.totals.totalTokens / 1000).toFixed(1)}k</div>
                              </div>
                              <div>
                                <div className="text-[10px] text-linear-text-tertiary uppercase">Input</div>
                                <div className="text-lg font-medium text-linear-text">{(selectedAgent.tokenUsage.totals.inputTokens / 1000).toFixed(1)}k</div>
                              </div>
                              <div>
                                <div className="text-[10px] text-linear-text-tertiary uppercase">Output</div>
                                <div className="text-lg font-medium text-linear-text">{(selectedAgent.tokenUsage.totals.outputTokens / 1000).toFixed(1)}k</div>
                              </div>
                              <div>
                                <div className="text-[10px] text-linear-text-tertiary uppercase">Total Cost</div>
                                <div className="text-lg font-medium text-linear-accent">${selectedAgent.tokenUsage.totals.cost.toFixed(4)}</div>
                              </div>
                            </div>
                            <div className="overflow-x-auto" style={{ WebkitOverflowScrolling: "touch" }}>
                              <table className="w-full min-w-[640px]">
                                <thead>
                                  <tr className="border-b border-linear-border">
                                    <th className="text-left px-4 py-2 text-xs font-medium text-linear-text-secondary uppercase">Session</th>
                                    <th className="text-left px-4 py-2 text-xs font-medium text-linear-text-secondary uppercase">Updated</th>
                                    <th className="text-right px-4 py-2 text-xs font-medium text-linear-text-secondary uppercase">Tokens</th>
                                    <th className="text-right px-4 py-2 text-xs font-medium text-linear-text-secondary uppercase">Cost</th>
                                  </tr>
                                </thead>
                                <tbody>
                                {selectedAgent.tokenUsage.recent.map((session) => (
                                  <tr key={session.sessionId} className="border-b border-linear-border last:border-0 hover:bg-linear-bg-hover">
                                    <td className="px-4 py-2 text-sm text-linear-text">
                                      {session.label || session.sessionId.slice(0, 8)}
                                      {session === selectedAgent.tokenUsage?.current && (
                                        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-linear-accent/20 text-linear-accent">Current</span>
                                      )}
                                    </td>
                                    <td className="px-4 py-2 text-sm text-linear-text-secondary">
                                      {session.updatedAt ? new Date(session.updatedAt).toLocaleString() : "—"}
                                    </td>
                                    <td className="px-4 py-2 text-sm text-linear-text text-right">
                                      {(session.usage.totalTokens / 1000).toFixed(1)}k
                                    </td>
                                    <td className="px-4 py-2 text-sm text-linear-accent text-right">
                                      ${session.usage.cost.toFixed(4)}
                                    </td>
                                  </tr>
                                ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Daily Notes */}
                      <div>
                        <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-2">Daily Notes ({selectedAgent.files.filter(f => f.type === "daily").length})</div>
                        <div className="rounded-lg border border-linear-border bg-linear-bg overflow-hidden">
                          <table className="w-full">
                            <thead>
                              <tr className="border-b border-linear-border bg-linear-bg-tertiary">
                                <th className="text-left px-4 py-2 text-xs font-medium text-linear-text-secondary uppercase">Date</th>
                                <th className="text-left px-4 py-2 text-xs font-medium text-linear-text-secondary uppercase">File</th>
                              </tr>
                            </thead>
                            <tbody>
                              {selectedAgent.files.filter(f => f.type === "daily").slice(0, 10).map((file) => (
                                <tr
                                  key={file.path}
                                  onClick={() => setSelectedAgentFile(file)}
                                  className="border-b border-linear-border last:border-0 hover:bg-linear-bg-hover cursor-pointer"
                                >
                                  <td className="px-4 py-2 text-sm text-linear-text">{file.date || "—"}</td>
                                  <td className="px-4 py-2 text-sm text-linear-text-secondary">{file.name}</td>
                                </tr>
                              ))}
                              {selectedAgent.files.filter(f => f.type === "daily").length === 0 && (
                                <tr>
                                  <td colSpan={2} className="px-4 py-6 text-center text-sm text-linear-text-tertiary">
                                    No daily notes found
                                  </td>
                                </tr>
                              )}
                              {selectedAgent.files.filter(f => f.type === "daily").length > 10 && (
                                <tr>
                                  <td colSpan={2} className="px-4 py-2 text-center text-xs text-linear-text-tertiary">
                                    +{selectedAgent.files.filter(f => f.type === "daily").length - 10} more
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Agent File Detail Modal */}
              {selectedAgentFile && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4"
                  onMouseDown={(e) => { if (e.target === e.currentTarget) { setSelectedAgentFile(null); setEditingAgentText(null); } }}
                >
                  <div className="w-full max-w-4xl max-w-[calc(100vw-1rem)] rounded-lg border border-linear-border bg-linear-bg-secondary shadow-lg max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                    <div className="flex flex-wrap items-start justify-between gap-2 px-3 sm:px-4 py-3 border-b border-linear-border flex-shrink-0">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          {selectedAgent && <span className="text-lg flex-shrink-0">{selectedAgent.emoji}</span>}
                          <div className="text-sm font-medium text-linear-text truncate">{selectedAgentFile.name}</div>
                        </div>
                        <div className="text-xs text-linear-text-tertiary truncate">{selectedAgentFile.path}</div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {editingAgentText === null ? (
                          <button
                            onClick={() => setEditingAgentText(selectedAgentFile.text || "")}
                            className="px-3 py-1.5 border border-linear-border text-linear-text-secondary text-xs font-medium rounded-md hover:bg-linear-bg-tertiary transition-colors"
                          >
                            Edit
                          </button>
                        ) : (
                          <>
                            <button
                              onClick={() => setEditingAgentText(null)}
                              className="px-3 py-1.5 border border-linear-border text-linear-text-secondary text-xs font-medium rounded-md hover:bg-linear-bg-tertiary transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              onClick={saveAgentFile}
                              disabled={isSavingAgent}
                              className="px-3 py-1.5 bg-linear-accent hover:bg-linear-accent-hover text-white text-xs font-medium rounded-md transition-colors disabled:opacity-50"
                            >
                              {isSavingAgent ? "Saving…" : "Save"}
                            </button>
                          </>
                        )}
                        <button
                          onClick={() => { setSelectedAgentFile(null); setEditingAgentText(null); }}
                          className="text-linear-text-tertiary hover:text-linear-text"
                        >
                          <Icons.x />
                        </button>
                      </div>
                    </div>
                    <div className="p-4 overflow-y-auto flex-1">
                      {editingAgentText === null ? (
                        <pre className="whitespace-pre-wrap text-sm text-linear-text-secondary font-mono">
                          {selectedAgentFile.text || "Loading..."}
                        </pre>
                      ) : (
                        <textarea
                          value={editingAgentText}
                          onChange={(e) => setEditingAgentText(e.target.value)}
                          className="w-full h-full min-h-[400px] px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text font-mono focus:border-linear-accent focus:outline-none resize-y"
                        />
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activePanel === "comms" && (
            <div className="animate-fadeIn space-y-4">
              {/* Stats Header */}
              <div className="rounded-lg border border-linear-border bg-gradient-to-r from-linear-bg-secondary to-linear-bg p-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 min-w-0">
                    <h3 className="text-sm font-medium text-linear-text">Agent Communications</h3>
                    <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs text-linear-text-tertiary">
                      <span>{commsStats.totalUnread} unread</span>
                      <span className="hidden sm:inline">•</span>
                      <span>{commsStats.totalMessages} total inbox</span>
                      <span className="hidden sm:inline">•</span>
                      <span>{commsStats.queueSize} queue</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <button
                      onClick={() => { setShowComposeModal(true); setComposeAgentId(commsInboxes[0]?.agentId || ""); }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-linear-accent hover:bg-linear-accent-hover text-white text-xs font-medium transition-colors"
                    >
                      <Icons.plus />
                      <span>Compose</span>
                    </button>
                    <button
                      onClick={fetchComms}
                      disabled={isRefreshingComms}
                      className="px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary transition-all hover:border-linear-accent/60 hover:text-linear-text hover:bg-linear-bg disabled:opacity-60"
                    >
                      {isRefreshingComms ? "Refreshing..." : "Refresh"}
                    </button>
                  </div>
                </div>
              </div>

              {/* Compose Modal */}
              {showComposeModal && (
                <div
                  className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4"
                  onMouseDown={(e) => { if (e.target === e.currentTarget) setShowComposeModal(false); }}
                >
                  <div className="w-full max-w-lg max-w-[calc(100vw-1rem)] bg-linear-bg-secondary rounded-lg border border-linear-border shadow-linear-lg animate-fadeIn" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border">
                      <h2 className="text-sm font-medium text-linear-text">Send Message</h2>
                      <button
                        onClick={() => setShowComposeModal(false)}
                        className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary"
                      >
                        <Icons.x />
                      </button>
                    </div>
                    <div className="p-4 space-y-4">
                      {/* Target: Inbox or Queue */}
                      <div className="flex gap-2">
                        <button
                          onClick={() => setComposeTarget("inbox")}
                          className={`flex-1 px-3 py-2 rounded-md border text-sm transition-colors ${
                            composeTarget === "inbox"
                              ? "border-linear-accent bg-linear-accent/10 text-linear-text"
                              : "border-linear-border bg-linear-bg text-linear-text-secondary hover:border-linear-accent/50"
                          }`}
                        >
                          📬 Agent Inbox
                        </button>
                        <button
                          onClick={() => setComposeTarget("queue")}
                          className={`flex-1 px-3 py-2 rounded-md border text-sm transition-colors ${
                            composeTarget === "queue"
                              ? "border-linear-accent bg-linear-accent/10 text-linear-text"
                              : "border-linear-border bg-linear-bg text-linear-text-secondary hover:border-linear-accent/50"
                          }`}
                        >
                          📢 Message Queue
                        </button>
                      </div>

                      {/* Agent selection (for inbox) */}
                      {composeTarget === "inbox" && (
                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary mb-1.5">To Agent</label>
                          <select
                            value={composeAgentId}
                            onChange={(e) => setComposeAgentId(e.target.value)}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                          >
                            {commsInboxes.map((inbox) => (
                              <option key={inbox.agentId} value={inbox.agentId}>
                                {inbox.agentEmoji} {inbox.agentName}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {/* To (for queue) */}
                      {composeTarget === "queue" && (
                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary mb-1.5">To</label>
                          <select
                            value={composeTo}
                            onChange={(e) => setComposeTo(e.target.value)}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                          >
                            <option value="all">All Agents</option>
                            {commsInboxes.map((inbox) => (
                              <option key={inbox.agentId} value={inbox.agentId}>
                                {inbox.agentEmoji} {inbox.agentName}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {/* From & Type */}
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary mb-1.5">From</label>
                          <select
                            value={composeFrom}
                            onChange={(e) => setComposeFrom(e.target.value)}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                          >
                            <option value="kevbot">KevBot</option>
                            <option value="dashboard">Dashboard</option>
                            <option value="system">System</option>
                            {commsInboxes.map((inbox) => (
                              <option key={inbox.agentId} value={inbox.agentId}>
                                {inbox.agentName}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary mb-1.5">Type</label>
                          <select
                            value={composeType}
                            onChange={(e) => setComposeType(e.target.value)}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                          >
                            <option value="info">Info</option>
                            <option value="task">Task</option>
                            <option value="handoff">Handoff</option>
                            <option value="urgent">Urgent</option>
                            <option value="update">Update</option>
                            <option value="request">Request</option>
                            <option value="alert">Alert</option>
                          </select>
                        </div>
                      </div>

                      {/* Message */}
                      <div>
                        <label className="block text-xs font-medium text-linear-text-secondary mb-1.5">Message</label>
                        <textarea
                          value={composeMessage}
                          onChange={(e) => setComposeMessage(e.target.value)}
                          placeholder="Enter your message..."
                          className="w-full min-h-[120px] px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text placeholder:text-linear-text-tertiary focus:border-linear-accent focus:outline-none resize-y"
                          autoFocus
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-linear-border bg-linear-bg-tertiary rounded-b-lg">
                      <button
                        onClick={() => setShowComposeModal(false)}
                        className="px-3 py-1.5 text-sm text-linear-text-secondary hover:text-linear-text transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={sendCommsMessage}
                        disabled={!composeMessage.trim() || isSendingMessage}
                        className="px-4 py-1.5 bg-linear-accent hover:bg-linear-accent-hover disabled:opacity-50 text-white text-sm font-medium rounded-md transition-colors"
                      >
                        {isSendingMessage ? "Sending..." : "Send Message"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid gap-4 lg:grid-cols-2">
                {/* Agent Inboxes */}
                <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                  <div className="px-4 py-3 border-b border-linear-border bg-linear-bg-tertiary">
                    <h4 className="text-sm font-medium text-linear-text">Agent Inboxes</h4>
                  </div>
                  <div className="divide-y divide-linear-border">
                    {commsInboxes.map((inbox) => (
                      <div key={inbox.agentId}>
                        <div
                          onClick={() => setSelectedInbox(selectedInbox === inbox.agentId ? null : inbox.agentId)}
                          className="px-4 py-3 flex items-center justify-between cursor-pointer hover:bg-linear-bg-hover transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <span className="text-lg">{inbox.agentEmoji}</span>
                            <div>
                              <div className="text-sm font-medium text-linear-text">{inbox.agentName}</div>
                              <div className="text-xs text-linear-text-tertiary">{inbox.messages.length} messages</div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {inbox.unreadCount > 0 && (
                              <span className="bg-linear-accent text-white text-xs px-2 py-0.5 rounded-full">{inbox.unreadCount}</span>
                            )}
                            <Icons.chevronRight />
                          </div>
                        </div>
                        {selectedInbox === inbox.agentId && inbox.messages.length > 0 && (
                          <div className="px-4 pb-3 space-y-2">
                            <div className="flex items-center gap-2 mb-2">
                              <button
                                onClick={() => markInboxRead(inbox.agentId)}
                                className="text-xs px-2 py-1 rounded border border-linear-border bg-linear-bg hover:border-linear-accent/50 transition-colors"
                              >
                                Mark all read
                              </button>
                              <button
                                onClick={() => clearInbox(inbox.agentId)}
                                className="text-xs px-2 py-1 rounded border border-linear-border bg-linear-bg hover:border-red-500/50 text-red-400 transition-colors"
                              >
                                Clear read
                              </button>
                            </div>
                            {[...inbox.messages]
                              .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
                              .map((msg) => (
                              <div
                                key={msg.id}
                                className={`p-3 rounded-md border text-xs ${msg.read ? "border-linear-border bg-linear-bg" : "border-linear-accent/30 bg-linear-accent/5"}`}
                              >
                                <div className="flex items-center justify-between mb-1">
                                  <span className={`font-medium ${msg.type === "handoff" ? "text-yellow-400" : msg.type === "urgent" ? "text-red-400" : "text-linear-text"}`}>
                                    {msg.type === "handoff" ? "🔄 " : msg.type === "urgent" ? "🚨 " : ""}{msg.type.toUpperCase()} from {msg.from}
                                  </span>
                                  <span className="text-linear-text-tertiary">{new Date(msg.timestamp).toLocaleString()}</span>
                                </div>
                                <div className="text-linear-text-secondary whitespace-pre-wrap">{msg.message}</div>
                              </div>
                            ))}
                          </div>
                        )}
                        {selectedInbox === inbox.agentId && inbox.messages.length === 0 && (
                          <div className="px-4 pb-3 text-xs text-linear-text-tertiary">No messages</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Message Queue */}
                <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                  <div className="px-4 py-3 border-b border-linear-border bg-linear-bg-tertiary flex items-center justify-between">
                    <h4 className="text-sm font-medium text-linear-text">Message Queue (Recent)</h4>
                    {commsQueue.length > 0 && (
                      <button
                        onClick={async () => {
                          if (confirm("Clear all messages from the queue?")) {
                            await fetch("/api/comms", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ action: "clearQueue" }),
                            });
                            await fetchComms();
                          }
                        }}
                        className="text-xs px-2 py-1 rounded border border-linear-border bg-linear-bg hover:border-red-500/50 text-red-400 transition-colors"
                      >
                        Clear Queue
                      </button>
                    )}
                  </div>
                  <div className="p-4 space-y-2 max-h-[500px] overflow-y-auto">
                    {commsQueue.length === 0 ? (
                      <div className="text-xs text-linear-text-tertiary text-center py-4">No messages in queue</div>
                    ) : (
                      commsQueue.map((msg) => (
                        <div key={msg.id} className="p-3 rounded-md border border-linear-border bg-linear-bg text-xs">
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-medium text-linear-text">
                              {msg.from} → {msg.to}
                            </span>
                            <span className="text-linear-text-tertiary">{new Date(msg.timestamp).toLocaleString()}</span>
                          </div>
                          <div className="flex items-center gap-2 mb-1">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] ${
                              msg.type === "handoff" ? "bg-yellow-500/20 text-yellow-400" :
                              msg.type === "alert" ? "bg-red-500/20 text-red-400" :
                              "bg-linear-bg-tertiary text-linear-text-tertiary"
                            }`}>
                              {msg.type}
                            </span>
                          </div>
                          <div className="text-linear-text-secondary">{msg.message}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activePanel === "bitches" && (
            <div className="animate-fadeIn space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium text-linear-text">Contacts ({bitchesList.length})</h3>
                <div className="flex items-center gap-2">
                  <button
                    onClick={fetchBitches}
                    disabled={isRefreshingBitches}
                    className="px-3 py-1.5 rounded-md border border-linear-border bg-linear-bg-secondary text-xs text-linear-text-secondary"
                  >
                    {isRefreshingBitches ? "Refreshing..." : "Refresh"}
                  </button>
                  <button
                    onClick={() => {
                      setShowAddBitchModal(true);
                      setNewBitchDateMet(new Date().toISOString().split("T")[0]);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-linear-accent hover:bg-linear-accent-hover text-white text-xs font-medium"
                  >
                    <Icons.plus />
                    Add
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[740px]">
                    <thead>
                      <tr className="border-b border-linear-border bg-linear-bg-tertiary">
                        <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Name</th>
                        <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Date Met</th>
                        <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Context</th>
                        <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Notes</th>
                        <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bitchesList.map((person) => (
                        <tr
                          key={`${person.name}-${person.dateMet}`}
                          className="border-b border-linear-border last:border-0 hover:bg-linear-bg-hover cursor-pointer"
                          onClick={() => {
                            setSelectedBitch(person);
                            setEditingBitch({ ...person, details: [...(person.details || [])] });
                          }}
                        >
                          <td className="px-4 py-3 text-sm text-linear-text">
                            {person.name}
                            {person.nickname ? <span className="text-linear-text-tertiary"> ({person.nickname})</span> : null}
                          </td>
                          <td className="px-4 py-3 text-xs text-linear-text-secondary">{person.dateMet || "—"}</td>
                          <td className="px-4 py-3 text-xs text-linear-text-secondary max-w-[200px] truncate">{person.context || "—"}</td>
                          <td className="px-4 py-3 text-xs text-linear-text-secondary max-w-[280px] truncate">
                            {[person.note, ...(person.details || [])].filter(Boolean).join(" • ") || "—"}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedBitch(person);
                                  setEditingBitch({ ...person, details: [...(person.details || [])] });
                                }}
                                className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text"
                              >
                                <Icons.edit />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteBitch(person.name);
                                }}
                                className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-error"
                              >
                                <Icons.trash />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {bitchesList.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center text-sm text-linear-text-tertiary">No entries yet</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {showAddBitchModal && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
                  onMouseDown={(e) => { if (e.target === e.currentTarget) setShowAddBitchModal(false); }}
                >
                  <div className="w-full max-w-[calc(100vw-2rem)] max-w-lg rounded-lg border border-linear-border bg-linear-bg-secondary shadow-lg" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border">
                      <h4 className="text-sm font-medium text-linear-text">Add Contact</h4>
                      <button onClick={() => setShowAddBitchModal(false)} className="text-linear-text-tertiary hover:text-linear-text"><Icons.x /></button>
                    </div>
                    <div className="p-4 grid grid-cols-1 gap-3">
                      <input value={newBitchName} onChange={(e) => setNewBitchName(e.target.value)} placeholder="Name" className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text" />
                      <input value={newBitchNickname} onChange={(e) => setNewBitchNickname(e.target.value)} placeholder="Nickname (optional)" className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text" />
                      <input type="date" value={newBitchDateMet} onChange={(e) => setNewBitchDateMet(e.target.value)} className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text" />
                      <input value={newBitchContext} onChange={(e) => setNewBitchContext(e.target.value)} placeholder="Context (where met)" className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text" />
                      <textarea value={newBitchNote} onChange={(e) => setNewBitchNote(e.target.value)} placeholder="Notes" className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text min-h-[80px]" />
                    </div>
                    <div className="flex justify-end gap-2 px-4 py-3 border-t border-linear-border">
                      <button onClick={() => setShowAddBitchModal(false)} className="px-3 py-1.5 text-sm text-linear-text-secondary">Cancel</button>
                      <button onClick={addBitch} disabled={!newBitchName.trim()} className="px-3 py-1.5 rounded-md bg-linear-accent hover:bg-linear-accent-hover text-white text-sm disabled:opacity-50">Save</button>
                    </div>
                  </div>
                </div>
              )}

              {selectedBitch && editingBitch && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
                  onMouseDown={(e) => { if (e.target === e.currentTarget) { setSelectedBitch(null); setEditingBitch(null); } }}
                >
                  <div className="w-full max-w-[calc(100vw-2rem)] max-w-xl rounded-lg border border-linear-border bg-linear-bg-secondary shadow-lg" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border">
                      <h4 className="text-sm font-medium text-linear-text">Edit: {selectedBitch.name}</h4>
                      <button onClick={() => { setSelectedBitch(null); setEditingBitch(null); }} className="text-linear-text-tertiary hover:text-linear-text"><Icons.x /></button>
                    </div>
                    <div className="p-4 grid grid-cols-1 gap-3">
                      <input value={editingBitch.name} onChange={(e) => setEditingBitch({ ...editingBitch, name: e.target.value })} className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text" />
                      <input value={editingBitch.nickname || ""} onChange={(e) => setEditingBitch({ ...editingBitch, nickname: e.target.value })} placeholder="Nickname" className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text" />
                      <input type="date" value={editingBitch.dateMet} onChange={(e) => setEditingBitch({ ...editingBitch, dateMet: e.target.value })} className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text" />
                      <input value={editingBitch.context} onChange={(e) => setEditingBitch({ ...editingBitch, context: e.target.value })} className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text" />
                      <textarea value={editingBitch.note} onChange={(e) => setEditingBitch({ ...editingBitch, note: e.target.value })} className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text min-h-[80px]" />
                      <textarea
                        value={(editingBitch.details || []).join("\n")}
                        onChange={(e) => setEditingBitch({ ...editingBitch, details: e.target.value.split("\n").map(s => s.trim()).filter(Boolean) })}
                        placeholder="One detail per line"
                        className="px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text min-h-[100px]"
                      />
                    </div>
                    <div className="flex justify-end gap-2 px-4 py-3 border-t border-linear-border">
                      <button onClick={() => { setSelectedBitch(null); setEditingBitch(null); }} className="px-3 py-1.5 text-sm text-linear-text-secondary">Cancel</button>
                      <button onClick={updateBitch} className="px-3 py-1.5 rounded-md bg-linear-accent hover:bg-linear-accent-hover text-white text-sm">Save Changes</button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activePanel === "goals" && (
            <div className="animate-fadeIn space-y-6">
              <div className="grid gap-6 md:grid-cols-3">
                {goalCategories.map((cat) => (
                  <div
                    key={cat.id}
                    className="rounded-lg border border-linear-border bg-linear-bg-secondary overflow-hidden"
                    style={{
                      borderTopWidth: 2,
                      borderTopColor:
                        cat.id === "career" ? "#3b82f6" :
                        cat.id === "personal" ? "#22c55e" :
                        "#f59e0b",
                    }}
                  >
                    <div className="px-4 py-3 border-b border-linear-border bg-linear-bg-tertiary flex items-center gap-2">
                      <span
                        className="inline-block w-2 h-2 rounded-full"
                        style={{
                          backgroundColor:
                            cat.id === "career" ? "#3b82f6" :
                            cat.id === "personal" ? "#22c55e" :
                            "#f59e0b",
                        }}
                      />
                      <h3 className="text-sm font-medium text-linear-text">{cat.title}</h3>
                    </div>
                    <div className="p-3 space-y-1">
                      {goals[cat.id]
                        .filter((goal) => matchesSearch(goal))
                        .map((goal, index) => (
                        <div key={index} className="group flex items-center gap-2 px-3 py-2 rounded-md hover:bg-linear-bg-hover">
                          {editingGoal?.category === cat.id && editingGoal?.index === index ? (
                            <div className="flex-1 flex gap-2">
                              <input
                                type="text"
                                value={editingGoalText}
                                onChange={(e) => setEditingGoalText(e.target.value)}
                                className="flex-1 px-2 py-1 text-sm bg-linear-bg border border-linear-border rounded text-linear-text focus:border-linear-accent focus:outline-none"
                                autoFocus
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    handleUpdateGoal(cat.id, index, editingGoalText);
                                  } else if (e.key === "Escape") {
                                    setEditingGoal(null);
                                    setEditingGoalText("");
                                  }
                                }}
                              />
                              <button
                                onClick={() => handleUpdateGoal(cat.id, index, editingGoalText)}
                                className="text-linear-success hover:text-linear-success/80"
                              >
                                <Icons.check />
                              </button>
                              <button
                                onClick={() => {
                                  setEditingGoal(null);
                                  setEditingGoalText("");
                                }}
                                className="text-linear-text-tertiary hover:text-linear-text-secondary"
                              >
                                <Icons.x />
                              </button>
                            </div>
                          ) : (
                            <>
                              <span className="text-sm text-linear-text-secondary flex-1">{goal}</span>
                              <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                <button
                                  onClick={() => {
                                    setEditingGoal({ category: cat.id, index });
                                    setEditingGoalText(goal);
                                  }}
                                  className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary"
                                >
                                  <Icons.edit />
                                </button>
                                <button
                                  onClick={() => handleDeleteGoal(cat.id, index)}
                                  className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-error"
                                >
                                  <Icons.trash />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Add new goal */}
              <div className="flex items-center gap-3 pt-4 border-t border-linear-border">
                <select
                  value={newGoalCategory}
                  onChange={(e) => setNewGoalCategory(e.target.value as keyof Goals)}
                  className="px-3 py-2 bg-linear-bg-secondary border border-linear-border rounded-md text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                >
                  <option value="career">Career</option>
                  <option value="personal">Personal</option>
                  <option value="business">Business</option>
                </select>
                <input
                  type="text"
                  value={newGoalText}
                  onChange={(e) => setNewGoalText(e.target.value)}
                  placeholder="Add a new goal..."
                  className="flex-1 max-w-md px-3 py-2 bg-linear-bg-secondary border border-linear-border rounded-md text-sm text-linear-text placeholder:text-linear-text-tertiary focus:border-linear-accent focus:outline-none"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleAddGoal();
                  }}
                />
                <button
                  onClick={handleAddGoal}
                  disabled={!newGoalText.trim()}
                  className="px-4 py-2 bg-linear-accent hover:bg-linear-accent-hover disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium rounded-md transition-colors"
                >
                  Add
                </button>
              </div>
            </div>
          )}

          {activePanel === "none" && (
            <DragDropContext
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              autoScrollerOptions={{
                // Mobile drag fix v2 (Oct 2026): v1 (startFromPercentage 0.08,
                // maxScrollAtPercentage 0.01, max 60px/frame) was still slow to
                // actually use — the speed ramps linearly between maxScrollValueAt
                // (1% of viewport ≈ 7px) and startScrollingFrom (8% ≈ 53px), so a
                // real finger parked 30-50px from the edge (you cannot get a finger
                // CENTER closer than that) sat mid-ramp at ~5-35px/frame. Fix:
                // full speed for anything within ~50px of the edge (fat-finger
                // zone), a wider gentle approach band above that (118px), and a
                // 110px/frame ceiling (~10 screens/s on a phone — fast enough to
                // cross a 170-card board in seconds, still controllable because
                // the speed only ramps DOWN as you pull away from the edge).
                startFromPercentage: 0.18,
                maxScrollAtPercentage: 0.075,
                maxPixelScroll: 110,
                ease: (percentage) => percentage,
                durationDampening: {
                  stopDampeningAt: 0,
                  accelerateAt: 0,
                },
              }}
            >
              <section className="grid gap-4 lg:grid-cols-4">
                {columns.map((column) => {
                  const columnTasks = tasksByStatus[column.id];
                  return (
                    <div key={column.id} className="flex flex-col min-h-[500px]">
                      {/* Column Header */}
                      <div className="flex items-center justify-between mb-3 px-1">
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full ${column.dotColor}`} />
                          <h2 className={`text-xs font-semibold uppercase tracking-wider ${column.color}`}>
                            {column.title}
                          </h2>
                          <span className="text-xs text-linear-text-tertiary">{columnTasks.length}</span>
                        </div>
                      </div>

                      {/* Column Content */}
                      <Droppable droppableId={column.id}>
                        {(provided, snapshot) => (
                          <div
                            ref={provided.innerRef}
                            {...provided.droppableProps}
                            className={`flex-1 rounded-lg transition-colors ${
                              snapshot.isDraggingOver 
                                ? "bg-linear-bg-tertiary/50" 
                                : "bg-transparent"
                            }`}
                          >
                            <div className="space-y-2">
                              {columnTasks.map((task, index) => (
                                <Draggable key={task.id} draggableId={task.id} index={index}>
                                  {(dragProvided, dragSnapshot) => (
                                    <div
                                      ref={dragProvided.innerRef}
                                      {...dragProvided.draggableProps}
                                      {...dragProvided.dragHandleProps}
                                      onClick={() => setSelectedTask(task)}
                                      className={`group relative p-3 rounded-md border transition-all cursor-pointer ${
                                        dragSnapshot.isDragging
                                          ? "bg-linear-bg-tertiary border-linear-accent shadow-linear-lg rotate-1"
                                          : "bg-linear-bg-secondary border-linear-border-subtle hover:border-linear-border"
                                      }`}
                                    >
                                      {/* Task ID & Delete */}
                                      <div className="flex items-center justify-between mb-2">
                                        <span className="text-[10px] text-linear-text-tertiary font-mono">
                                          {task.id.slice(0, 6).toUpperCase()}
                                        </span>
                                        <button
                                          onClick={(e) => { e.stopPropagation(); handleDeleteTask(task.id); }}
                                          className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-linear-bg-hover text-linear-text-tertiary hover:text-linear-error transition-all"
                                        >
                                          <Icons.trash />
                                        </button>
                                      </div>
                                      
                                      {/* Task Title */}
                                      <h3 className="text-sm font-medium text-linear-text leading-snug mb-1">
                                        {task.title}
                                      </h3>
                                      
                                      {/* Task Description Preview */}
                                      {task.description && (
                                        <p className="text-xs text-linear-text-secondary leading-relaxed mb-2">
                                          {task.description.length > 60 ? task.description.slice(0, 60) + "…" : task.description}
                                        </p>
                                      )}
                                      
                                      {/* Task Footer */}
                                      <div className="flex items-center justify-between pt-1">
                                        <span className="text-[10px] text-linear-text-tertiary">
                                          {formatDate(task.createdAt)}
                                        </span>
                                        {task.assignee && (
                                          <span
                                            className="text-[10px] px-1.5 py-0.5 rounded border"
                                            style={getAssigneeBadgeStyle(task.assignee)}
                                          >
                                            {task.assignee}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  )}
                                </Draggable>
                              ))}
                              {provided.placeholder}
                              
                              {!columnTasks.length && !isLoading && (
                                <div className="py-8 text-center text-xs text-linear-text-tertiary border border-dashed border-linear-border rounded-md">
                                  Drop tasks here
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </Droppable>
                    </div>
                  );
                })}
              </section>
            </DragDropContext>
          )}
        </div>
      </main>

      {/* Add Task Modal - Linear Style */}
      {showSummonPicker && (
        <SummonPicker tasks={tasks} onClose={() => setShowSummonPicker(false)} onSummoned={fetchTasks} />
      )}

      {showAddModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50" onMouseDown={(e) => { if (e.target === e.currentTarget) { setShowAddModal(false); setNewTaskTitle(""); setNewTaskDescription(""); setNewTaskStatus("todo"); setNewTaskAssignee(""); setNewTaskFiles([]); } }}>
          <div className="w-full max-w-[calc(100vw-2rem)] max-w-lg bg-linear-bg-secondary rounded-lg border border-linear-border shadow-linear-lg animate-fadeIn" onClick={(e) => e.stopPropagation()}>
            {/* Modal Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border">
              <h2 className="text-sm font-medium text-linear-text">New Task</h2>
              <button
                onClick={() => {
                  setShowAddModal(false);
                  setNewTaskTitle("");
                  setNewTaskDescription("");
                  setNewTaskStatus("todo");
                }}
                className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary"
              >
                <Icons.x />
              </button>
            </div>
            
            {/* Modal Body */}
            <div className="p-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">
                  Title
                </label>
                <input
                  type="text"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text placeholder:text-linear-text-tertiary focus:border-linear-accent focus:outline-none transition-colors"
                  placeholder="Issue title"
                  autoFocus
                />
              </div>
              
              <div>
                <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">
                  Description
                </label>
                <textarea
                  value={newTaskDescription}
                  onChange={(e) => setNewTaskDescription(e.target.value)}
                  className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text placeholder:text-linear-text-tertiary focus:border-linear-accent focus:outline-none transition-colors resize-y"
                  placeholder="Add a description..."
                  rows={3}
                />
              </div>
              
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">
                    Status
                  </label>
                  <select
                    value={newTaskStatus}
                    onChange={(e) => setNewTaskStatus(e.target.value as TaskStatus)}
                    className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text focus:border-linear-accent focus:outline-none"
                  >
                    <option value="todo">To Do</option>
                    <option value="inprogress">In Progress</option>
                    <option value="onhold">On Hold</option>
                    <option value="done">Done</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">
                  Attachments
                </label>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-linear-border bg-linear-bg text-xs text-linear-text-secondary hover:bg-linear-bg-tertiary cursor-pointer">
                  <span>📎</span> Attach files
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const picked = Array.from(e.target.files || []);
                      setNewTaskFiles((prev) => [...prev, ...picked]);
                      e.target.value = "";
                    }}
                  />
                </label>
                {newTaskFiles.length > 0 && (
                  <div className="mt-2 space-y-1.5">
                    {newTaskFiles.map((f, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 text-xs text-linear-text-secondary bg-linear-bg border border-linear-border rounded-md px-2.5 py-1.5">
                        <span className="truncate">{f.name}</span>
                        <button
                          onClick={() => setNewTaskFiles((prev) => prev.filter((_, j) => j !== i))}
                          className="text-red-400 hover:text-red-300 shrink-0"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            
            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-linear-border bg-linear-bg-tertiary rounded-b-lg">
              <button
                onClick={() => {
                  setShowAddModal(false);
                  setNewTaskTitle("");
                  setNewTaskDescription("");
                  setNewTaskStatus("todo");
                  setNewTaskAssignee("");
                  setNewTaskFiles([]);
                }}
                className="px-3 py-1.5 text-sm text-linear-text-secondary hover:text-linear-text transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleAddTask}
                disabled={!newTaskTitle.trim()}
                className="px-3 py-1.5 bg-linear-accent hover:bg-linear-accent-hover disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium rounded-md transition-colors"
              >
                Create Task
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cron Manager Modal */}
      {showCronManager && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50" onMouseDown={(e) => { if (e.target === e.currentTarget) { setShowCronManager(false); setEditingJob(null); setJobForm(null); setJobBase(null); } }}>
          <div className="w-full max-w-3xl bg-linear-bg-secondary rounded-lg border border-linear-border shadow-linear-lg animate-fadeIn" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border">
              <div className="flex items-center gap-3">
                <h2 className="text-sm font-medium text-linear-text">Cron Manager</h2>
                <div className="flex items-center gap-1">
                  {(["openclaw", ...HERMES_SOURCES] as const).map((src) => (
                    <button
                      key={src}
                      onClick={() => {
                        setCronSource(src);
                        setBulkCronIds([]);
                        setHermesJobForm(null);
                        setHermesEditingId(null);
                        setHermesError(null);
                        if (src !== "openclaw" && hermesInstances.length === 0) fetchHermesCrons();
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        cronSource === src
                          ? "bg-linear-bg-tertiary text-linear-text"
                          : "text-linear-text-tertiary hover:bg-linear-bg-tertiary hover:text-linear-text-secondary"
                      }`}
                    >
                      {src === "openclaw" ? "OpenClaw" : `Hermes — ${hermesSourceLabel(src)}`}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {cronSource === "openclaw" ? (
                  <button
                    onClick={createNewJob}
                    className="px-3 py-1.5 rounded-md bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium transition-colors"
                  >
                    New Job
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setHermesEditingId(null);
                      setHermesJobForm({ name: "", schedule: "", prompt: "", deliver: "origin", repeat: "", script: "", noAgent: false, model: "", provider: "" });
                    }}
                    disabled={hermesBusy}
                    className="px-3 py-1.5 rounded-md bg-linear-accent hover:bg-linear-accent-hover disabled:opacity-50 text-white text-sm font-medium transition-colors"
                  >
                    New Job
                  </button>
                )}
                <button
                  onClick={() => {
                    setShowCronManager(false);
                    setEditingJob(null);
                    setJobForm(null);
                    setJobBase(null);
                  }}
                  className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary"
                >
                  <Icons.x />
                </button>
              </div>
            </div>

            {cronSource === "openclaw" && (
            <div className="p-4 space-y-4 max-h-[70vh] overflow-y-auto">
              {jobError && !jobForm && (
                <div className="px-3 py-2 rounded-md bg-linear-error/10 border border-linear-error/30 text-xs text-linear-error">
                  {jobError}
                </div>
              )}
              <div className="rounded-lg border border-linear-border bg-linear-bg-secondary">
                <div className="px-4 py-2 border-b border-linear-border text-xs font-medium text-linear-text-secondary">
                  {editingJob ? "Edit Job" : "New Job"}
                </div>
                {jobForm ? (
                  <div className="p-4 space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Name</label>
                        <input
                          value={jobForm.name}
                          onChange={(e) => setJobForm({ ...jobForm, name: e.target.value })}
                          className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                        />
                      </div>
                      <div className="flex items-end gap-2">
                        <label className="flex items-center gap-2 text-sm text-linear-text-secondary">
                          <input
                            type="checkbox"
                            checked={!!jobForm.enabled}
                            onChange={(e) => setJobForm({ ...jobForm, enabled: e.target.checked })}
                          />
                          Enabled
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Schedule Type</label>
                        <select
                          value={jobForm.scheduleKind}
                          onChange={(e) => setJobForm({ ...jobForm, scheduleKind: e.target.value })}
                          className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                        >
                          <option value="cron">Cron</option>
                          <option value="every">Every</option>
                          <option value="at">At</option>
                        </select>
                      </div>
                      {jobForm.scheduleKind === "cron" && (
                        <>
                          <div>
                            <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">
                              Cron Expr
                              <span className="ml-2 text-[10px] font-normal text-linear-text-tertiary normal-case tracking-normal">
                                or pick a daily time →
                              </span>
                            </label>
                            <input
                              value={jobForm.cronExpr}
                              onChange={(e) => setJobForm({ ...jobForm, cronExpr: e.target.value })}
                              className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text font-mono"
                              placeholder="0 9 * * *"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Daily at time</label>
                            <input
                              type="time"
                              onChange={(e) => {
                                const val = e.target.value; // HH:MM
                                if (!val) return;
                                const [hh, mm] = val.split(":");
                                setJobForm({ ...jobForm, cronExpr: `${parseInt(mm)} ${parseInt(hh)} * * *` });
                              }}
                              defaultValue={(() => {
                                const m = jobForm.cronExpr.match(/^(\d+)\s+(\d+)\s+\*\s+\*\s+\*$/);
                                if (m) return `${m[2].padStart(2, "0")}:${m[1].padStart(2, "0")}`;
                                return "";
                              })()}
                              className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Time Zone</label>
                            <input
                              value={jobForm.cronTz}
                              onChange={(e) => setJobForm({ ...jobForm, cronTz: e.target.value })}
                              className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                            />
                          </div>
                        </>
                      )}
                      {jobForm.scheduleKind === "every" && (
                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Every (minutes)</label>
                          <input
                            type="number"
                            min="1"
                            value={jobForm.everyMinutes}
                            onChange={(e) => setJobForm({ ...jobForm, everyMinutes: e.target.value })}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                          />
                        </div>
                      )}
                      {jobForm.scheduleKind === "at" && (
                        <div>
                          <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Run At</label>
                          <input
                            type="datetime-local"
                            value={jobForm.atTime}
                            onChange={(e) => setJobForm({ ...jobForm, atTime: e.target.value })}
                            className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                          />
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Session Target</label>
                        <select
                          value={jobForm.sessionTarget}
                          onChange={(e) => setJobForm({ ...jobForm, sessionTarget: e.target.value })}
                          className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                        >
                          <option value="isolated">isolated</option>
                          <option value="main">main</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Payload Kind</label>
                        <select
                          value={jobForm.payloadKind}
                          onChange={(e) => setJobForm({ ...jobForm, payloadKind: e.target.value })}
                          className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                        >
                          <option value="agentTurn">agentTurn</option>
                          <option value="systemEvent">systemEvent</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Payload Message</label>
                      <textarea
                        value={jobForm.payloadMessage}
                        onChange={(e) => setJobForm({ ...jobForm, payloadMessage: e.target.value })}
                        className="w-full h-24 px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                      />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Agent</label>
                        <select
                          value={jobForm.agentId}
                          onChange={(e) => setJobForm({ ...jobForm, agentId: e.target.value })}
                          className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                        >
                          <option value="">Default (main)</option>
                          {agents.map((agent) => (
                            <option key={agent.id} value={agent.id}>
                              {agent.emoji} {agent.name} ({agent.role})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Model</label>
                        <select
                          value={jobForm.payloadModel}
                          onChange={(e) => setJobForm({ ...jobForm, payloadModel: e.target.value })}
                          className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                        >
                          {wakeModels.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Delivery Mode</label>
                        <select
                          value={jobForm.deliveryMode}
                          onChange={(e) => setJobForm({ ...jobForm, deliveryMode: e.target.value })}
                          className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                        >
                          <option value="announce">announce</option>
                          <option value="webhook">webhook</option>
                          <option value="none">none</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Channel</label>
                        <input
                          value={jobForm.deliveryChannel}
                          onChange={(e) => setJobForm({ ...jobForm, deliveryChannel: e.target.value })}
                          className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Delivery To</label>
                        <input
                          value={jobForm.deliveryTo}
                          onChange={(e) => setJobForm({ ...jobForm, deliveryTo: e.target.value })}
                          className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                        />
                      </div>
                    </div>

                    {jobError && (
                      <div className="text-xs text-linear-error">{jobError}</div>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => {
                          setEditingJob(null);
                          setJobForm(null);
                        }}
                        className="px-3 py-1.5 text-sm text-linear-text-secondary hover:text-linear-text transition-colors"
                      >
                        Clear
                      </button>
                      <button
                        onClick={saveJob}
                        disabled={savingJob}
                        className="px-3 py-1.5 bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium rounded-md transition-colors disabled:opacity-60 disabled:cursor-wait"
                      >
                        {savingJob ? "Saving… (~30s)" : "Save Job"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 text-sm text-linear-text-tertiary">
                    Select a job from the list below or click <strong>New Job</strong>.
                  </div>
                )}
              </div>
              {renderCronBulkBar(cronJobs)}
              <div className="rounded-lg border border-linear-border bg-linear-bg overflow-hidden">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-linear-border bg-linear-bg-tertiary">
                      <th className="w-8 pl-4 py-2.5">{renderCronBulkHeaderCheckbox(cronJobs.map((j) => j.id))}</th>
                      <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Name</th>
                      <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Schedule</th>
                      <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Enabled</th>
                      <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cronJobs.map((job) => (
                      <tr key={job.id} className="border-b border-linear-border last:border-0 hover:bg-linear-bg-hover">
                        <td className="w-8 pl-4 py-3">{renderCronBulkCheckbox(job.id)}</td>
                        <td className="px-4 py-3 text-sm text-linear-text">{job.name}</td>
                        <td className="px-4 py-3 text-sm text-linear-text-secondary">{formatSchedule(job)}</td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => toggleJob(job)}
                            className={`px-2 py-1 rounded text-xs ${job.enabled ? "bg-linear-success/20 text-linear-success" : "bg-linear-text-tertiary/20 text-linear-text-tertiary"}`}
                          >
                            {job.enabled ? "On" : "Off"}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => {
                              setSelectedCronJob(job);
                              fetchCronRuns(job.id);
                            }}
                            className="text-xs text-linear-accent hover:text-linear-accent/80 mr-3"
                          >
                            Runs
                          </button>
                          <button
                            onClick={() => runJobNow(job)}
                            disabled={runningJobId !== null}
                            className="text-xs text-linear-success hover:text-linear-success/80 mr-3 disabled:opacity-50"
                          >
                            {runningJobId === job.id ? "Firing…" : "Run"}
                          </button>
                          <button
                            onClick={() => openJobEditor(job)}
                            className="text-xs text-linear-text-secondary hover:text-linear-text mr-3"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => deleteJob(job.id)}
                            className="text-xs text-linear-error hover:text-linear-error/80"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                    {cronJobs.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-sm text-linear-text-tertiary">
                          No jobs found
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

            </div>
            )}

            {cronSource !== "openclaw" && (
              <div className="p-4 space-y-4 max-h-[70vh] overflow-y-auto">
                {hermesError && (
                  <div className="px-3 py-2 rounded-md bg-linear-error/10 border border-linear-error/30 text-xs text-linear-error">
                    {hermesError}
                  </div>
                )}
                {hermesLoading && (
                  <div className="text-sm text-linear-text-tertiary">Loading Hermes jobs…</div>
                )}
                {(() => {
                  const inst = hermesInstances.find((i) => i.id === cronSource);
                  if (!inst) return null;
                  if (!inst.online) {
                    return (
                      <div className="rounded-lg border border-linear-border bg-linear-bg p-4 text-sm text-linear-text-tertiary">
                        Hermes on {inst.name.replace("Hermes — ", "")} is unreachable ({inst.error}). Check that the machine is online, then hit Refresh.
                      </div>
                    );
                  }
                  return (
                    <>
                      <div className="flex items-center justify-between">
                        <div className="text-xs text-linear-text-tertiary">
                          {inst.jobs.length} job{inst.jobs.length === 1 ? "" : "s"} on {inst.name}
                        </div>
                        <button
                          onClick={fetchHermesCrons}
                          disabled={hermesBusy || hermesLoading}
                          className="text-xs text-linear-accent hover:text-linear-accent/80 disabled:opacity-50"
                        >
                          Refresh
                        </button>
                      </div>
                      {hermesJobForm && (
                        <div className="rounded-lg border border-linear-border bg-linear-bg-secondary">
                          <div className="px-4 py-2 border-b border-linear-border text-xs font-medium text-linear-text-secondary">
                            {hermesEditingId ? `Edit Job (${hermesEditingId}) on ${inst.name}` : `New Job on ${inst.name}`}
                          </div>
                          <div className="p-4 space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <div>
                                <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Name</label>
                                <input
                                  value={hermesJobForm.name}
                                  onChange={(e) => setHermesJobForm({ ...hermesJobForm, name: e.target.value })}
                                  className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                                  placeholder="my-daily-job"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Schedule</label>
                                <input
                                  value={hermesJobForm.schedule}
                                  onChange={(e) => setHermesJobForm({ ...hermesJobForm, schedule: e.target.value })}
                                  className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                                  placeholder="0 9 * * *  or  30m  or  every 2h"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Prompt / task instruction</label>
                              <textarea
                                value={hermesJobForm.prompt}
                                onChange={(e) => setHermesJobForm({ ...hermesJobForm, prompt: e.target.value })}
                                rows={4}
                                className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text resize-y"
                                placeholder="Self-contained prompt the agent runs on each tick…"
                              />
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <div>
                                <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Deliver to</label>
                                <input
                                  value={hermesJobForm.deliver}
                                  onChange={(e) => setHermesJobForm({ ...hermesJobForm, deliver: e.target.value })}
                                  className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                                  placeholder="origin | local | telegram"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Repeat (blank = forever)</label>
                                <input
                                  value={hermesJobForm.repeat}
                                  onChange={(e) => setHermesJobForm({ ...hermesJobForm, repeat: e.target.value })}
                                  className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                                  placeholder="e.g. 5"
                                />
                              </div>
                            </div>
                            {!hermesEditingId && (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                                <div>
                                  <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Script (no-agent mode, optional)</label>
                                  <input
                                    value={hermesJobForm.script}
                                    onChange={(e) => setHermesJobForm({ ...hermesJobForm, script: e.target.value })}
                                    className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                                    placeholder="script in ~/.hermes/scripts/ — stdout delivered verbatim"
                                  />
                                </div>
                                <div className="flex items-center gap-2 pb-2">
                                  <input
                                    type="checkbox"
                                    checked={hermesJobForm.noAgent}
                                    onChange={(e) => setHermesJobForm({ ...hermesJobForm, noAgent: e.target.checked })}
                                    className="accent-current"
                                  />
                                  <label className="text-xs text-linear-text-secondary">No agent — run script directly, deliver stdout</label>
                                </div>
                              </div>
                            )}
                            {/* Model override — available for both create and edit.
                                Empty = clear the override and use the instance default. */}
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Model (validated list — auto-refreshed)</label>
                                <select
                                  value={(() => {
                                    const known = wakeModels.some((m) => m.value === hermesJobForm.model);
                                    return known ? hermesJobForm.model : "__custom__";
                                  })()}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    if (v === "__custom__") return;
                                    setHermesJobForm({ ...hermesJobForm, model: v });
                                  }}
                                  className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                                >
                                  {wakeModels.map((m) => (
                                    <option key={m.value || "__default__"} value={m.value}>
                                      {m.label}
                                    </option>
                                  ))}
                                  {hermesJobForm.model && !wakeModels.some((m) => m.value === hermesJobForm.model) && (
                                    <option value="__custom__">
                                      {hermesJobForm.model} (current override — not in validated list)
                                    </option>
                                  )}
                                </select>
                                {hermesJobForm.model && !wakeModels.some((m) => m.value === hermesJobForm.model) && (
                                  <button
                                    onClick={() => setHermesJobForm({ ...hermesJobForm, model: "" })}
                                    className="mt-1 text-[11px] text-linear-error hover:text-linear-error/80"
                                  >
                                    Reset to instance default
                                  </button>
                                )}
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Provider (optional)</label>
                                <input
                                  value={hermesJobForm.provider}
                                  onChange={(e) => setHermesJobForm({ ...hermesJobForm, provider: e.target.value })}
                                  list="hermes-provider-suggestions"
                                  className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                                  placeholder="e.g. custom:mac — empty = instance default"
                                />
                              </div>
                            </div>
                            <datalist id="hermes-provider-suggestions">
                              <option value="custom" />
                              <option value="custom:mac" />
                              <option value="custom:local" />
                            </datalist>
                            {hermesEditingId && (
                              <div className="text-[11px] text-linear-text-tertiary">
                                Edit supports name / schedule / prompt / deliver / repeat / model. Script and skills are managed via the CLI.
                              </div>
                            )}
                            <div className="flex items-center justify-end gap-2">
                              <button
                                onClick={() => {
                                  setHermesJobForm(null);
                                  setHermesEditingId(null);
                                }}
                                className="px-3 py-1.5 text-sm text-linear-text-secondary hover:text-linear-text transition-colors"
                              >
                                Cancel
                              </button>
                              <button
                                onClick={saveHermesJob}
                                disabled={hermesBusy || !hermesJobForm.schedule.trim()}
                                className="px-3 py-1.5 bg-linear-accent hover:bg-linear-accent-hover disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium rounded-md transition-colors"
                              >
                                {hermesEditingId ? "Save Changes" : "Create Job"}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                      {renderCronBulkBar(inst.jobs)}
                      <div className="rounded-lg border border-linear-border bg-linear-bg overflow-hidden">
                        <table className="w-full">
                          <thead>
                            <tr className="border-b border-linear-border bg-linear-bg-tertiary">
                              <th className="w-8 pl-4 py-2.5">{renderCronBulkHeaderCheckbox(inst.jobs.map((j) => j.id))}</th>
                              <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Name</th>
                              <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Schedule</th>
                              <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Status</th>
                              <th className="text-left px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Next run</th>
                              <th className="text-right px-4 py-2.5 text-xs font-medium text-linear-text-secondary uppercase tracking-wider">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {inst.jobs.map((job) => (
                              <tr key={job.id} className="border-b border-linear-border last:border-0 hover:bg-linear-bg-hover">
                                <td className="w-8 pl-4 py-3">{renderCronBulkCheckbox(job.id)}</td>
                                <td className="px-4 py-3 text-sm text-linear-text">
                                  {job.name || job.id}
                                  {job.no_agent && <span className="ml-2 text-[10px] text-linear-text-tertiary font-mono bg-linear-bg-tertiary px-1.5 py-0.5 rounded">script</span>}
                                </td>
                                <td className="px-4 py-3 text-sm text-linear-text-secondary">{formatHermesSchedule(job)}</td>
                                <td className="px-4 py-3">
                                  <button
                                    onClick={() => hermesAction(inst.id, job.enabled ? "pause" : "resume", job.id)}
                                    disabled={hermesBusy}
                                    className={`px-2 py-1 rounded text-xs disabled:opacity-50 ${job.enabled ? "bg-linear-success/20 text-linear-success" : "bg-linear-text-tertiary/20 text-linear-text-tertiary"}`}
                                  >
                                    {job.enabled ? "Active" : "Paused"}
                                  </button>
                                </td>
                                <td className="px-4 py-3 text-sm text-linear-text-secondary">
                                  {job.next_run_at ? new Date(job.next_run_at).toLocaleString() : "—"}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <button
                                    onClick={() => hermesAction(inst.id, "run", job.id)}
                                    disabled={hermesBusy}
                                    className="text-xs text-linear-accent hover:text-linear-accent/80 mr-3 disabled:opacity-50"
                                  >
                                    Run
                                  </button>
                                  <button
                                    onClick={() => {
                                      setHermesEditingId(job.id);
                                      setHermesJobForm({
                                        name: job.name || "",
                                        schedule: job.schedule?.expr || job.schedule_display || "",
                                        prompt: job.prompt || "",
                                        deliver: "origin",
                                        repeat: "",
                                        script: job.script || "",
                                        noAgent: !!job.no_agent,
                                        model: job.model || "",
                                        provider: job.provider || "",
                                      });
                                    }}
                                    disabled={hermesBusy}
                                    className="text-xs text-linear-text-secondary hover:text-linear-text mr-3 disabled:opacity-50"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    onClick={() => hermesAction(inst.id, "remove", job.id)}
                                    disabled={hermesBusy}
                                    className="text-xs text-linear-error hover:text-linear-error/80 disabled:opacity-50"
                                  >
                                    Delete
                                  </button>
                                </td>
                              </tr>
                            ))}
                            {inst.jobs.length === 0 && (
                              <tr>
                                <td colSpan={6} className="px-4 py-8 text-center text-sm text-linear-text-tertiary">
                                  No Hermes jobs found
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </>
                  );
                })()}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Task Detail Modal */}
      {selectedTask && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedTask(null);
              setEditingTaskMode(false);
            }
          }}
        >
          <div
            className="w-full max-w-[calc(100vw-2rem)] max-w-lg bg-linear-bg-secondary rounded-lg border border-linear-border shadow-linear-lg animate-fadeIn max-h-[90vh] flex flex-col"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border flex-shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-linear-text-tertiary font-mono bg-linear-bg-tertiary px-1.5 py-0.5 rounded">
                  {selectedTask.id.slice(0, 6).toUpperCase()}
                </span>
                <span className={`text-xs px-2 py-0.5 rounded ${
                  selectedTask.status === "done" ? "bg-linear-success/20 text-linear-success" :
                  selectedTask.status === "inprogress" ? "bg-linear-accent/20 text-linear-accent" :
                  selectedTask.status === "onhold" ? "bg-linear-error/20 text-linear-error" :
                  "bg-linear-text-tertiary/20 text-linear-text-tertiary"
                }`}>
                  {selectedTask.status === "inprogress" ? "In Progress" : selectedTask.status === "done" ? "Done" : selectedTask.status === "onhold" ? "On Hold" : "To Do"}
                </span>
              </div>
              <div className="flex items-center gap-1">
                {!editingTaskMode && (
                  <button
                    onClick={() => { setEditTaskTitle(selectedTask.title); setEditTaskDesc(selectedTask.description || ""); setEditTaskAssignee(selectedTask.assignee || ""); setEditingTaskMode(true); }}
                    className="px-2 py-1 text-xs rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary"
                  >
                    Edit
                  </button>
                )}
                <button onClick={() => { setSelectedTask(null); setEditingTaskMode(false); }} className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary">
                  <Icons.x />
                </button>
              </div>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto flex-1 min-h-0">
              {editingTaskMode ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Title</label>
                    <input
                      value={editTaskTitle}
                      onChange={(e) => setEditTaskTitle(e.target.value)}
                      className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text"
                      placeholder="Task title"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-1.5">Description</label>
                    <textarea
                      value={editTaskDesc}
                      onChange={(e) => setEditTaskDesc(e.target.value)}
                      rows={4}
                      className="w-full px-3 py-2 bg-linear-bg border border-linear-border rounded-md text-sm text-linear-text resize-y"
                      placeholder="Add a description..."
                    />
                  </div>
                  <div className="flex items-center gap-2 justify-end">
                    <button
                      onClick={() => setEditingTaskMode(false)}
                      className="px-3 py-1.5 text-sm rounded-md border border-linear-border text-linear-text-secondary hover:text-linear-text hover:bg-linear-bg-tertiary"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => handleUpdateTask(selectedTask.id, { title: editTaskTitle.trim() || selectedTask.title, description: editTaskDesc.trim() || undefined, assignee: editTaskAssignee || undefined })}
                      className="px-3 py-1.5 text-sm rounded-md bg-linear-accent text-white hover:bg-linear-accent/90"
                    >
                      Save
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <h2 className="text-lg font-medium text-linear-text">{selectedTask.title}</h2>
                  {selectedTask.description ? (
                    <p className="text-sm text-linear-text-secondary whitespace-pre-wrap">{selectedTask.description}</p>
                  ) : (
                    <p className="text-sm text-linear-text-tertiary italic">No description</p>
                  )}
                  <div className="flex items-center gap-4 text-xs text-linear-text-tertiary">
                    <span>Created: {new Date(selectedTask.createdAt).toLocaleString()}</span>
                    {selectedTask.completedAt && (
                      <span>Completed: {new Date(selectedTask.completedAt).toLocaleString()}</span>
                    )}
                    {selectedTask.assignee && (
                      <span
                        className="px-2 py-0.5 rounded border"
                        style={getAssigneeBadgeStyle(selectedTask.assignee)}
                      >
                        Assigned to: {selectedTask.assignee}
                      </span>
                    )}
                  </div>
                  {selectedTask.status !== "done" && (
                    <SummonControls key={selectedTask.id} taskId={selectedTask.id} onSummoned={fetchTasks} />
                  )}
                  {selectedTask.history && selectedTask.history.length > 0 && (
                    <div>
                      <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-2">Activity</div>
                      <div className="space-y-1.5 border-l-2 border-linear-border pl-3">
                        {[...selectedTask.history].sort((a, b) => (a.at < b.at ? 1 : -1)).map((h, i) => {
                          const label = h.note
                            ? h.note
                            : h.from && h.to
                            ? `${h.from === "todo" ? "To Do" : h.from === "inprogress" ? "In Progress" : h.from === "onhold" ? "On Hold" : "Done"} → ${h.to === "todo" ? "To Do" : h.to === "inprogress" ? "In Progress" : h.to === "onhold" ? "On Hold" : "Done"}`
                            : "Status change";
                          return (
                            <div key={i} className="flex items-baseline gap-2 text-xs">
                              <span className="text-linear-text-tertiary whitespace-nowrap font-mono text-[10px]">
                                {new Date(h.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                              </span>
                              <span className="text-linear-text-secondary">{label}</span>
                              <span className="text-linear-text-tertiary">· {h.by === "kanban-ui" ? "Kevin" : h.by}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {selectedTask.notes && (
                    <div>
                      <div className="text-xs font-medium text-linear-text-secondary uppercase tracking-wider mb-2">Notes</div>
                      <div className="rounded-md border border-linear-border bg-linear-bg-tertiary/60 px-3 py-2 space-y-2">
                        {selectedTask.notes.split(/\n\n+/).filter(Boolean).map((note, i) => {
                          const m = /^\[(\d{4}-\d{2}-\d{2})[^\]]*\]\s*([\s\S]*)$/.exec(note);
                          const ts = m ? new Date(m[1] + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : null;
                          const body = m ? m[2] : note;
                          return (
                            <div key={i} className="text-sm text-linear-text-secondary whitespace-pre-wrap">
                              {ts && <span className="text-[10px] font-mono text-linear-text-tertiary mr-1.5">{ts}</span>}
                              {body}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div className="border-t border-linear-border pt-3">
                    {renderAttachments("tasks", selectedTask.id, selectedTask.attachments)}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Schedule Day Modal */}
      {selectedScheduleDay && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelectedScheduleDay(null); }}>
          <div className="w-full max-w-2xl bg-linear-bg-secondary rounded-lg border border-linear-border shadow-linear-lg max-h-[80vh] overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border">
              <div className="text-sm font-medium text-linear-text">
                {parseLocalDate(selectedScheduleDay).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric" })}
              </div>
              <button onClick={() => setSelectedScheduleDay(null)} className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary">
                <Icons.x />
              </button>
            </div>
            <div className="p-4 overflow-y-auto max-h-[calc(80vh-56px)]">
              {(() => {
                const dayData = scheduleCalendarData[selectedScheduleDay] || { scheduled: [], runs: [] };
                const items = [
                  ...dayData.scheduled.map((x: any) => ({ ...x, _kind: 'scheduled' })),
                  ...dayData.runs.map((x: any) => ({ ...x, _kind: 'run' })),
                ].sort((a: any, b: any) => (a.timeMs || 0) - (b.timeMs || 0));
                if (items.length === 0) {
                  return <div className="text-sm text-linear-text-tertiary">No tasks for this day.</div>;
                }
                return (
                  <div className="space-y-2">
                    {items.map((item: any, idx: number) => (
                      <button
                        key={`${item.id}-${item.timeMs}-${idx}`}
                        onClick={() => {
                          const m = /^(mac|pc|mark|rich):(.+)$/.exec(item.id || "");
                          if (m) {
                            setSelectedScheduleDay(null);
                            openHermesJobDetail(m[1] as HermesSource, m[2]);
                            return;
                          }
                          const fullJob = cronJobs.find((cj) => cj.id === item.id);
                          if (fullJob) {
                            setSelectedScheduleDay(null);
                            setSelectedCronJob(fullJob);
                          }
                        }}
                        className={`w-full text-left rounded border px-3 py-2 hover:opacity-90 ${colorForName(item.name || 'task')}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-medium truncate">{item.name}</div>
                          <div className="text-[10px] text-linear-text-tertiary whitespace-nowrap">{item.timeMs ? new Date(item.timeMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—'}</div>
                        </div>
                        <div className="mt-1 text-[10px]">
                          <span className={item._kind === 'run' ? 'text-linear-success' : item.enabled === false ? 'text-linear-text-tertiary' : 'text-linear-accent'}>{item._kind === 'run' ? 'Ran' : 'Scheduled'}</span>
                          {item._kind === 'scheduled' && item.enabled === false && (
                            <span className="text-linear-text-tertiary"> · off</span>
                          )}
                          {item.source && item.source !== 'openclaw' && (
                            <span className={hermesSourceText(item.source)}> · Hermes {hermesSourceLabel(item.source)}</span>
                          )}
                          {item.status && <span className="text-linear-text-secondary"> · {item.status}</span>}
                          {item.summary && <span className="text-linear-text-secondary"> · {item.summary}</span>}
                        </div>
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Schedule Job Detail Modal */}
      {selectedCronJob && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelectedCronJob(null); }}>
          <div className="w-full max-w-2xl bg-linear-bg-secondary rounded-lg border border-linear-border shadow-linear-lg animate-fadeIn max-h-[80vh] overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 px-4 py-3 border-b border-linear-border">
              <div className="flex items-center gap-2 min-w-0 grow basis-48">
                <span className="text-sm font-medium text-linear-text truncate min-w-0">{selectedCronJob.name}</span>
                <span className={`text-xs px-2 py-0.5 rounded ${selectedCronJob.enabled ? "bg-linear-success/20 text-linear-success" : "bg-linear-text-tertiary/20 text-linear-text-tertiary"}`}>
                  {selectedCronJob.enabled ? "Enabled" : "Disabled"}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0 ml-auto">
                <button
                  onClick={() => {
                    const jobToEdit = selectedCronJob;
                    setSelectedCronJob(null);
                    openJobEditor(jobToEdit);
                  }}
                  className="px-2.5 py-1 text-xs rounded border border-linear-border bg-linear-bg-tertiary text-linear-text-secondary hover:text-linear-text hover:border-linear-accent/50"
                >
                  Edit Job
                </button>
                <button onClick={() => setSelectedCronJob(null)} className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary">
                  <Icons.x />
                </button>
              </div>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto max-h-[calc(80vh-56px)]">
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <div className="text-xs text-linear-text-tertiary uppercase mb-1">Schedule</div>
                  <div className="text-linear-text font-mono text-xs bg-linear-bg-tertiary px-2 py-1 rounded">
                    {selectedCronJob.schedule?.kind === "cron" ? selectedCronJob.schedule.expr :
                     selectedCronJob.schedule?.kind === "every" ? `Every ${Math.round((selectedCronJob.schedule.everyMs || 0) / 60000)} min` :
                     selectedCronJob.schedule?.kind === "at" ? `At ${selectedCronJob.schedule.at}` : "Unknown"}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-linear-text-tertiary uppercase mb-1">Session Target</div>
                  <div className="text-linear-text">{selectedCronJob.sessionTarget || "isolated"}</div>
                </div>
                <div>
                  <div className="text-xs text-linear-text-tertiary uppercase mb-1">Last Run</div>
                  <div className="text-linear-text">{selectedCronJob.state?.lastRunAtMs ? new Date(selectedCronJob.state.lastRunAtMs).toLocaleString() : "Never"}</div>
                </div>
                <div>
                  <div className="text-xs text-linear-text-tertiary uppercase mb-1">Last Status</div>
                  <div className={selectedCronJob.state?.lastStatus === "ok" ? "text-linear-success" : selectedCronJob.state?.lastStatus === "error" ? "text-linear-error" : "text-linear-text-tertiary"}>
                    {selectedCronJob.state?.lastStatus || "N/A"}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-linear-text-tertiary uppercase mb-1">Next Run</div>
                  <div className="text-linear-text">{selectedCronJob.state?.nextRunAtMs ? new Date(selectedCronJob.state.nextRunAtMs).toLocaleString() : "N/A"}</div>
                </div>
                <div>
                  <div className="text-xs text-linear-text-tertiary uppercase mb-1">Delivery</div>
                  <div className="text-linear-text">{selectedCronJob.delivery?.mode || "none"} → {selectedCronJob.delivery?.channel || "N/A"}</div>
                </div>
              </div>
              <div>
                <div className="text-xs text-linear-text-tertiary uppercase mb-1">Payload Message</div>
                <pre className="text-xs text-linear-text-secondary whitespace-pre-wrap bg-linear-bg-tertiary p-3 rounded max-h-48 overflow-y-auto">
                  {selectedCronJob.payload?.message || "No message"}
                </pre>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="text-xs text-linear-text-tertiary uppercase">Recent Runs</div>
                  <button
                    onClick={() => selectedCronJob?.id && fetchCronRuns(selectedCronJob.id)}
                    className="px-2 py-1 text-xs rounded border border-linear-border bg-linear-bg-tertiary text-linear-text-secondary hover:text-linear-text"
                  >
                    Refresh
                  </button>
                </div>
                <div className="border border-linear-border rounded overflow-hidden">
                  {loadingCronRuns ? (
                    <div className="p-3 text-xs text-linear-text-tertiary">Loading run history…</div>
                  ) : selectedCronRuns.length === 0 ? (
                    <div className="p-3 text-xs text-linear-text-tertiary">No recorded runs yet.</div>
                  ) : (
                    <div className="max-h-64 overflow-y-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-linear-bg-tertiary text-linear-text-tertiary sticky top-0">
                          <tr>
                            <th className="text-left px-2 py-2">Time</th>
                            <th className="text-left px-2 py-2">Status</th>
                            <th className="text-right px-2 py-2">Duration</th>
                            <th className="text-left px-2 py-2">Summary</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedCronRuns.map((run, idx) => {
                            const runAt = run.runAtMs || run.ts || 0;
                            const status = run.status || run.action || "unknown";
                            const statusClass = status === "ok"
                              ? "text-linear-success"
                              : status === "error"
                                ? "text-linear-error"
                                : "text-linear-text-secondary";
                            return (
                              <tr key={`${runAt}-${idx}`} className="border-t border-linear-border/50 align-top">
                                <td className="px-2 py-2 whitespace-nowrap text-linear-text-secondary">{runAt ? new Date(runAt).toLocaleString() : "—"}</td>
                                <td className={`px-2 py-2 whitespace-nowrap font-medium ${statusClass}`}>{status}</td>
                                <td className="px-2 py-2 text-right whitespace-nowrap text-linear-text-secondary">{typeof run.durationMs === "number" ? `${Math.round(run.durationMs / 1000)}s` : "—"}</td>
                                <td className="px-2 py-2 text-linear-text-secondary">{run.summary || "—"}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {selectedCronJob.state?.lastError && (
                <div>
                  <div className="text-xs text-linear-error uppercase mb-1">Last Error</div>
                  <pre className="text-xs text-linear-error/80 whitespace-pre-wrap bg-linear-error/10 p-3 rounded">
                    {selectedCronJob.state.lastError}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Hermes Cron Job Detail Modal */}
      {selectedHermesJob && (() => {
        const inst = hermesInstances.find((i) => i.id === selectedHermesJob.source);
        const hj = inst?.jobs.find((j) => j.id === selectedHermesJob.id);
        return (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelectedHermesJob(null); }}>
            <div className="w-full max-w-2xl bg-linear-bg-secondary rounded-lg border border-linear-border shadow-linear-lg animate-fadeIn max-h-[80vh] overflow-hidden" onClick={(e) => e.stopPropagation()}>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 px-4 py-3 border-b border-linear-border">
                <div className="flex items-center gap-2 min-w-0 grow basis-48">
                  <span className="text-sm font-medium text-linear-text truncate min-w-0">{hj?.name || selectedHermesJob.id}</span>
                  <span className={`text-xs px-2 py-0.5 rounded border shrink-0 ${hermesSourceBorder(selectedHermesJob.source)} ${hermesSourceText(selectedHermesJob.source)}`}>
                    Hermes {hermesSourceLabel(selectedHermesJob.source)}
                  </span>
                  {hj && (
                    <span className={`text-xs px-2 py-0.5 rounded shrink-0 ${hj.enabled ? "bg-linear-success/20 text-linear-success" : "bg-linear-text-tertiary/20 text-linear-text-tertiary"}`}>
                      {hj.enabled ? "Active" : "Paused"}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0 ml-auto">
                  {hj && (
                    <>
                      <button
                        onClick={() => hermesAction(selectedHermesJob.source, "run", hj.id)}
                        disabled={hermesBusy}
                        className="px-2.5 py-1 text-xs rounded border border-linear-border bg-linear-bg-tertiary text-linear-accent hover:border-linear-accent/50 disabled:opacity-50"
                      >
                        Run
                      </button>
                      <button
                        onClick={() => hermesAction(selectedHermesJob.source, hj.enabled ? "pause" : "resume", hj.id)}
                        disabled={hermesBusy}
                        className="px-2.5 py-1 text-xs rounded border border-linear-border bg-linear-bg-tertiary text-linear-text-secondary hover:text-linear-text hover:border-linear-accent/50 disabled:opacity-50"
                      >
                        {hj.enabled ? "Pause" : "Resume"}
                      </button>
                      <button
                        onClick={() => {
                          setSelectedHermesJob(null);
                          setCronSource(selectedHermesJob.source);
                          setShowCronManager(true);
                          setHermesEditingId(hj.id);
                          setHermesJobForm({
                            name: hj.name || "",
                            schedule: hj.schedule?.expr || hj.schedule_display || "",
                            prompt: hj.prompt || "",
                            deliver: "origin",
                            repeat: "",
                            script: hj.script || "",
                            noAgent: !!hj.no_agent,
                            model: hj.model || "",
                            provider: hj.provider || "",
                          });
                        }}
                        className="px-2.5 py-1 text-xs rounded border border-linear-border bg-linear-bg-tertiary text-linear-text-secondary hover:text-linear-text hover:border-linear-accent/50"
                      >
                        Edit Job
                      </button>
                      <button
                        onClick={async () => {
                          await hermesAction(selectedHermesJob.source, "remove", hj.id);
                          setSelectedHermesJob(null);
                        }}
                        disabled={hermesBusy}
                        className="px-2.5 py-1 text-xs rounded border border-linear-border bg-linear-bg-tertiary text-linear-error hover:border-linear-error/50 disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </>
                  )}
                  <button onClick={() => setSelectedHermesJob(null)} className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary">
                    <Icons.x />
                  </button>
                </div>
              </div>
              <div className="p-4 space-y-4 overflow-y-auto max-h-[calc(80vh-56px)]">
                {!hj ? (
                  <div className="text-sm text-linear-text-tertiary">This job no longer exists on Hermes {hermesSourceLabel(selectedHermesJob.source)}.</div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <div className="text-xs text-linear-text-tertiary uppercase mb-1">Schedule</div>
                        <div className="text-linear-text font-mono text-xs bg-linear-bg-tertiary px-2 py-1 rounded">{formatHermesSchedule(hj)}</div>
                      </div>
                      <div>
                        <div className="text-xs text-linear-text-tertiary uppercase mb-1">Next Run</div>
                        <div className="text-linear-text">{hj.next_run_at ? new Date(hj.next_run_at).toLocaleString() : "—"}</div>
                      </div>
                      <div>
                        <div className="text-xs text-linear-text-tertiary uppercase mb-1">Last Run</div>
                        <div className="text-linear-text">{hj.last_run_at ? new Date(hj.last_run_at).toLocaleString() : "Never"}</div>
                      </div>
                      <div>
                        <div className="text-xs text-linear-text-tertiary uppercase mb-1">Last Status</div>
                        <div className={hj.last_status === "ok" ? "text-linear-success" : hj.last_status === "error" ? "text-linear-error" : "text-linear-text-tertiary"}>
                          {hj.last_status || "N/A"}
                        </div>
                      </div>
                      <div>
                        <div className="text-xs text-linear-text-tertiary uppercase mb-1">Model</div>
                        <div className="text-linear-text">{hj.model || "default"}{hj.provider ? ` (${hj.provider})` : ""}</div>
                      </div>
                      <div>
                        <div className="text-xs text-linear-text-tertiary uppercase mb-1">Delivery</div>
                        <div className="text-linear-text">{hj.deliver || "origin"}</div>
                      </div>
                      {typeof hj.repeat?.completed === "number" && (
                        <div>
                          <div className="text-xs text-linear-text-tertiary uppercase mb-1">Completed Runs</div>
                          <div className="text-linear-text">{hj.repeat.completed}{hj.repeat?.times ? ` of ${hj.repeat.times}` : ""}</div>
                        </div>
                      )}
                      {hj.workdir && (
                        <div className="col-span-2">
                          <div className="text-xs text-linear-text-tertiary uppercase mb-1">Workdir</div>
                          <div className="text-linear-text font-mono text-xs">{hj.workdir}</div>
                        </div>
                      )}
                      {hj.script && (
                        <div className="col-span-2">
                          <div className="text-xs text-linear-text-tertiary uppercase mb-1">Script{hj.no_agent ? " (no-agent)" : ""}</div>
                          <div className="text-linear-text font-mono text-xs bg-linear-bg-tertiary px-2 py-1 rounded">{hj.script}</div>
                        </div>
                      )}
                    </div>
                    {hj.prompt && (
                      <div>
                        <div className="text-xs text-linear-text-tertiary uppercase mb-1">Prompt</div>
                        <pre className="text-xs text-linear-text-secondary whitespace-pre-wrap bg-linear-bg-tertiary p-3 rounded max-h-48 overflow-y-auto">
                          {hj.prompt}
                        </pre>
                      </div>
                    )}
                    {hj.last_error && (
                      <div>
                        <div className="text-xs text-linear-error uppercase mb-1">Last Error</div>
                        <pre className="text-xs text-linear-error/80 whitespace-pre-wrap bg-linear-error/10 p-3 rounded">
                          {hj.last_error}
                        </pre>
                      </div>
                    )}
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <div className="text-xs text-linear-text-tertiary uppercase">Run History</div>
                        <button
                          onClick={() => fetchHermesRuns(selectedHermesJob.source, selectedHermesJob.id)}
                          className="px-2 py-1 text-xs rounded border border-linear-border bg-linear-bg-tertiary text-linear-text-secondary hover:text-linear-text"
                        >
                          Refresh
                        </button>
                      </div>
                      <div className="border border-linear-border rounded overflow-hidden">
                        {loadingHermesRuns ? (
                          <div className="p-3 text-xs text-linear-text-tertiary">Loading run history…</div>
                        ) : hermesRuns.length === 0 ? (
                          <div className="p-3 text-xs text-linear-text-tertiary">No recorded runs.</div>
                        ) : (
                          <div className="max-h-64 overflow-y-auto">
                            <table className="w-full text-xs">
                              <thead className="bg-linear-bg-tertiary text-linear-text-tertiary sticky top-0">
                                <tr>
                                  <th className="text-left px-2 py-2">Time</th>
                                  <th className="text-left px-2 py-2">Status</th>
                                  <th className="text-left px-2 py-2">Detail</th>
                                </tr>
                              </thead>
                              <tbody>
                                {selectedHermesJob.source === "mac" || selectedHermesJob.source === "mark"
                                  ? [...hermesRuns].reverse().map((r: any, idx: number) => (
                                      <tr key={`${r.ts}-${idx}`} className="border-t border-linear-border/50 align-top">
                                        <td className="px-2 py-2 whitespace-nowrap text-linear-text-secondary">{r.ts ? new Date(r.ts).toLocaleString() : "—"}</td>
                                        <td className="px-2 py-2 text-linear-success">ran</td>
                                        <td className="px-2 py-2 text-linear-text-secondary font-mono">{r.file || "—"}</td>
                                      </tr>
                                    ))
                                  : hermesRuns.map((r: any, idx: number) => (
                                      <tr key={`${r.id}-${idx}`} className="border-t border-linear-border/50 align-top">
                                        <td className="px-2 py-2 whitespace-nowrap text-linear-text-secondary">{r.started_at ? new Date(r.started_at).toLocaleString() : "—"}</td>
                                        <td className={`px-2 py-2 whitespace-nowrap font-medium ${r.status === "succeeded" || r.status === "ok" ? "text-linear-success" : r.status === "failed" || r.status === "error" ? "text-linear-error" : "text-linear-text-secondary"}`}>
                                          {r.status || "unknown"}
                                        </td>
                                        <td className="px-2 py-2 text-linear-text-secondary">{r.error || (r.finished_at ? `finished ${new Date(r.finished_at).toLocaleTimeString()}` : "—")}</td>
                                      </tr>
                                    ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* KPI Daily Drilldown Modal */}
      {selectedKpiDate && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-start sm:items-center justify-center z-50 p-2 sm:p-3 overflow-y-auto"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedKpiDate(null);
              setSelectedKpiPost(null);
            }
          }}
        >
          <div className="w-full max-w-5xl max-h-[92dvh] bg-linear-bg-secondary rounded-lg border border-linear-border shadow-linear-lg animate-fadeIn overflow-y-auto lg:overflow-hidden my-2" onMouseDown={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border">
              <div>
                <div className="text-sm font-medium text-linear-text">KPI Drilldown — {new Date(selectedKpiDate + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</div>
                <div className="text-xs text-linear-text-tertiary">{selectedKpiPosts.length} posts</div>
              </div>
              <button onClick={() => { setSelectedKpiDate(null); setSelectedKpiPost(null); }} className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary">
                <Icons.x />
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-0">
              <div className="lg:border-r border-linear-border max-h-none lg:max-h-[calc(92dvh-64px)] overflow-y-visible lg:overflow-y-auto">
                <div className="overflow-x-auto">
                <table className="w-full min-w-[520px]">
                  <thead className="sticky top-0 bg-linear-bg-tertiary border-b border-linear-border">
                    <tr>
                      <th className="text-left px-3 py-2 text-[11px] font-medium text-linear-text-secondary uppercase">Time</th>
                      <th className="text-left px-3 py-2 text-[11px] font-medium text-linear-text-secondary uppercase">Post</th>
                      <th className="text-right px-3 py-2 text-[11px] font-medium text-linear-text-secondary uppercase">Impr</th>
                      <th className="text-right px-3 py-2 text-[11px] font-medium text-linear-text-secondary uppercase">Eng%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedKpiPosts.length === 0 ? (
                      <tr><td colSpan={4} className="px-3 py-8 text-center text-sm text-linear-text-tertiary">No posts found for this date.</td></tr>
                    ) : selectedKpiPosts.map((post) => {
                      const m = post.public_metrics || ({} as any);
                      const eng = (m.like_count || 0) + (m.reply_count || 0) + (m.retweet_count || 0) + (m.quote_count || 0) + (m.bookmark_count || 0);
                      const imp = m.impression_count || 0;
                      const rate = imp > 0 ? (eng / imp) * 100 : 0;
                      const isSelected = selectedKpiPost?.id === post.id;
                      return (
                        <tr key={post.id} onClick={() => setSelectedKpiPost(post)} className={`border-b border-linear-border cursor-pointer hover:bg-linear-bg-hover ${isSelected ? 'bg-linear-bg-tertiary' : ''}`}>
                          <td className="px-3 py-2 text-xs text-linear-text-secondary whitespace-nowrap">{new Date(post.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</td>
                          <td className="px-3 py-2 text-xs text-linear-text line-clamp-2 max-w-[280px]">{post.text}</td>
                          <td className="px-3 py-2 text-xs text-linear-text text-right">{new Intl.NumberFormat().format(imp)}</td>
                          <td className="px-3 py-2 text-xs text-linear-text text-right">{rate.toFixed(2)}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </div>

              <div className="max-h-none lg:max-h-[calc(92dvh-64px)] overflow-y-visible lg:overflow-y-auto p-4 space-y-3">
                {selectedKpiPost ? (() => {
                  const m = selectedKpiPost.public_metrics || ({} as any);
                  const eng = (m.like_count || 0) + (m.reply_count || 0) + (m.retweet_count || 0) + (m.quote_count || 0) + (m.bookmark_count || 0);
                  const imp = m.impression_count || 0;
                  return (
                    <>
                      <div className="flex items-center justify-between gap-3">
                        <div className="text-xs text-linear-text-tertiary">{new Date(selectedKpiPost.created_at).toLocaleString()}</div>
                        {selectedKpiPost.id && (
                          <a
                            href={`https://x.com/i/web/status/${selectedKpiPost.id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-linear-accent hover:underline"
                          >
                            Open on X ↗
                          </a>
                        )}
                      </div>
                      <div className="bg-linear-bg-tertiary rounded-lg p-3 text-sm text-linear-text whitespace-pre-wrap">{selectedKpiPost.text}</div>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="rounded border border-linear-border bg-linear-bg-tertiary p-2"><span className="text-linear-text-tertiary">Impressions</span><div className="text-linear-text font-medium">{new Intl.NumberFormat().format(imp)}</div></div>
                        <div className="rounded border border-linear-border bg-linear-bg-tertiary p-2"><span className="text-linear-text-tertiary">Engagement Rate</span><div className="text-linear-text font-medium">{imp > 0 ? ((eng / imp) * 100).toFixed(2) : '0.00'}%</div></div>
                        <div className="rounded border border-linear-border bg-linear-bg-tertiary p-2"><span className="text-linear-text-tertiary">Likes</span><div className="text-linear-text font-medium">{m.like_count || 0}</div></div>
                        <div className="rounded border border-linear-border bg-linear-bg-tertiary p-2"><span className="text-linear-text-tertiary">Replies</span><div className="text-linear-text font-medium">{m.reply_count || 0}</div></div>
                        <div className="rounded border border-linear-border bg-linear-bg-tertiary p-2"><span className="text-linear-text-tertiary">Retweets</span><div className="text-linear-text font-medium">{m.retweet_count || 0}</div></div>
                        <div className="rounded border border-linear-border bg-linear-bg-tertiary p-2"><span className="text-linear-text-tertiary">Quotes</span><div className="text-linear-text font-medium">{m.quote_count || 0}</div></div>
                        <div className="rounded border border-linear-border bg-linear-bg-tertiary p-2"><span className="text-linear-text-tertiary">Bookmarks</span><div className="text-linear-text font-medium">{m.bookmark_count || 0}</div></div>
                        <div className="rounded border border-linear-border bg-linear-bg-tertiary p-2"><span className="text-linear-text-tertiary">Total Engagements</span><div className="text-linear-text font-medium">{eng}</div></div>
                      </div>
                    </>
                  );
                })() : (
                  <div className="h-full flex items-center justify-center text-sm text-linear-text-tertiary">Select a post on the left to view full metrics.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Twitter Detail Modal */}
      {selectedTweet && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-3"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedTweet(null);
              setEditingTweetText(null);
            }
          }}
        >
          <div className="w-full max-w-[calc(100vw-2rem)] max-w-lg max-h-[90vh] min-w-[360px] min-h-[320px] bg-linear-bg-secondary rounded-lg border border-linear-border shadow-linear-lg animate-fadeIn overflow-auto resize" onMouseDown={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b border-linear-border">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-linear-text">{selectedTweet.filename}</span>
                <span className={`text-xs px-2 py-0.5 rounded ${selectedTweet.status === "posted" ? "bg-linear-success/20 text-linear-success" : "bg-linear-text-tertiary/20 text-linear-text-tertiary"}`}>
                  {selectedTweet.status === "posted" ? "Posted" : "Queued"}
                </span>
              </div>
              <button onClick={() => { setSelectedTweet(null); setEditingTweetText(null); }} className="p-1 rounded hover:bg-linear-bg-tertiary text-linear-text-tertiary hover:text-linear-text-secondary">
                <Icons.x />
              </button>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto max-h-[calc(90vh-64px)]">
              <div className="text-xs text-linear-text-tertiary">Date: {selectedTweet.date}</div>
              {editingTweetText !== null ? (
                <textarea
                  value={editingTweetText}
                  onChange={(e) => setEditingTweetText(e.target.value)}
                  className="w-full min-h-[10rem] px-3 py-2 bg-linear-bg border border-linear-border rounded-lg text-sm text-linear-text resize-y focus:border-linear-accent focus:outline-none"
                  autoFocus
                />
              ) : (
                <div className="bg-linear-bg-tertiary p-4 rounded-lg">
                  <p className="text-sm text-linear-text whitespace-pre-wrap">{selectedTweet.text}</p>
                </div>
              )}
              <div className={`text-xs ${(editingTweetText ?? selectedTweet.text)?.length > 280 ? "text-linear-error" : "text-linear-text-tertiary"}`}>
                {(editingTweetText ?? selectedTweet.text)?.length || 0} / 280 characters
              </div>
              <div className="text-xs text-linear-text-tertiary">
                Thread mode: separate tweets with a line containing only <code>---</code>.
                {splitThreadText((editingTweetText ?? selectedTweet.text) || "").length > 1
                  ? ` Detected ${splitThreadText((editingTweetText ?? selectedTweet.text) || "").length} tweets.`
                  : ""}
              </div>
              {(selectedTweet.isReply && (selectedTweet.replyToUrl || selectedTweet.replyToTweetId)) && (
                <a
                  href={selectedTweet.replyToUrl || `https://x.com/kevteachesai/status/${selectedTweet.replyToTweetId}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm text-linear-accent hover:underline"
                >
                  ↩ Open parent tweet (this draft is a reply to it) →
                </a>
              )}
              {selectedTweet.isReply && !(selectedTweet.replyToUrl || selectedTweet.replyToTweetId) && (
                <div className="text-xs text-linear-text-tertiary">
                  ↩ Reply draft{selectedTweet.replyToFilename ? `: post ${selectedTweet.replyToFilename} (same day) first, then post this as a reply to it` : ": post the parent tweet first, then post this as a reply to it"}.
                </div>
              )}
              {selectedTweet.tweetUrl && (
                <a href={selectedTweet.tweetUrl} target="_blank" rel="noreferrer" className="text-sm text-linear-accent hover:underline">
                  View on Twitter →
                </a>
              )}
              <div className="flex gap-2">
                {editingTweetText !== null ? (
                  <>
                    <button
                      onClick={() => setEditingTweetText(null)}
                      disabled={isSavingTweetEdit}
                      className="flex-1 px-4 py-2 border border-linear-border text-linear-text-secondary text-sm font-medium rounded-md hover:bg-linear-bg-tertiary transition-colors disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => saveTweetEdit(selectedTweet.id, editingTweetText)}
                      disabled={isSavingTweetEdit}
                      className="flex-1 px-4 py-2 bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium rounded-md transition-colors disabled:opacity-50"
                    >
                      {isSavingTweetEdit ? "Saving…" : "Save"}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() => archiveTweet(selectedTweet.id)}
                      disabled={isArchiving}
                      className="px-4 py-2 border border-linear-error/50 text-linear-error text-sm font-medium rounded-md hover:bg-linear-error/10 transition-colors disabled:opacity-50"
                    >
                      {isArchiving ? "Archiving…" : "Archive"}
                    </button>
                    {selectedTweet.status === "posted" && (
                      <button
                        onClick={() => unpostTweet(selectedTweet)}
                        disabled={!!isPostingTweet}
                        className="px-4 py-2 border border-linear-warning/50 text-linear-warning text-sm font-medium rounded-md hover:bg-linear-warning/10 transition-colors disabled:opacity-50"
                      >
                        {isPostingTweet === selectedTweet.id ? "Un-posting…" : "Un-post"}
                      </button>
                    )}
                    {selectedTweet.status !== "posted" && (
                      <button
                        onClick={() => setEditingTweetText(selectedTweet.text || "")}
                        className="flex-1 px-4 py-2 border border-linear-border text-linear-text-secondary text-sm font-medium rounded-md hover:bg-linear-bg-tertiary transition-colors"
                      >
                        Edit
                      </button>
                    )}
                    {selectedTweet.status !== "posted" && (
                      <button
                        onClick={() => { postTweet(selectedTweet.text || "", selectedTweet.id); setSelectedTweet(null); }}
                        disabled={!!isPostingTweet}
                        className="flex-1 px-4 py-2 bg-linear-accent hover:bg-linear-accent-hover text-white text-sm font-medium rounded-md transition-colors disabled:opacity-50"
                      >
                        {isPostingTweet === selectedTweet.id ? "Posting…" : "Post"}
                      </button>
                    )}
                    {selectedTweet.status !== "posted" && (
                      <button
                        onClick={() => { postTweetThread(selectedTweet.text || "", selectedTweet.id); setSelectedTweet(null); }}
                        disabled={!!isPostingTweet}
                        className="flex-1 px-4 py-2 bg-linear-success hover:bg-linear-success/90 text-white text-sm font-medium rounded-md transition-colors disabled:opacity-50"
                      >
                        {isPostingTweet === selectedTweet.id ? "Posting…" : "Post as Thread"}
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile floating menu button (primary mobile nav access) */}
      {isMobile && !sidebarOpen && (
        <button
          onClick={openSidebar}
          className="fixed bottom-4 right-4 z-50 rounded-full bg-linear-accent text-white shadow-linear-lg px-4 py-3 flex items-center gap-2"
          style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}
          aria-label="Open menu"
          title="Open menu"
        >
          <Icons.menu />
          <span className="text-sm font-medium">Menu</span>
        </button>
      )}
    </div>
  );
}
