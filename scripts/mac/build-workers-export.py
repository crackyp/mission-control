#!/usr/bin/env python3
"""build-workers-export.py — Hermes kanban workers (build-studio) → Mission Control.

Writes shared/bernie/build-workers.json for the "Build Worker" tile on MC's
Agents tab: the card each `*-worker` profile is working right now, with the
worker session's live reasoning / tool timeline, plus the last finished card,
recent runs, and per-board progress.

Sources, all opened READ-ONLY:
  ~/.hermes/kanban/boards/<slug>/kanban.db   cards, runs, heartbeats
  ~/.hermes/kanban.db                        the default board
  <worker state.db>                          named by the run's `owner_admitted`
                                             event (db + session_id), so the
                                             card → session join is exact
  ~/.hermes/profiles/<worker>/config.yaml    model + reasoning effort
  <workspace>/qa/reports/<card>.txt          gate result lines ([PASS] build …)

Run from ~/.hermes/scripts/token-usage-tick.sh (Hermes cron, every minute) —
like the other MC exporters, a launchd-spawned python loses the network-volume
TCC grant and cannot write /Volumes/shared.

Usage: build-workers-export.py [--out PATH] [--once | --loop SECONDS]
"""
import argparse
import glob
import importlib.util
import json
import os
import sqlite3
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("subx", os.path.join(HERE, "hermes-subagents-export.py"))
subx = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(subx)

HERMES = os.path.expanduser("~/.hermes")
BOARDS_GLOB = os.path.join(HERMES, "kanban", "boards", "*", "kanban.db")
DEFAULT_BOARD_DB = os.path.join(HERMES, "kanban.db")
DEFAULT_OUT = os.path.join(subx._share_mount() or "/Volumes/shared", "bernie", "build-workers.json")

ACTIVE_BOARD_S = 7 * 86400     # boards with activity this recent are listed
HEARTBEAT_STALE_S = 5 * 60     # running card silent this long = stalled
RECENT_RUNS = 12
BOARD_CARDS_CAP = 200
BODY_CAP = 6000
SUMMARY_CAP = 1500
EVENTS_LIVE = 150
EVENTS_LAST = 80


def _ro(path):
    con = sqlite3.connect("file:" + path + "?mode=ro", uri=True, timeout=5)
    con.row_factory = sqlite3.Row
    return con


def _has_col(con, table, col):
    return any(r[1] == col for r in con.execute(f"PRAGMA table_info({table})"))


def _pid_alive(pid):
    if not pid:
        return None
    try:
        os.kill(int(pid), 0)
        return True
    except ProcessLookupError:
        return False
    except (PermissionError, ValueError, OverflowError):
        return True


_profile_cache = {}


def profile_info(name):
    """model.default + agent.reasoning_effort of a worker profile."""
    if name in _profile_cache:
        return _profile_cache[name]
    info = {}
    path = os.path.join(HERMES, "profiles", name or "", "config.yaml")
    try:
        import yaml
        with open(path, encoding="utf-8") as f:
            cfg = yaml.safe_load(f) or {}
        model = cfg.get("model")
        info["model"] = model.get("default") if isinstance(model, dict) else model
        agent = cfg.get("agent") or {}
        info["effort"] = agent.get("reasoning_effort") or None
    except Exception:
        pass
    _profile_cache[name] = info
    return info


def window_for(profile, model):
    """The profile's configured context window for a model (providers.*.models.<m>.context_length)."""
    try:
        import yaml
        with open(os.path.join(HERMES, "profiles", profile or "", "config.yaml"), encoding="utf-8") as f:
            cfg = yaml.safe_load(f) or {}
        for prov in (cfg.get("providers") or {}).values():
            m = ((prov or {}).get("models") or {}).get(model) if isinstance(prov, dict) else None
            if isinstance(m, dict) and m.get("context_length"):
                return int(m["context_length"])
    except Exception:
        pass
    return None


def context_for(profile, session_id, db_path, model):
    """Latest prompt size vs window. Exact from the profile's mc-context.json (plugins/mc-context,
    post_api_request hook); for a session that started before the plugin, an estimate from the
    transcript size (system prompt + content + tool calls at ~3 chars/token — code and JSON are
    dense; reasoning is not replayed; tool schemas are not counted)."""
    if not session_id:
        return None
    try:
        with open(os.path.join(HERMES, "profiles", profile or "", "mc-context.json"), encoding="utf-8") as f:
            e = (json.load(f) or {}).get(session_id)
        if e and e.get("promptTokens"):
            return {"usedTokens": e["promptTokens"], "maxTokens": e.get("contextLength") or window_for(profile, model) or 0,
                    "at": subx._ms(e.get("at")), "estimated": False}
    except (OSError, ValueError):
        pass
    if not db_path or not os.path.exists(db_path):
        return None
    try:
        con = _ro(db_path)
        try:
            chars = con.execute(
                "SELECT COALESCE(SUM(LENGTH(COALESCE(content,'')) + LENGTH(COALESCE(tool_calls,''))), 0) FROM messages WHERE session_id = ?",
                (session_id,),
            ).fetchone()[0]
            try:
                chars += con.execute(
                    "SELECT LENGTH(p.prompt) FROM sessions s JOIN system_prompts p ON p.hash = s.system_prompt_hash WHERE s.id = ?",
                    (session_id,),
                ).fetchone()[0] or 0
            except (sqlite3.Error, TypeError):
                pass
        finally:
            con.close()
    except sqlite3.Error:
        return None
    return {"usedTokens": int(chars / 3.0), "maxTokens": window_for(profile, model) or 0, "at": None, "estimated": True} if chars else None


def gate_lines(workspace, card_id, since=None):
    """The runner's verdict lines from qa/reports/<card>.txt ([PASS] build - ok, [COMMIT] …)."""
    if not workspace:
        return None
    path = os.path.join(workspace, "qa", "reports", f"{card_id}.txt")
    try:
        st = os.stat(path)
        if since and st.st_mtime < since - 60:
            return None  # an older run's report
        with open(path, encoding="utf-8", errors="replace") as f:
            lines = f.read().splitlines()
    except OSError:
        return None
    out = [l.strip() for l in lines if l.strip().startswith("[") and "]" in l.strip()[:16]]
    return {"lines": out[-20:], "at": subx._ms(st.st_mtime)} if out else None


def worker_session(db_path, session_id, keep):
    """Timeline + counters of a worker's session (same shape as subagents.json entries)."""
    if not db_path or not session_id or not os.path.exists(db_path):
        return None
    con = _ro(db_path)
    try:
        s = con.execute(
            """SELECT id, model, started_at, ended_at, end_reason, message_count, tool_call_count,
                      input_tokens, output_tokens, last_activity_at FROM sessions WHERE id = ?""",
            (session_id,),
        ).fetchone()
        if not s:
            return None
        rows = con.execute(
            """SELECT role, content, tool_calls, tool_call_id, tool_name, timestamp, reasoning, reasoning_content
                 FROM messages WHERE session_id = ? ORDER BY id""",
            (session_id,),
        ).fetchall()
    finally:
        con.close()
    events = subx.build_timeline(rows)
    last_ts = max([r["timestamp"] or 0 for r in rows] + [s["last_activity_at"] or 0, s["started_at"] or 0])
    return {
        "id": s["id"],
        "model": s["model"],
        "startedAt": subx._ms(s["started_at"]),
        "endedAt": subx._ms(s["ended_at"]),
        "endReason": s["end_reason"],
        "lastActivityAt": subx._ms(last_ts),
        "messageCount": s["message_count"] or len(rows),
        "toolCallCount": s["tool_call_count"] or sum(1 for e in events if e["kind"] == "call"),
        "inputTokens": s["input_tokens"] or 0,
        "outputTokens": s["output_tokens"] or 0,
        "eventsTotal": len(events),
        "events": events[-keep:],
        "_running": s["ended_at"] is None,
    }


def board_dbs():
    out = []
    for path in sorted(glob.glob(BOARDS_GLOB)):
        if "/_archived/" in path:
            continue
        slug = os.path.basename(os.path.dirname(path))
        name = slug
        try:
            with open(os.path.join(os.path.dirname(path), "board.json"), encoding="utf-8") as f:
                meta = json.load(f)
            if meta.get("archived"):
                continue
            name = meta.get("name") or slug
        except (OSError, ValueError):
            pass
        out.append((slug, name, path))
    if os.path.exists(DEFAULT_BOARD_DB):
        out.append(("default", "Default", DEFAULT_BOARD_DB))
    return out


def admission(con, task_id, run_id):
    """(state.db path, session id) the dispatcher admitted this run's worker into."""
    r = con.execute(
        """SELECT payload FROM task_events WHERE task_id = ? AND kind = 'owner_admitted'
             AND (run_id = ? OR ? IS NULL) ORDER BY id DESC LIMIT 1""",
        (task_id, run_id, run_id),
    ).fetchone()
    if not r or not r["payload"]:
        return None, None
    try:
        p = json.loads(r["payload"])
    except ValueError:
        return None, None
    return p.get("db"), p.get("session_id")


def last_note(con, task_id, run_id):
    """Latest heartbeat note the worker left (kanban_heartbeat(note=…))."""
    r = con.execute(
        """SELECT payload, created_at FROM task_events WHERE task_id = ? AND kind = 'heartbeat'
             AND payload IS NOT NULL AND payload != '' AND (run_id = ? OR ? IS NULL)
             ORDER BY id DESC LIMIT 1""",
        (task_id, run_id, run_id),
    ).fetchone()
    if not r:
        return None
    try:
        note = (json.loads(r["payload"]) or {}).get("note")
    except ValueError:
        note = None
    return {"text": subx._cap(note, 600), "at": subx._ms(r["created_at"])} if note else None


def related(con, task_id):
    parents = con.execute(
        "SELECT t.id, t.title, t.status FROM task_links l JOIN tasks t ON t.id = l.parent_id WHERE l.child_id = ?",
        (task_id,),
    ).fetchall()
    children = con.execute(
        "SELECT t.id, t.title, t.status FROM task_links l JOIN tasks t ON t.id = l.child_id WHERE l.parent_id = ?",
        (task_id,),
    ).fetchall()
    return [dict(r) for r in parents], [dict(r) for r in children]


def card_entry(con, slug, board_name, t, run, keep):
    """One card + its run + its worker session, for a lane on the tile."""
    now = time.time()
    run_id = run["id"] if run else None
    db_path, session_id = admission(con, t["id"], run_id)
    session = worker_session(db_path, session_id, keep)
    prof = profile_info((run["profile"] if run else None) or t["assignee"])
    effort = (t["reasoning_effort"] if "reasoning_effort" in t.keys() else None) or prof.get("effort")
    model = (t["model_override"] if "model_override" in t.keys() else None) or (session or {}).get("model") or prof.get("model")
    parents, children = related(con, t["id"])
    runs_n = con.execute("SELECT COUNT(*) FROM task_runs WHERE task_id = ?", (t["id"],)).fetchone()[0]

    status = t["status"]
    alive = None
    if status == "running":
        hb = t["last_heartbeat_at"] or (run["last_heartbeat_at"] if run else None) or t["started_at"] or 0
        alive = _pid_alive(t["worker_pid"])
        if alive is False:
            status = "stalled"
        elif now - hb > HEARTBEAT_STALE_S:
            status = "stalled"

    events = (session or {}).get("events") or []
    entry = {
        "board": slug,
        "boardName": board_name,
        "cardId": t["id"],
        "title": t["title"],
        "body": subx._cap(t["body"], BODY_CAP),
        "assignee": t["assignee"],
        "status": status,               # running | stalled | done | blocked | …
        "workerAlive": alive,
        "workerPid": t["worker_pid"],
        "runId": run_id,
        "runNumber": runs_n,
        "startedAt": subx._ms((run["started_at"] if run else None) or t["started_at"]),
        "endedAt": subx._ms((run["ended_at"] if run else None) or t["completed_at"]),
        "heartbeatAt": subx._ms(t["last_heartbeat_at"] or (run["last_heartbeat_at"] if run else None)),
        "note": last_note(con, t["id"], run_id),
        "outcome": run["outcome"] if run else None,
        "summary": subx._cap(run["summary"] if run else None, SUMMARY_CAP),
        "error": subx._cap((run["error"] if run else None) or t["last_failure_error"], 600),
        "model": model,
        "effort": effort,
        "workspace": t["workspace_path"],
        "branch": t["branch_name"],
        "parents": parents,
        "children": children,
        "gate": gate_lines(t["workspace_path"], t["id"], since=run["started_at"] if run else None),
        "now": subx.describe_now("running" if status == "running" else "done", events) if status == "running" else None,
        "session": {k: v for k, v in session.items() if not k.startswith("_")} if session else None,
        "context": context_for((run["profile"] if run else None) or t["assignee"], session_id, db_path, model),
    }
    return entry


def query():
    now = time.time()
    lanes, finished, boards = [], [], []
    for slug, name, path in board_dbs():
        try:
            con = _ro(path)
        except sqlite3.Error:
            continue
        try:
            if not con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tasks'").fetchone():
                continue
            last_act = con.execute(
                "SELECT MAX(COALESCE(completed_at, started_at, created_at)) FROM tasks"
            ).fetchone()[0] or 0
            hb = con.execute("SELECT MAX(last_heartbeat_at) FROM tasks").fetchone()[0] or 0
            last_act = max(last_act, hb)
            if now - last_act > ACTIVE_BOARD_S:
                continue

            has_effort = _has_col(con, "tasks", "reasoning_effort")
            cols = "*" if has_effort else "*, NULL AS reasoning_effort"

            for t in con.execute(f"SELECT {cols} FROM tasks WHERE status = 'running'").fetchall():
                run = con.execute("SELECT * FROM task_runs WHERE id = ?", (t["current_run_id"],)).fetchone() \
                    if t["current_run_id"] else None
                lanes.append(card_entry(con, slug, name, t, run, EVENTS_LIVE))

            for r in con.execute(
                """SELECT r.*, t.title FROM task_runs r JOIN tasks t ON t.id = r.task_id
                    WHERE r.ended_at IS NOT NULL ORDER BY r.ended_at DESC LIMIT ?""",
                (RECENT_RUNS,),
            ).fetchall():
                finished.append({
                    "board": slug, "boardName": name, "cardId": r["task_id"], "title": r["title"],
                    "runId": r["id"], "profile": r["profile"], "outcome": r["outcome"],
                    "startedAt": subx._ms(r["started_at"]), "endedAt": subx._ms(r["ended_at"]),
                    "summary": subx._cap(r["summary"], 400), "error": subx._cap(r["error"], 300),
                    "_path": path,
                })

            counts = {r[0]: r[1] for r in con.execute("SELECT status, COUNT(*) FROM tasks GROUP BY status")}
            cards = [dict(r) for r in con.execute(
                """SELECT id, title, status, assignee, started_at AS startedAt, completed_at AS completedAt
                     FROM tasks WHERE status != 'archived'
                    ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'ready' THEN 1 WHEN 'blocked' THEN 2
                                         WHEN 'todo' THEN 3 WHEN 'scheduled' THEN 4 ELSE 5 END,
                             COALESCE(completed_at, started_at, created_at) DESC
                    LIMIT ?""",
                (BOARD_CARDS_CAP,),
            )]
            for c in cards:
                c["startedAt"] = subx._ms(c["startedAt"])
                c["completedAt"] = subx._ms(c["completedAt"])
            boards.append({
                "slug": slug, "name": name, "counts": counts,
                "total": sum(v for k, v in counts.items() if k != "archived"),
                "lastActivityAt": subx._ms(last_act), "cards": cards,
            })
        finally:
            con.close()

    finished.sort(key=lambda x: -(x["endedAt"] or 0))
    finished = finished[:RECENT_RUNS]

    # The most recent finished card, in full, for the idle tile / modal.
    last = None
    if finished:
        f = finished[0]
        try:
            con = _ro(f["_path"])
            try:
                if not _has_col(con, "tasks", "reasoning_effort"):
                    t = con.execute("SELECT *, NULL AS reasoning_effort FROM tasks WHERE id = ?", (f["cardId"],)).fetchone()
                else:
                    t = con.execute("SELECT * FROM tasks WHERE id = ?", (f["cardId"],)).fetchone()
                run = con.execute("SELECT * FROM task_runs WHERE id = ?", (f["runId"],)).fetchone()
                if t:
                    last = card_entry(con, f["board"], f["boardName"], t, run, EVENTS_LAST)
            finally:
                con.close()
        except Exception:
            traceback.print_exc(file=sys.stderr)
    for f in finished:
        f.pop("_path", None)

    lanes.sort(key=lambda x: -(x["startedAt"] or 0))
    boards.sort(key=lambda b: -(b["lastActivityAt"] or 0))
    return {
        "schema": 1,
        "host": "mac-studio",
        "generatedAt": int(now * 1000),
        "running": sum(1 for l in lanes if l["status"] == "running"),
        "lanes": lanes,
        "last": last,
        "recent": finished,
        "boards": boards,
    }


def tick(args):
    data = query()
    tmp = args.out + ".tmp"
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(tmp, "w") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(tmp, args.out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=DEFAULT_OUT)
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--once", action="store_true")
    g.add_argument("--loop", type=float, metavar="SECONDS")
    args = ap.parse_args()
    if not args.loop:
        tick(args)
        return 0
    while True:
        try:
            tick(args)
        except Exception:
            traceback.print_exc(file=sys.stderr)
        time.sleep(args.loop)


if __name__ == "__main__":
    sys.exit(main())
