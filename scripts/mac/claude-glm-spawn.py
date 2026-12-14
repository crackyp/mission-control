#!/usr/bin/env python3
"""claude-glm-spawn.py — how Claude Code launches a local GLM worker on the Mac, visibly.

Starts `hermes -p <profile> chat --query-file <prompt> -Q …` detached, finds the session it
created in that profile's state.db, registers it in ~/.hermes/claude-subagents.jsonl, and makes
sure claude-subagents-export.py is looping, so the worker shows up live in Mission Control
(Agents tab → Claude's Local Subagents) next to the PC's local subagents.

  claude-glm-spawn.py --label "D1 mockup" --parent "lesson-studio design" \
      --prompt /path/prompt.md --cwd /path/project --log /path/run.log \
      [--profile build-worker] -- -t file,terminal,vision --max-turns 60 --yolo

  claude-glm-spawn.py --adopt <session_id> --label … [--pid N] [--prompt FILE]   # register one already running

Prints one JSON line: {"pid", "sessionId", "profile", "label"}.
"""
import argparse
import json
import os
import sqlite3
import subprocess
import sys
import time

HERMES = os.path.expanduser("~/.hermes")
REGISTRY = os.path.join(HERMES, "claude-subagents.jsonl")
HERE = os.path.dirname(os.path.abspath(__file__))
EXPORTER = os.path.join(HERE, "claude-subagents-export.py")
EXPORTER_PID = os.path.join(HERMES, "claude-subagents-export.pid")
PY = os.path.join(HERMES, "hermes-agent", "venv", "bin", "python3")


def db_for(profile):
    return os.path.join(HERMES, "state.db") if profile in ("", "default") else os.path.join(HERMES, "profiles", profile, "state.db")


def taken_ids():
    """Session ids already in the registry (parallel launches of identical prompts must not collide)."""
    out = set()
    try:
        with open(REGISTRY, encoding="utf-8") as f:
            for line in f:
                try:
                    out.add(json.loads(line).get("sessionId"))
                except ValueError:
                    pass
    except OSError:
        pass
    return out


def find_session(profile, t0, prompt_head, timeout=120):
    """The session whose first user message IS the prompt (whole text: prompts often share a header)."""
    db = db_for(profile)
    taken = taken_ids()
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            con = sqlite3.connect("file:" + db + "?mode=ro", uri=True, timeout=5)
            rows = con.execute(
                """SELECT s.id, (SELECT content FROM messages m WHERE m.session_id = s.id AND m.role = 'user'
                                 ORDER BY m.id LIMIT 1)
                     FROM sessions s WHERE s.started_at >= ? ORDER BY s.started_at DESC""",
                (t0 - 5,),
            ).fetchall()
            con.close()
            for sid, first in rows:
                if first and first.strip() == prompt_head and sid not in taken:
                    return sid
        except sqlite3.Error:
            pass
        time.sleep(2)
    return None


def register(rec):
    with open(REGISTRY, "a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def ensure_exporter():
    try:
        with open(EXPORTER_PID) as f:
            pid = int(f.read().strip())
        os.kill(pid, 0)
        return pid
    except (OSError, ValueError):
        pass
    log = open(os.path.join(HERMES, "logs", "claude-subagents-export.err.log"), "a")
    p = subprocess.Popen([PY, EXPORTER, "--loop", "5", "--until-idle", "300"],
                         stdout=subprocess.DEVNULL, stderr=log, start_new_session=True)
    with open(EXPORTER_PID, "w") as f:
        f.write(str(p.pid))
    return p.pid


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--profile", default="build-worker")
    ap.add_argument("--label", required=True)
    ap.add_argument("--parent", default=None, help="what Claude is working on (shown as the parent)")
    ap.add_argument("--parent-session", default=os.environ.get("CLAUDE_SESSION_ID"))
    ap.add_argument("--prompt")
    ap.add_argument("--cwd", default=os.getcwd())
    ap.add_argument("--log")
    ap.add_argument("--adopt", help="register an already-running session id instead of launching")
    ap.add_argument("--pid", type=int)
    ap.add_argument("hermes_args", nargs="*")
    a = ap.parse_args()

    goal = ""
    if a.prompt:
        with open(a.prompt, encoding="utf-8") as f:
            goal = f.read()

    if a.adopt:
        sid, pid = a.adopt, a.pid
    else:
        if not a.prompt:
            ap.error("--prompt is required to launch")
        t0 = time.time()
        log = open(a.log or os.devnull, "a")
        cmd = ["hermes", "-p", a.profile, "chat", "--query-file", a.prompt, "-Q"] + a.hermes_args
        p = subprocess.Popen(cmd, cwd=a.cwd, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
                             start_new_session=True)
        pid = p.pid
        sid = find_session(a.profile, t0, goal.strip())
        if not sid:
            print(json.dumps({"pid": pid, "sessionId": None, "error": "session not found within 120s; not registered"}))
            return 1

    register({"profile": a.profile, "sessionId": sid, "label": a.label, "parentTitle": a.parent,
              "parentSessionId": a.parent_session, "pid": pid, "cwd": a.cwd, "goal": goal,
              "registeredAt": int(time.time() * 1000)})
    ensure_exporter()
    print(json.dumps({"pid": pid, "sessionId": sid, "profile": a.profile, "label": a.label}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
