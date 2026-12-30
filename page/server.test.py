#!/usr/bin/python3
"""Checks the helper's rules: who may read, who may act, and what an action runs.

Run: /usr/bin/python3 ~/.claude/prompts-page/server.test.py

It starts a private copy of server.py with a fake home folder and a fake ccp,
in dry-run mode, so nothing real is opened and the real log is not read.
It leaves one small folder in the system temp area; macOS clears that itself.
"""
import http.client
import json
import os
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SID = "11111111-2222-3333-4444-555555555555"
GOOD_CCP = '#!/bin/sh\ncat "$HOME/.claude/prompts/x.jsonl"\n'
BAD_CCP = '#!/bin/sh\necho boom >&2\nexit 2\n'


class ServerRules(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.mkdtemp(prefix="prompts-page-test-")
        cls.page = os.path.join(tmp, "page")
        shutil.copytree(HERE, cls.page, ignore=shutil.ignore_patterns("run", ".token", "*.log", "__pycache__"))
        cls.home = os.path.join(tmp, "home")
        cls.work = os.path.join(cls.home, "wo'rk dir")  # awkward name on purpose: it goes into a shell script
        for sub in (".claude/prompts", ".claude/projects/p", "bin", "wo'rk dir", "Tool.app"):
            os.makedirs(os.path.join(cls.home, sub))
        cls.write(os.path.join(cls.work, "user_prompt.md"), "log\n")
        cls.write(os.path.join(cls.home, ".claude/projects/p", SID + ".jsonl"), "")
        cls.write(os.path.join(cls.home, ".claude/settings.json"), '{"hooks": "log-prompt.sh"}')
        cls.data = os.path.join(cls.home, ".claude/prompts/x.jsonl")
        records = [
            {"ts": "2026-12-11T00:00:00Z", "cwd": cls.work, "session_id": SID, "prompt": "live one"},
            {"ts": "2026-12-10T00:00:00Z", "cwd": cls.work, "session_id": "not-a-uuid", "prompt": "<b>old</b>"},
            {"ts": "2026-12-09T00:00:00Z", "cwd": os.path.join(cls.home, "gone"), "session_id": SID, "prompt": "folder gone"},
            # jq prints these characters raw; Python's splitlines() would cut the record in pieces
            {"ts": "2026-12-08T00:00:00Z", "cwd": cls.work, "session_id": SID, "prompt": "a\u20285\u2028b\u0085c"},
            {"ts": "2026-12-07T00:00:00Z", "cwd": cls.work, "session_id": 12345, "prompt": "numeric session id"},
            {"ts": "2026-12-06T00:00:00Z", "cwd": os.path.join(cls.home, "Tool.app"), "session_id": "", "prompt": "run inside an app bundle"},
        ]
        cls.write(cls.data, "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in records))
        cls.ccp = os.path.join(cls.home, "bin/ccp")
        cls.write(cls.ccp, GOOD_CCP, 0o755)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            cls.port = probe.getsockname()[1]
        env = {"HOME": cls.home, "PATH": "/usr/bin:/bin", "PROMPTS_PAGE_PORT": str(cls.port), "PROMPTS_PAGE_DRY": "1"}
        cls.proc = subprocess.Popen([sys.executable, os.path.join(cls.page, "server.py")], env=env)
        for _ in range(50):
            try:
                socket.create_connection(("127.0.0.1", cls.port), timeout=0.2).close()
                break
            except OSError:
                time.sleep(0.1)
        with open(os.path.join(cls.page, ".token"), encoding="ascii") as fh:
            cls.key = fh.read().strip()
        cls.origin = "http://127.0.0.1:%d" % cls.port

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(5)

    @staticmethod
    def write(path, text, mode=0o644):
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.chmod(path, mode)

    def ask(self, method, path, headers=None, body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        conn.request(method, path, body=body, headers=headers or {})
        res = conn.getresponse()
        text = res.read().decode("utf-8")
        conn.close()
        return res.status, text

    def data_with(self, **headers):
        status, text = self.ask("GET", "/api/prompts", headers)
        return status, json.loads(text)

    def act(self, action, rec_id="", drop=(), **override):
        headers = {"X-Prompts-Key": self.key, "Origin": self.origin, "Content-Type": "application/json"}
        headers.update(override)
        for name in drop:
            del headers[name]
        status, text = self.ask("POST", "/api/act", headers, json.dumps({"action": action, "id": rec_id}))
        return status, json.loads(text)

    def ids(self):
        return [r["id"] for r in self.data_with(**{"X-Prompts-Key": self.key})[1]["records"]]

    def test_page_files_need_no_key_and_hold_nothing_private(self):
        for path in ("/", "/app.js", "/logic.js", "/helper.js", "/art.js", "/style.css", "/?q=x"):
            status, text = self.ask("GET", path)
            self.assertEqual(status, 200, path)
            self.assertNotIn(self.key, text)
        for path in ("/server.py", "/.token", "/run/", "/../server.py", "/api/act"):
            self.assertEqual(self.ask("GET", path)[0], 404, path)

    def test_data_needs_the_key_and_the_right_host(self):
        self.assertEqual(self.data_with()[0], 403)
        self.assertEqual(self.data_with(**{"X-Prompts-Key": "0" * len(self.key)})[0], 403)
        self.assertEqual(self.data_with(**{"X-Prompts-Key": self.key, "Host": "evil.example"})[0], 403)
        status, body = self.data_with(**{"X-Prompts-Key": self.key})
        self.assertEqual(status, 200)
        self.assertEqual([(r["live"], r["log"], r["dir"]) for r in body["records"]],
                         [(True, True, True), (False, True, True), (False, False, False), (True, True, True), (False, True, True), (False, False, True)])
        self.assertEqual(body["records"][3]["prompt"], "a\u20285\u2028b\u0085c")
        self.assertEqual(body["health"], {"registered": True, "error": ""})
        self.assertNotIn(self.key, json.dumps(body))

    def test_idle_connections_are_dropped(self):
        idle = socket.create_connection(("127.0.0.1", self.port))
        idle.settimeout(25)
        started = time.time()
        self.assertEqual(idle.recv(1), b"", "the helper closes a connection that sends nothing")
        self.assertLess(time.time() - started, 20)
        idle.close()

    def test_key_file_is_private(self):
        self.assertEqual(stat.S_IMODE(os.stat(os.path.join(self.page, ".token")).st_mode), 0o600)

    def test_actions_refused_unless_key_origin_and_json(self):
        first = self.ids()[0]
        self.assertEqual(self.act("show_folder", first, drop=["X-Prompts-Key"])[0], 403)
        self.assertEqual(self.act("show_folder", first, drop=["Origin"])[0], 403)
        self.assertEqual(self.act("show_folder", first, Origin="http://evil.example")[0], 403)
        self.assertEqual(self.act("show_folder", first, Host="evil.example")[0], 403)
        self.assertEqual(self.act("show_folder", first, **{"Content-Type": "text/plain"})[0], 403)
        headers = {"X-Prompts-Key": self.key, "Origin": self.origin, "Content-Type": "application/json"}
        self.assertEqual(self.ask("POST", "/api/act", headers, "not json")[0], 400)
        self.assertEqual(self.ask("POST", "/api/act", headers, "[1]")[0], 400)
        self.assertEqual(self.ask("POST", "/api/act", headers, json.dumps({"action": "x" * 3000}))[0], 400)

    def test_actions_run_only_fixed_commands(self):
        live, old, gone = self.ids()[:3]
        self.assertEqual(self.act("show_folder", live)[1], {"ok": True, "message": "DRY /usr/bin/open " + self.work})
        self.assertEqual(self.act("open_log", live)[1]["message"], "DRY /usr/bin/open " + self.work + "/user_prompt.md")
        status, out = self.act("resume", live)
        self.assertTrue(out["ok"] and out["message"].startswith("DRY /usr/bin/open"), out)
        script = os.path.join(self.page, "run", "reopen-%s.command" % SID)
        self.assertEqual(stat.S_IMODE(os.stat(script).st_mode), 0o700)
        with open(script, encoding="utf-8") as fh:
            lines = fh.read().splitlines()
        self.assertEqual(lines[-1], "exec claude --resume " + SID)
        # the folder name survives the shell exactly, quote and space included
        landed = subprocess.run(["/bin/zsh", "-fc", lines[-2] + "; pwd -P"], capture_output=True, text=True).stdout.strip()
        self.assertEqual(landed, os.path.realpath(self.work))
        self.assertFalse(self.act("resume", old)[1]["ok"], "a session id that is not Claude's cannot be reopened")
        for action in ("resume", "open_log", "show_folder"):
            self.assertEqual(self.act(action, gone)[1], {"ok": False, "message": "That folder no longer exists."})
        self.assertFalse(self.act("show_folder", "no-such-id")[1]["ok"])
        self.assertEqual(self.act("rm -rf /", live)[1], {"ok": False, "message": "Unknown action."})
        bundle = self.ids()[5]
        self.assertEqual(self.act("show_folder", bundle)[1]["message"], "DRY /usr/bin/open -R " + os.path.join(self.home, "Tool.app"))

    def test_logger_error_is_shown_then_marked_seen(self):
        err = os.path.join(self.home, ".claude/prompts/.hook-errors")
        self.write(err, "first\nlast problem\n")
        self.assertEqual(self.data_with(**{"X-Prompts-Key": self.key})[1]["health"]["error"], "last problem")
        self.assertEqual(self.act("mark_errors_seen")[1], {"ok": True, "message": "Marked as seen"})
        self.assertTrue(os.path.exists(err + ".seen") and not os.path.exists(err))
        self.assertEqual(self.data_with(**{"X-Prompts-Key": self.key})[1]["health"]["error"], "")

    def test_a_failed_read_is_reported_and_not_remembered(self):
        self.write(self.ccp, BAD_CCP, 0o755)
        os.utime(self.data, None)  # as if a prompt was just logged
        try:
            body = self.data_with(**{"X-Prompts-Key": self.key})[1]
            self.assertEqual((body["records"], body["error"]), ([], "boom"))
        finally:
            self.write(self.ccp, GOOD_CCP, 0o755)
        body = self.data_with(**{"X-Prompts-Key": self.key})[1]
        self.assertEqual((len(body["records"]), body["error"]), (6, ""))


if __name__ == "__main__":
    unittest.main(verbosity=1)
