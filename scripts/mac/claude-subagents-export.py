#!/usr/bin/env python3
"""claude-subagents-export.py — Hermes sessions that Claude Code launched on the Mac → Mission Control.

Mission Control's "Claude's Local Subagents" panel (Agents tab, HermesSubagents agent="claude")
was fed only by the PC exporter (H:\\programz\\local-subagents\\mc-export.py → shared/claude/
subagents.json). This writes the Mac half to shared/claude-mac/subagents.json; MC's
/api/subagents/hermes route merges the two for agent=claude.

Which sessions: the ones registered in ~/.hermes/claude-subagents.jsonl by
claude-glm-spawn.sh (Claude's launcher for GLM workers: `hermes -p <profile> chat -Q …`).
Hermes rejects custom --source tags, so the registry is the join: profile + session id.
Every state.db is opened READ-ONLY. Timeline/context helpers come from
hermes-subagents-export.py and build-workers-export.py (same snapshot shape).

Usage: claude-subagents-export.py [--out PATH] [--once | --loop SECONDS [--until-idle SECONDS]]
"""
import argparse
import importlib.util
import json
import os
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))


def _load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, file))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


subx = _load("subx", "hermes-subagents-export.py")
bw = _load("bw", "build-workers-export.py")

HERMES = os.path.expanduser("~/.hermes")
REGISTRY = os.path.join(HERMES, "claude-subagents.jsonl")
DEFAULT_OUT = os.path.join(subx._share_mount() or "/Volumes/shared", "claude-mac", "subagents.json")
WINDOW_S = 86400
STALL_S = 10 * 60
EVENTS_KEEP = 150
GOAL_CAP = 1500


def _pid_alive(pid):
    if not pid:
        return None
    try:
        os.kill(int(pid), 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except (ValueError, OSError):
        return None


def registry():
    out, seen = [], set()
    try:
        with open(REGISTRY, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except OSError:
        return out
    for line in reversed(lines):  # newest entry wins
        try:
            e = json.loads(line)
        except ValueError:
            continue
        key = (e.get("profile"), e.get("sessionId"))
        if not e.get("sessionId") or key in seen:
            continue
        seen.add(key)
        out.append(e)
    return out


def db_for(profile):
    return os.path.join(HERMES, "state.db") if profile in (None, "", "default") else os.path.join(HERMES, "profiles", profile, "state.db")


def entry(reg, now_ms):
    profile = reg.get("profile") or "default"
    db = db_for(profile)
    s = bw.worker_session(db, reg["sessionId"], EVENTS_KEEP)
    if not s:
        return None
    if s["lastActivityAt"] and now_ms - s["lastActivityAt"] > WINDOW_S * 1000 and not s["_running"]:
        return None
    alive = _pid_alive(reg.get("pid"))
    idle_ms = now_ms - (s["lastActivityAt"] or s["startedAt"] or now_ms)
    if not s["_running"]:
        status, end = "done", s["endReason"] or "finished"
    elif alive is False:
        status, end = "done", s["endReason"] or "process exited"
    elif idle_ms > STALL_S * 1000:
        status, end = "stalled", None
    else:
        status, end = "running", None
    ended = s["endedAt"] or (s["lastActivityAt"] if status == "done" else None)
    goal = reg.get("goal") or ""
    if len(goal) > GOAL_CAP:
        goal = goal[:GOAL_CAP] + f"… [+{len(goal) - GOAL_CAP} chars]"
    events = s["events"]
    return {
        "id": s["id"],
        "kind": "subagent",
        "title": reg.get("label"),
        "parentSessionId": reg.get("parentSessionId"),
        "parentTitle": reg.get("parentTitle"),
        "parentSource": "claude-code",
        "model": "mac/" + (s["model"] or "?"),
        "profile": profile,
        "host": "mac",
        "status": status,
        "endReason": end,
        "startedAt": s["startedAt"],
        "endedAt": ended,
        "lastActivityAt": s["lastActivityAt"],
        "goal": goal,
        "now": subx.describe_now(status, events),
        "messageCount": s["messageCount"],
        "toolCallCount": s["toolCallCount"],
        "inputTokens": s["inputTokens"],
        "outputTokens": s["outputTokens"],
        "context": bw.context_for(profile, s["id"], db, s["model"]),
        "eventsTotal": s["eventsTotal"],
        "events": events,
    }


def snapshot():
    now_ms = int(time.time() * 1000)
    subs = []
    for reg in registry():
        try:
            e = entry(reg, now_ms)
        except Exception:
            traceback.print_exc()
            continue
        if e:
            subs.append(e)
    subs.sort(key=lambda e: (e["status"] != "running", -(e["lastActivityAt"] or 0)))
    return {
        "schema": 1,
        "host": "mac",
        "profile": "claude-code",
        "generatedAt": now_ms,
        "windowS": WINDOW_S,
        "running": sum(1 for e in subs if e["status"] == "running"),
        "main": None,
        "sessions": [],
        "subagents": subs,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=DEFAULT_OUT)
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--once", action="store_true")
    g.add_argument("--loop", type=float)
    ap.add_argument("--until-idle", type=float, default=0,
                    help="with --loop: exit after this many seconds with nothing running")
    args = ap.parse_args()
    if not args.loop:
        subx.write_atomic(args.out, snapshot())
        return 0
    idle_since = None
    while True:
        try:
            snap = snapshot()
            subx.write_atomic(args.out, snap)
            if snap["running"]:
                idle_since = None
            elif idle_since is None:
                idle_since = time.time()
        except Exception:
            traceback.print_exc()
        if args.until_idle and idle_since and time.time() - idle_since > args.until_idle:
            return 0
        time.sleep(args.loop)


if __name__ == "__main__":
    sys.exit(main())
