#!/bin/bash
# test-install.sh — the whole tool, end to end, in an empty home folder:
# install, log a prompt through the real hook, find it with ccp and through the
# page, uninstall. Your real home is not touched and launchd is not used.
#
# The fake home is made inside this repo (git-ignored) and left there afterwards:
# the hook skips temp folders on purpose, so /tmp would test nothing.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
# A space in the path on purpose: every script must cope with one.
export HOME="$HERE/.test-home/$(date +%Y%m%d-%H%M%S)-$$/my home"
PORT=47890
PROJECT="$HOME/work/shop"
SECRET="abc123secretXYZ9"
mkdir -p "$PROJECT" "$HOME/.claude"
# Settings a real user might already have: another setting, and a hook that is not a command.
echo '{"model": "opus", "hooks": {"UserPromptSubmit": [{"hooks": [{"type": "prompt", "prompt": "be kind"}]}]}}' > "$HOME/.claude/settings.json"

pass() { echo "ok    $1"; }
fail() { echo "FAIL  $1"; exit 1; }
check() { local name=$1; shift; if "$@" >/dev/null 2>&1; then pass "$name"; else fail "$name"; fi; }
mode() { stat -f '%Lp' "$1"; }
hooks() { jq '[.hooks.UserPromptSubmit[]?.hooks[]? | (.command // "") | select(contains("/log-prompt.sh"))] | length' "$HOME/.claude/settings.json"; }
kept() { jq -e '.model == "opus" and ([.hooks.UserPromptSubmit[].hooks[] | select(.type == "prompt")] | length == 1)' "$HOME/.claude/settings.json" >/dev/null; }

# ---- install, twice
"$HERE/install.sh" --no-launchd >/dev/null
"$HERE/install.sh" --no-launchd >/dev/null
[ "$(hooks)" = 1 ] && pass "hook registered once, even after a second install" || fail "hook entries: $(hooks)"
kept && pass "your other settings and hooks are kept" || fail "install changed other settings"
jq -e '[.hooks.UserPromptSubmit[].hooks[] | .command // ""] | any(startswith("\""))' "$HOME/.claude/settings.json" >/dev/null &&
  pass "hook command is quoted, because this home folder has a space" || fail "hook command not quoted"
plutil -lint "$HOME/Library/LaunchAgents/com.claude-prompt-history.page.plist" >/dev/null && pass "launch agent file is valid" || fail "launch agent file"
[ "$(mode "$HOME/.claude/prompts")" = 700 ] && [ "$(mode "$HOME/.claude/prompts-page/.token")" = 600 ] &&
  [ "$(mode "$HOME/Desktop/My Prompts.webloc")" = 600 ] && pass "log folder, key and shortcut are private" || fail "permissions"
KEY=$(cat "$HOME/.claude/prompts-page/.token")
check "shortcut carries the key" grep -q "127.0.0.1:47800/#k=$KEY" "$HOME/Desktop/My Prompts.webloc"
check "launch agent points at this home" grep -q "$HOME/.claude/prompts-page/server.py" "$HOME/Library/LaunchAgents/com.claude-prompt-history.page.plist"

# ---- the hook writes both logs and masks a secret
jq -nc --arg p "add a rate limit to the login route, token=$SECRET" \
  '{session_id: "11111111-2222-3333-4444-555555555555", prompt: $p}' |
  CLAUDE_PROJECT_DIR="$PROJECT" "$HOME/.claude/hooks/log-prompt.sh"
check "prompt saved in the shared log" grep -q "rate limit" "$HOME/.claude/prompts/"*.jsonl
check "prompt saved in the folder's user_prompt.md" grep -q "rate limit" "$PROJECT/user_prompt.md"
[ "$(mode "$PROJECT/user_prompt.md")" = 600 ] && pass "the folder log is readable by its owner only" || fail "user_prompt.md mode $(mode "$PROJECT/user_prompt.md")"
! grep -rq "$SECRET" "$HOME/.claude/prompts" "$PROJECT" && pass "secret masked in both" || fail "secret was written to the log"
[ ! -s "$HOME/.claude/prompts/.hook-errors" ] && pass "hook reported no errors" || fail "$(cat "$HOME/.claude/prompts/.hook-errors")"

# ---- the terminal finder
[ "$("$HOME/bin/ccp" -a -l limit rate | wc -l | tr -d ' ')" = 1 ] && pass "ccp finds it (words in any order)" || fail "ccp"
[ "$("$HOME/bin/ccp" -d "$HOME/work" -l | wc -l | tr -d ' ')" = 1 ] && pass "ccp finds it from the parent folder" || fail "ccp -d"

# ---- the page
PROMPTS_PAGE_PORT=$PORT PROMPTS_PAGE_DRY=1 /usr/bin/python3 "$HOME/.claude/prompts-page/server.py" &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for _ in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.5; done
[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/prompts")" = 403 ] && pass "page refuses a request without the key" || fail "no-key request"
[ "$(curl -s -H "X-Prompts-Key: $KEY" "http://127.0.0.1:$PORT/api/prompts" | jq '.records | length')" = 1 ] &&
  pass "page lists the prompt with the key" || fail "page data"
[ "$(curl -s -H "X-Prompts-Key: $KEY" "http://127.0.0.1:$PORT/api/prompts" | jq -r '.health.registered')" = true ] &&
  pass "page reports that saving is on" || fail "page health"
kill $SERVER 2>/dev/null; wait $SERVER 2>/dev/null || true; trap - EXIT

# ---- uninstall keeps the logs
"$HERE/uninstall.sh" --no-launchd >/dev/null
[ "$(hooks)" = 0 ] && pass "uninstall removed the hook entry" || fail "hook still registered"
kept && pass "uninstall kept your other settings and hooks" || fail "uninstall changed other settings"
[ ! -e "$HOME/.claude/prompts-page" ] && [ ! -e "$HOME/bin/ccp" ] && pass "uninstall moved the program files to the Trash" || fail "files left behind"
check "uninstall kept the prompt logs" grep -q "rate limit" "$HOME/.claude/prompts/"*.jsonl "$PROJECT/user_prompt.md"

echo "All checks passed."
