#!/bin/bash
# log-prompt.sh — UserPromptSubmit hook, registered with "async": true.
#
# Appends every prompt you type to:
#   <project>/user_prompt.md         readable log in the folder Claude was started in
#   ~/.claude/prompts/<slug>.jsonl   one line per prompt; read by `ccp` and search.sh
#
# Why it prints nothing and always exits 0: a logger must never delay,
# block, or add text to a prompt. Real failures go to $ERR, which `ccp` reports.
#
# Backfill knobs (the live hook never sets these):
#   PROMPT_LOG_EPOCH=<unix secs>  log with this time, not now; skips the branch lookup
#   PROMPT_LOG_MD=0               write the .jsonl line only

# Byte-wise string handling: bash 3.2 took 14 s to split a 50 KB prompt in a UTF-8 locale.
export LC_ALL=C
# Prompts are private: new log files are readable by their owner only.
umask 077

LOG_DIR="$HOME/.claude/prompts"
ERR="$LOG_DIR/.hook-errors"
LOCK="$LOG_DIR/.lock"
MAX_CHARS=50000

mkdir -p "$LOG_DIR" 2>/dev/null
exec >/dev/null 2>>"$ERR"

# Hooks inherit whatever PATH Claude Code was started with, so it cannot be
# trusted to find a recent jq (this script needs 1.7+).
JQ=/opt/homebrew/bin/jq
[ -x "$JQ" ] || JQ=/usr/local/bin/jq
[ -x "$JQ" ] || JQ=/usr/bin/jq
[ -x "$JQ" ] || JQ=jq

INPUT=$(cat)

# The folder Claude was launched from, so a `cd` mid-session does not scatter entries.
DIR="${CLAUDE_PROJECT_DIR:-$("$JQ" -r '.cwd // empty' <<<"$INPUT" 2>/dev/null)}"
[ -n "$DIR" ] || exit 0
case "$DIR" in
  /tmp|/tmp/*|/private/tmp|/private/tmp/*|/private/var/*|/var/folders/*) exit 0 ;;
esac

BRANCH=""
[ -z "$PROMPT_LOG_EPOCH" ] && BRANCH=$(git -C "$DIR" branch --show-current 2>/dev/null)

# One jq call builds both outputs: line 1 = the JSON record, the rest = the markdown entry.
build() {
  "$JQ" -r --arg dir "$DIR" --arg branch "$BRANCH" \
           --arg epoch "${PROMPT_LOG_EPOCH:-}" --argjson max "$MAX_CHARS" \
           -f "${BASH_SOURCE[0]%.sh}.jq"
}
# A cut-off emoji arrives as a lone \udXXX escape, which jq refuses; retry with those replaced.
OUT=$(build <<<"$INPUT" 2>/dev/null) ||
OUT=$(perl -pe 's/\\u[dD][89abAB][0-9a-fA-F]{2}(?!\\u[dD][c-fC-F][0-9a-fA-F]{2})/\\ufffd/g;
                s/(?<!\\u[dD][89abAB][0-9a-fA-F]{2})\\u[dD][c-fC-F][0-9a-fA-F]{2}/\\ufffd/g' <<<"$INPUT" | build) || {
  echo "$(date '+%Y-%m-%d %H:%M:%S') log-prompt.sh: jq failed, prompt not logged (folder: $DIR)" >&2
  exit 0
}
[ -n "$OUT" ] || exit 0

SLUG=${DIR#/}
SLUG=${SLUG//\//-}
[ -n "$SLUG" ] || SLUG=root                                   # launched from /
[ "${#SLUG}" -le 200 ] || SLUG="${SLUG:0:180}-$(printf '%s' "$DIR" | cksum | cut -d' ' -f1)"   # file names stop at 255 bytes

# Write the folder log only where it is safe: folder exists and is writable,
# and git does not already track the file (new prompts would land in a commit).
MD="$DIR/user_prompt.md"
[ "$PROMPT_LOG_MD" = 0 ] && MD=""
if [ -n "$MD" ]; then
  if [ -e "$MD" ]; then [ -w "$MD" ] || MD=""; else [ -d "$DIR" ] && [ -w "$DIR" ] || MD=""; fi
fi
[ -n "$MD" ] && git -C "$DIR" ls-files --error-unmatch user_prompt.md >/dev/null 2>&1 && MD=""

# One writer at a time: bash writes long lines in pieces, and two sessions
# appending together could interleave them into a broken line.
n=0
until mkdir "$LOCK" 2>/dev/null; do
  n=$((n + 1))
  [ "$n" -eq 100 ] && rmdir "$LOCK" 2>/dev/null   # 2 s: the holder died, clear its lock
  [ "$n" -ge 200 ] && break                        # never wait forever
  sleep 0.02
done
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

printf '%s\n' "${OUT%%$'\n'*}" >> "$LOG_DIR/$SLUG.jsonl"
if [ -n "$MD" ]; then
  [ -s "$MD" ] || printf '# User Prompts Log — %s\n\n> Auto-logged by `log-prompt.sh` on UserPromptSubmit.\n> Secrets scrubbed · max %s characters per entry.\n\n' "${DIR##*/}" "$MAX_CHARS" >> "$MD"
  printf '%s\n\n' "${OUT#*$'\n'}" >> "$MD"
fi
exit 0
