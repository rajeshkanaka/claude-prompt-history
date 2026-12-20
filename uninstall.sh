#!/bin/bash
# uninstall.sh — removes claude-prompt-history. Your prompt logs are kept.
#
# Nothing is deleted: the program files are moved to the Trash, so you can
# take them back out. ~/.claude/prompts and every user_prompt.md stay where they are.
set -euo pipefail

LABEL=com.claude-prompt-history.page
CLAUDE="$HOME/.claude"
HOOK="$CLAUDE/hooks/log-prompt.sh"
SETTINGS="$CLAUDE/settings.json"
TRASH="$HOME/.Trash/claude-prompt-history-$(date +%Y%m%d-%H%M%S)"

die() { printf 'uninstall.sh: %s\n' "$*" >&2; exit 1; }

# Check everything first, so a problem stops the script before anything is half removed.
command -v jq >/dev/null || die "jq is missing, so the hook entry cannot be removed safely. Install it with: brew install jq"
if [ -f "$SETTINGS" ]; then
  jq -e 'type == "object"' "$SETTINGS" >/dev/null 2>&1 || die "$SETTINGS is not valid JSON. Fix it, then run this again."
fi
# Some terminals are not allowed into the Trash; then a folder in your home is used instead.
mkdir -p "$TRASH" 2>/dev/null || { TRASH="$HOME/claude-prompt-history-removed-$(date +%Y%m%d-%H%M%S)"; mkdir -p "$TRASH"; }

# --no-launchd: leave the running page alone (test-install.sh works in a fake home).
[ "${1:-}" = "--no-launchd" ] || launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true

# Take the hook entry out of Claude Code's settings (backup first).
if [ -f "$SETTINGS" ] && jq -e --arg c "$HOOK" '[.hooks.UserPromptSubmit[]?.hooks[]? | (.command // "") | select(contains($c))] | length > 0' "$SETTINGS" >/dev/null; then
  cp -p "$SETTINGS" "$SETTINGS.before-prompt-history-removal"
  NEW=$(jq --arg c "$HOOK" '
    .hooks.UserPromptSubmit |= (map(.hooks |= map(select((.command // "") | contains($c) | not))) | map(select(.hooks | length > 0)))
    | if .hooks.UserPromptSubmit == [] then del(.hooks.UserPromptSubmit) else . end' "$SETTINGS")
  printf '%s\n' "$NEW" > "$SETTINGS"
  echo "Hook: removed from $SETTINGS"
fi

for item in "$CLAUDE/prompts-page" "$HOOK" "$CLAUDE/hooks/log-prompt.jq" "$HOME/bin/ccp" \
            "$CLAUDE/skills/prompt-search" "$HOME/Library/LaunchAgents/$LABEL.plist" \
            "$HOME/Desktop/My Prompts.webloc"; do
  [ -e "$item" ] && mv "$item" "$TRASH/"
done

echo "Removed. The program files were moved to: $TRASH"
echo "Kept: your prompt logs in $CLAUDE/prompts and each folder's user_prompt.md."
