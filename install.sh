#!/bin/bash
# install.sh — installs claude-prompt-history for the current macOS user.
#
#   ./install.sh              install or update, then start the page
#   ./install.sh --no-launchd  install everything but do not start the page (used by test-install.sh)
#
# Safe to run again: program files are replaced, your prompt logs are never
# touched, and settings.json is backed up before the one hook entry is added.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
PORT=${PROMPTS_PAGE_PORT:-47800}
LABEL=com.claude-prompt-history.page
CLAUDE="$HOME/.claude"
PAGE="$CLAUDE/prompts-page"
HOOK="$CLAUDE/hooks/log-prompt.sh"
SETTINGS="$CLAUDE/settings.json"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
SHORTCUT="$HOME/Desktop/My Prompts.webloc"
START=1
case "${1:-}" in
  "") ;;
  --no-launchd) START=0 ;;
  -h|--help) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "install.sh: unknown option $1 (try --help)" >&2; exit 2 ;;
esac

say() { printf '%s\n' "$*"; }
die() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }

# ---- 1. What it needs ------------------------------------------------------
[ "$(uname)" = Darwin ] || die "this tool runs on macOS only."
command -v jq >/dev/null || die "jq is missing. Install it with: brew install jq"
JQ_VERSION=$(jq --version) jq -ne '$ENV.JQ_VERSION | ltrimstr("jq-") | split(".") | map(tonumber? // 0)
                                   | .[0] > 1 or (.[0] == 1 and .[1] >= 7)' >/dev/null ||
  die "jq 1.7 or newer is needed (found $(jq --version)). Update it with: brew upgrade jq"
/usr/bin/python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' 2>/dev/null ||
  die "/usr/bin/python3 (3.9+) is missing. Install Apple's command line tools with: xcode-select --install"
command -v fzf >/dev/null || say "Note: fzf is not installed. The page works without it; the terminal finder (ccp) needs: brew install fzf"

# Something else on the port? Stop before changing anything. (Our own running page is fine.)
if [ "$START" -eq 1 ] && ! launchctl print "gui/$UID/$LABEL" >/dev/null 2>&1 &&
   lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  die "port $PORT is already in use. Nothing was changed. Pick another: PROMPTS_PAGE_PORT=47900 ./install.sh"
fi

# ---- 2. Files --------------------------------------------------------------
mkdir -p "$CLAUDE/hooks" "$CLAUDE/skills/prompt-search" "$HOME/bin" "$HOME/Library/LaunchAgents" "$HOME/Desktop"
mkdir -p "$CLAUDE/prompts" "$PAGE"
chmod 700 "$CLAUDE/prompts" "$PAGE"   # prompts are private: no other account on this Mac may read them

install -m 755 "$HERE/hook/log-prompt.sh" "$HOOK"
install -m 644 "$HERE/hook/log-prompt.jq" "$CLAUDE/hooks/log-prompt.jq"
# A different tool already called ccp? Keep a copy of it.
if [ -f "$HOME/bin/ccp" ] && ! grep -q "find past Claude Code prompts" "$HOME/bin/ccp"; then
  cp -p "$HOME/bin/ccp" "$HOME/bin/ccp.before-prompt-history"
  say "Note: your existing ~/bin/ccp was kept as ~/bin/ccp.before-prompt-history"
fi
install -m 755 "$HERE/bin/ccp" "$HOME/bin/ccp"
install -m 755 "$HERE/skill/search.sh" "$CLAUDE/skills/prompt-search/search.sh"
install -m 644 "$HERE/skill/SKILL.md" "$CLAUDE/skills/prompt-search/SKILL.md"
for f in server.py index.html style.css logic.js helper.js art.js app.js; do
  install -m 644 "$HERE/page/$f" "$PAGE/$f"
done

# ---- 3. The hook: one entry in Claude Code's settings ----------------------
[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
jq -e 'type == "object"' "$SETTINGS" >/dev/null 2>&1 || die "$SETTINGS is not valid JSON. Fix it, then run this again."
# Claude Code runs the command through a shell, so a home folder with a space needs quotes.
HOOK_CMD=$HOOK
case "$HOOK" in *[[:space:]]*) HOOK_CMD="\"$HOOK\"" ;; esac
if jq -e --arg c "$HOOK" '[.hooks.UserPromptSubmit[]?.hooks[]? | (.command // "") | select(contains($c))] | length > 0' "$SETTINGS" >/dev/null; then
  say "Hook: already registered."
else
  cp -p "$SETTINGS" "$SETTINGS.before-prompt-history"
  NEW=$(jq --arg c "$HOOK_CMD" '.hooks.UserPromptSubmit += [{hooks: [{type: "command", command: $c, async: true, timeout: 10}]}]' "$SETTINGS")
  printf '%s\n' "$NEW" > "$SETTINGS"   # written in place, so a symlinked settings.json stays a symlink
  say "Hook: registered (backup: $SETTINGS.before-prompt-history)."
fi

# ---- 4. The page: its key, its launch agent, its Desktop shortcut ----------
KEY_FILE="$PAGE/.token"
[ -s "$KEY_FILE" ] || (umask 077; /usr/bin/python3 -c 'import secrets; print(secrets.token_hex(24))' > "$KEY_FILE")

# The home folder goes into an XML file through sed: escape what each of them treats as special.
SAFE_HOME=$(printf '%s' "$HOME" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/[&|\\]/\\&/g')
sed -e "s|__HOME__|$SAFE_HOME|g" -e "s|__PORT__|$PORT|g" -e "s|__LABEL__|$LABEL|g" \
  "$HERE/launchd/page.plist" > "$PLIST"

# The shortcut carries the key, so only its owner may read it.
(umask 077; cat > "$SHORTCUT" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>URL</key>
    <string>http://127.0.0.1:$PORT/#k=$(cat "$KEY_FILE")</string>
</dict>
</plist>
EOF
)
chmod 600 "$SHORTCUT"

if [ "$START" -eq 1 ]; then
  launchctl bootout "gui/$UID/$LABEL" 2>/dev/null && sleep 1
  launchctl bootstrap "gui/$UID" "$PLIST"
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break
    sleep 0.5
  done
  curl -s -o /dev/null "http://127.0.0.1:$PORT/" || die "the page did not start. See $PAGE/server.log"
  open "$SHORTCUT"
fi

say ""
say "Installed. Every prompt you send in Claude Code is now saved."
say "  Page:      open \"My Prompts\" on your Desktop"
say "  Terminal:  ~/bin/ccp --help"
say ""
say "One tip: keep the per-folder logs out of your commits:"
say "  f=\$(git config --global --path core.excludesfile || echo ~/.config/git/ignore)"
say "  mkdir -p \"\$(dirname \"\$f\")\" && echo user_prompt.md >> \"\$f\""
