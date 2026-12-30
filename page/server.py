#!/usr/bin/python3
"""The "My prompts" page: http://127.0.0.1:47800

Why a small server and not a plain HTML file: a file:// page cannot read the
prompt log live, open a folder, or reopen a Claude session.

Who may use it. A port on 127.0.0.1 can be reached by every program on this
Mac: other accounts, sandboxed apps, containers. So the prompt data and the
actions need a secret key (the .token file next to this script, readable only
by its owner). The Desktop shortcut hands the key to the browser, which keeps
it for this page. The page's own files hold nothing private and need no key.
Actions accept only the id of a record already in the log, never a path or a
command.

Started at login by the LaunchAgent that install.sh writes.
Standard library only, Python 3.9 syntax (macOS system python).
Checks: /usr/bin/python3 server.test.py
"""
import glob
import hashlib
import hmac
import json
import os
import re
import secrets
import shlex
import stat
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOME = os.path.expanduser("~")
HERE = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("PROMPTS_PAGE_PORT", "47800"))
DRY = os.environ.get("PROMPTS_PAGE_DRY") == "1"  # tests: report the command instead of running it

CCP = os.path.join(HOME, "bin", "ccp")  # owns the search, the machine-row filter and the dedupe
LOG_DIRS = [os.path.join(HOME, ".claude", "prompts")]
try:  # optional: older logs kept elsewhere, one folder per line (search.sh reads the same file)
    with open(os.path.join(LOG_DIRS[0], ".extra-dirs"), encoding="utf-8") as _fh:
        LOG_DIRS += [line.strip() for line in _fh if line.strip()]
except OSError:
    pass
ERR_FILE = os.path.join(LOG_DIRS[0], ".hook-errors")
SETTINGS = os.path.join(HOME, ".claude", "settings.json")
SESSIONS = os.path.join(HOME, ".claude", "projects", "*", "*.jsonl")
RUN_DIR = os.path.join(HERE, "run")
KEY_FILE = os.path.join(HERE, ".token")
ITERM = "/Applications/iTerm.app"

STATIC = {"/": ("index.html", "text/html; charset=utf-8"),
          "/style.css": ("style.css", "text/css; charset=utf-8"),
          "/logic.js": ("logic.js", "text/javascript; charset=utf-8"),
          "/helper.js": ("helper.js", "text/javascript; charset=utf-8"),
          "/art.js": ("art.js", "text/javascript; charset=utf-8"),
          "/app.js": ("app.js", "text/javascript; charset=utf-8")}
HOSTS = {"127.0.0.1:%d" % PORT, "localhost:%d" % PORT}
ORIGINS = {"http://" + h for h in HOSTS}
UUID = re.compile(r"\A[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\Z")
# The page may load only its own files: prompt text can never run as script.
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
       "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
REFUSED = {"ok": False, "message": "Refused."}

_lock = threading.Lock()
_cache = {"stamp": None, "records": [], "by_id": {}, "error": ""}


def read_key():
    """Returns the secret key, making it on first run. Only the owner can read the file."""
    try:
        with open(KEY_FILE, encoding="ascii") as fh:
            key = fh.read().strip()
        if len(key) >= 32:
            return key
    except (OSError, ValueError):
        pass
    key = secrets.token_hex(24)
    fd = os.open(KEY_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as fh:
        fh.write(key + "\n")
    return key


def log_stamp():
    """Changes whenever a prompt is logged, so the log is re-read only then."""
    count, newest = 0, 0
    for folder in LOG_DIRS:
        for path in glob.glob(os.path.join(folder, "*.jsonl")):
            count += 1
            newest = max(newest, os.stat(path).st_mtime_ns)
    return count, newest


def load():
    stamp = log_stamp()
    with _lock:
        if _cache["stamp"] != stamp:
            try:
                out = subprocess.run([CCP, "--_json", "-a"], capture_output=True, text=True, timeout=60)
                stdout, code, stderr = out.stdout, out.returncode, out.stderr
            except (OSError, subprocess.SubprocessError) as exc:
                stdout, code, stderr = "", 2, str(exc)
            records = []
            # split on "\n" only: splitlines() also cuts at U+2028 and friends, which sit raw inside prompts
            for line in stdout.split("\n"):
                try:
                    raw = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(raw, dict):
                    continue
                rec = {name: str(raw.get(field) or "") for name, field in
                       (("ts", "ts"), ("cwd", "cwd"), ("sid", "session_id"), ("branch", "branch"), ("prompt", "prompt"))}
                rec.update(skill=bool(raw.get("is_skill")), cut=bool(raw.get("truncated")))
                key = "\0".join([rec["ts"], rec["sid"], rec["cwd"], rec["prompt"]])
                rec["id"] = hashlib.sha1(key.encode("utf-8", "replace")).hexdigest()[:16]
                records.append(rec)
            # ccp exits 1 for "nothing found"; anything else with no rows is a real failure.
            error = stderr.strip()[-300:] if code not in (0, 1) else ""
            # A failed read is not remembered, so the next page load tries again.
            _cache.update(stamp=None if error else stamp, records=records, error=error,
                          by_id={r["id"]: r for r in records})
        return _cache["records"], _cache["by_id"], _cache["error"]


def folder_state(cwd, seen):
    """(folder exists, folder has a user_prompt.md). A folder macOS will not let
    this process look at counts as existing: the open command can still reach it."""
    if cwd not in seen:
        try:  # os.stat, not os.path.isdir: isdir turns "not allowed to look" into "not there"
            exists = cwd.startswith("/") and stat.S_ISDIR(os.stat(cwd).st_mode)
            seen[cwd] = (exists, exists and os.path.isfile(os.path.join(cwd, "user_prompt.md")))
        except PermissionError:
            seen[cwd] = (True, True)
        except OSError:
            seen[cwd] = (False, False)
    return seen[cwd]


def can_reopen(rec, sessions, seen):
    return bool(UUID.match(rec["sid"])) and rec["sid"] in sessions and folder_state(rec["cwd"], seen)[0]


def live_sessions():
    return {os.path.basename(p)[:-6] for p in glob.glob(SESSIONS)}


def health():
    try:
        with open(SETTINGS, encoding="utf-8") as fh:
            registered = "log-prompt.sh" in fh.read()
    except OSError:
        registered = False
    error = ""
    try:
        if os.path.getsize(ERR_FILE) > 0:
            with open(ERR_FILE, encoding="utf-8", errors="replace") as fh:
                error = fh.read()[-400:].strip().splitlines()[-1]
    except (OSError, IndexError):
        pass
    return {"registered": registered, "error": error}


def payload():
    records, _, error = load()
    sessions, seen = live_sessions(), {}
    rows = []
    for rec in records:
        exists, has_log = folder_state(rec["cwd"], seen)
        rows.append(dict(rec, dir=exists, log=has_log, live=can_reopen(rec, sessions, seen)))
    return {"home": HOME, "records": rows, "health": health(), "error": error}


def run(cmd, done):
    if DRY:
        return True, "DRY " + " ".join(cmd)
    try:
        subprocess.run(cmd, check=True, timeout=15, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    except (OSError, subprocess.SubprocessError) as exc:
        print("action failed: %r %r" % (cmd, exc), file=sys.stderr, flush=True)
        return False, "That did not work. Details are in server.log next to this page's files."
    return True, done


def reopen(rec):
    """Opens a terminal window in the prompt's folder running `claude --resume`.
    A .command file handed to `open` needs no macOS automation permission."""
    os.makedirs(RUN_DIR, mode=0o700, exist_ok=True)
    for old in glob.glob(os.path.join(RUN_DIR, "reopen-*.command")):
        if time.time() - os.stat(old).st_mtime > 86400:
            os.remove(old)
    script = os.path.join(RUN_DIR, "reopen-%s.command" % rec["sid"])
    # -il: a login + interactive shell, so PATH and the rest of ~/.zshrc match a normal terminal.
    body = ("#!/bin/zsh -il\n# Written by the My prompts page. Safe to delete.\n"
            "cd -- %s || exit 1\nexec claude --resume %s\n" % (shlex.quote(rec["cwd"]), rec["sid"]))
    fd = os.open(script, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o700)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(body)
    cmd = ["/usr/bin/open", "-a", ITERM, script] if os.path.isdir(ITERM) else ["/usr/bin/open", script]
    return run(cmd, "Reopening the session in a new terminal window")


def act(action, rec_id):
    if action == "mark_errors_seen":
        try:
            os.replace(ERR_FILE, ERR_FILE + ".seen")  # kept, not deleted
        except OSError:
            pass
        return True, "Marked as seen"
    rec = load()[1].get(rec_id)
    if rec is None:
        return False, "That prompt is no longer in the list. Reload the page."
    seen = {}
    exists, has_log = folder_state(rec["cwd"], seen)
    if not exists:
        return False, "That folder no longer exists."
    if action == "show_folder":
        # A folder named like Something.app is a program to macOS: point at it (-R), never open it.
        reveal = ["-R"] if "." in os.path.basename(rec["cwd"].rstrip("/")) else []
        return run(["/usr/bin/open"] + reveal + [rec["cwd"]], "Opened the folder in Finder")
    if action == "open_log":
        if not has_log:
            return False, "That folder has no user_prompt.md."
        return run(["/usr/bin/open", os.path.join(rec["cwd"], "user_prompt.md")], "Opened the folder log")
    if action == "resume":
        if not can_reopen(rec, live_sessions(), seen):
            return False, "Claude Code has no saved session for that prompt."
        return reopen(rec)
    return False, "Unknown action."


class Handler(BaseHTTPRequestHandler):
    server_version = "prompts-page"
    timeout = 10  # seconds; a program that connects and says nothing cannot use up the helper

    def log_message(self, *args):  # no access log: it would record every search
        pass

    def reply(self, code, body, ctype="application/json; charset=utf-8"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", CSP)
        self.end_headers()
        self.wfile.write(data)

    def right_host(self):
        """A website that points its own name at 127.0.0.1 arrives with that name here."""
        return self.headers.get("Host", "") in HOSTS

    def has_key(self):
        sent = self.headers.get("X-Prompts-Key", "")
        return hmac.compare_digest(sent.encode("utf-8", "replace"), KEY.encode("ascii"))

    def do_GET(self):
        if not self.right_host():
            return self.reply(403, REFUSED)
        path = self.path.split("?", 1)[0]
        if path in STATIC:
            name, ctype = STATIC[path]
            with open(os.path.join(HERE, name), "rb") as fh:
                return self.reply(200, fh.read(), ctype)
        if path == "/api/prompts":
            return self.reply(200, payload()) if self.has_key() else self.reply(403, REFUSED)
        return self.reply(404, {"ok": False, "message": "Not found."})

    def do_POST(self):
        # The key alone is enough; Origin and the JSON type are a second lock against other websites.
        if (not self.right_host() or not self.has_key() or self.headers.get("Origin", "") not in ORIGINS
                or not self.headers.get("Content-Type", "").startswith("application/json")):
            return self.reply(403, REFUSED)
        if self.path != "/api/act":
            return self.reply(404, {"ok": False, "message": "Not found."})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 2000:
                raise ValueError("bad length")
            body = json.loads(self.rfile.read(length))
            ok, message = act(str(body.get("action", "")), str(body.get("id", "")))
        except (ValueError, AttributeError):
            return self.reply(400, {"ok": False, "message": "Bad request."})
        return self.reply(200, {"ok": ok, "message": message})


if __name__ == "__main__":
    os.umask(0o077)  # whatever this helper writes is for its owner only
    KEY = read_key()
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
