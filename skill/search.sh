#!/usr/bin/env bash
# search.sh — search the prompt log (~/.claude/prompts/*.jsonl).
#
# Backs the `prompt-search` skill and the `ccp` finder. Filters the JSONL records
# written by hooks/log-prompt.sh by free text, folder, project, branch, type and
# date range. Streams files through jq, sorts externally, applies a limit, and
# renders human or JSON output.
#
# Author: pandharerajesh@gmail.com

set -euo pipefail

# ──────────────────────────────────────────────────────────────────────
# Constants
# ──────────────────────────────────────────────────────────────────────
PROMPTS_DIRS=("$HOME/.claude/prompts")   # appended by hooks/log-prompt.sh
# Optional: older logs kept elsewhere. One folder of .jsonl files per line.
EXTRA_DIRS_FILE="$HOME/.claude/prompts/.extra-dirs"
if [ -f "$EXTRA_DIRS_FILE" ]; then
  while IFS= read -r extra_dir || [ -n "$extra_dir" ]; do
    [ -n "$extra_dir" ] && PROMPTS_DIRS+=("$extra_dir")
  done < "$EXTRA_DIRS_FILE"
fi
DEFAULT_LIMIT=50
NL=$'\n'   # separates query terms inside $QUERY
SCRIPT_NAME="$(basename "$0")"

# ──────────────────────────────────────────────────────────────────────
# Defaults (mutated by argument parser)
# ──────────────────────────────────────────────────────────────────────
QUERY=""
PROJECT=""
DIR=""
DIR_REAL=""   # same folder with symlinks resolved (Claude Code records real paths)
BRANCH=""
TYPE=""
SINCE=""
UNTIL=""
LIMIT="$DEFAULT_LIMIT"
EMIT_JSON=0
COUNT_ONLY=0

# ──────────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────────
err() { printf '%s\n' "$*" >&2; }

die() {
  local code="$1"; shift
  err "ERROR: $*"
  exit "$code"
}

print_help() {
  cat <<'EOF'
search.sh — search the prompt log

USAGE
  search.sh [OPTIONS] [QUERY]

OPTIONS
  -d, --dir     <path>     Only records from this folder or any folder under it
  -p, --project <name>     Filter by project (substring, case-insensitive)
  -b, --branch  <name>     Filter by git branch (exact match)
  -t, --type    <type>     Filter by type: prompt | bash | skill
                           (skill = prompt records with is_skill:true)
  -s, --since   <date>     Show entries on or after date.
                           Accepts: ISO (2026-05-01), today, yesterday,
                           or "Nd" meaning N days ago (e.g. 7d).
  -u, --until   <date>     Show entries strictly before date.
                           Accepts the same forms as --since.
  -n, --limit   <N>        Cap results (default 50). Use 0 for no cap.
  -j, --json               Emit raw matched JSONL instead of formatted.
  -c, --count              Print only the count of matches.
  -h, --help               Show this help.

QUERY
  Free-text, case-insensitive, matched against the .prompt field
  (prompts) or .command field (bash records). Optional.
  Several words = all must appear, in any order.
  Quote a phrase to match it exactly: "rate limit".

EXAMPLES
  search.sh auth
  search.sh --project myrepo --since 7d "rate limit"
  search.sh --type skill --since yesterday
  search.sh --branch auth-refactor --json
  search.sh --since 2026-04-01 --until today --count
EOF
}

# ──────────────────────────────────────────────────────────────────────
# Date resolution
#
# Inputs accepted: ISO YYYY-MM-DD | "today" | "yesterday" | "<N>d"
# Output: YYYY-MM-DD, a calendar day in the LOCAL time zone.
#
# Why local: records store UTC, but dates are shown and remembered in local
# time. With UTC day boundaries a prompt typed at 00:22 IST on 11 Dec
# (18:52Z on 10 Dec) was listed as 11 Dec yet missed by `--since 2026-12-11`.
#
# Each bound is that day's local midnight, converted to a UTC instant:
#   --since <D>  →  records >= local 00:00 of D
#   --until <D>  →  records <  local 00:00 of D
# Because ts is stored as `YYYY-MM-DDTHH:MM:SSZ`, lexicographic
# comparison is equivalent to chronological — no parsing per row.
# ──────────────────────────────────────────────────────────────────────
resolve_date_to_iso() {
  # Echoes a YYYY-MM-DD on success, returns nonzero on failure.
  local input="$1"
  case "$input" in
    today)
      date '+%Y-%m-%d'
      ;;
    yesterday)
      date -v-1d '+%Y-%m-%d'
      ;;
    *d)
      local n="${input%d}"
      [[ "$n" =~ ^[0-9]+$ ]] || return 1
      date -v-"${n}"d '+%Y-%m-%d'
      ;;
    [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9])
      # Validate it's a real calendar date by reparsing it.
      if [ "$(date -j -f '%Y-%m-%d' "$input" '+%Y-%m-%d' 2>/dev/null)" = "$input" ]; then
        printf '%s\n' "$input"
      else
        return 1
      fi
      ;;
    *)
      return 1
      ;;
  esac
}

# ──────────────────────────────────────────────────────────────────────
# Argument parser (manual — macOS bash 3.2 has no GNU getopt-long)
# ──────────────────────────────────────────────────────────────────────
parse_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      -h|--help)
        print_help
        exit 0
        ;;
      -p|--project)
        [ $# -ge 2 ] || die 2 "$1 requires a value"
        PROJECT="$2"; shift 2 ;;
      -d|--dir)
        [ $# -ge 2 ] || die 2 "$1 requires a value"
        # Absolute path, no trailing slash. A folder that no longer exists is kept as typed.
        DIR="$(cd "$2" 2>/dev/null && pwd || printf '%s' "${2%/}")"
        DIR_REAL="$(cd "$2" 2>/dev/null && pwd -P || printf '%s' "$DIR")"; shift 2 ;;
      -b|--branch)
        [ $# -ge 2 ] || die 2 "$1 requires a value"
        BRANCH="$2"; shift 2 ;;
      -t|--type)
        [ $# -ge 2 ] || die 2 "$1 requires a value"
        TYPE="$2"; shift 2 ;;
      -s|--since)
        [ $# -ge 2 ] || die 2 "$1 requires a value"
        SINCE="$2"; shift 2 ;;
      -u|--until)
        [ $# -ge 2 ] || die 2 "$1 requires a value"
        UNTIL="$2"; shift 2 ;;
      -n|--limit)
        [ $# -ge 2 ] || die 2 "$1 requires a value"
        [[ "$2" =~ ^[0-9]+$ ]] || die 2 "--limit must be a non-negative integer (got: $2)"
        LIMIT="$2"; shift 2 ;;
      -j|--json)
        EMIT_JSON=1; shift ;;
      -c|--count)
        COUNT_ONLY=1; shift ;;
      --)
        shift
        # remaining args are query terms
        while [ $# -gt 0 ]; do QUERY="${QUERY:+$QUERY$NL}$1"; shift; done
        break ;;
      -*)
        die 2 "unknown option: $1 (try --help)"
        ;;
      *)
        # Free-text query. Each argument is one term and a record must
        # contain all of them, in any order: `search.sh rate limit` finds
        # both words anywhere; `search.sh "rate limit"` finds the phrase.
        QUERY="${QUERY:+$QUERY$NL}$1"
        shift ;;
    esac
  done

  # Validate type early.
  if [ -n "$TYPE" ]; then
    case "$TYPE" in
      prompt|bash|skill) ;;
      *) die 2 "--type must be one of: prompt, bash, skill (got: $TYPE)" ;;
    esac
  fi
}

# ──────────────────────────────────────────────────────────────────────
# Sanity: required tools
# ──────────────────────────────────────────────────────────────────────
require_jq() {
  command -v jq >/dev/null 2>&1 || die 2 "jq required (brew install jq)"
}

# ──────────────────────────────────────────────────────────────────────
# Color setup
# ──────────────────────────────────────────────────────────────────────
setup_colors() {
  # Disable color when:
  #  - NO_COLOR env var is set (any non-empty value)
  #  - stdout is not a TTY
  #  - --json or --count (machine-consumed)
  if [ -n "${NO_COLOR:-}" ] || [ ! -t 1 ] || [ "$EMIT_JSON" -eq 1 ] || [ "$COUNT_ONLY" -eq 1 ]; then
    C_RESET="" C_CYAN="" C_YELLOW="" C_DIM="" C_WHITE="" C_GREEN="" C_MAGENTA=""
  else
    C_RESET=$'\033[0m'
    C_CYAN=$'\033[36m'
    C_YELLOW=$'\033[33m'
    C_DIM=$'\033[2m'
    C_WHITE=$'\033[37m'
    C_GREEN=$'\033[32m'
    C_MAGENTA=$'\033[35m'
  fi
}

# ──────────────────────────────────────────────────────────────────────
# Build date boundaries
# ──────────────────────────────────────────────────────────────────────
SINCE_TS=""   # inclusive lower bound on ts (ISO UTC string), or empty
UNTIL_TS=""   # exclusive upper bound on ts, or empty

# Local midnight of YYYY-MM-DD as a UTC timestamp string.
local_midnight_utc() {
  date -j -u -r "$(date -j -f '%Y-%m-%d %H:%M:%S' "$1 00:00:00" '+%s')" '+%Y-%m-%dT%H:%M:%SZ'
}

build_date_bounds() {
  if [ -n "$SINCE" ]; then
    local d
    d="$(resolve_date_to_iso "$SINCE")" || die 2 "invalid --since: $SINCE"
    SINCE_TS="$(local_midnight_utc "$d")"
  fi
  if [ -n "$UNTIL" ]; then
    local d
    d="$(resolve_date_to_iso "$UNTIL")" || die 2 "invalid --until: $UNTIL"
    # --until <D> is exclusive: records strictly before start-of-day on D.
    UNTIL_TS="$(local_midnight_utc "$d")"
  fi
}

# ──────────────────────────────────────────────────────────────────────
# Run the search.
#
# Approach: per-file jq filter → tab-prefixed (ts<TAB>jsonl) lines → external
# sort -r (reverse, so newest first) → strip prefix → head -n LIMIT.
#
# Why this shape?
#   • jq runs in streaming mode (no -s), so memory is bounded per file.
#   • sort(1) is mmap'd and very fast on tab-prefixed lines.
#   • The TS prefix is ISO 8601 UTC, which sorts correctly as text.
#   • A single sort across files avoids per-file ordering bugs.
# ──────────────────────────────────────────────────────────────────────
run_search() {
  shopt -s nullglob
  local files=() d
  for d in "${PROMPTS_DIRS[@]}"; do files+=( "$d"/*.jsonl ); done
  shopt -u nullglob

  if [ ${#files[@]} -eq 0 ]; then
    err "No prompt history found in: ${PROMPTS_DIRS[*]}"
    if [ "$COUNT_ONLY" -eq 1 ]; then
      printf '0\n'
    fi
    exit 0
  fi

  # The jq filter — note all user values flow in via --arg, never
  # interpolated into program text, so quoting/regex metacharacters in
  # the query are safe.
  #
  # Type semantics:
  #   prompt → records with .type == "prompt" AND is_skill != true
  #   bash   → records with .type == "bash"
  #   skill  → records with .type == "prompt" AND is_skill == true
  #
  # If a record has no .type field (older logs), treat it as "prompt".
  local jq_filter='
    def rec_type:
      (.type // "prompt") as $t
      | if $t == "prompt" and (.is_skill == true) then "skill" else $t end;

    def text_field:
      (.prompt // .command // "") | tostring;

    # Case-insensitive, like the macOS file system: -d ~/work must find ~/Work.
    def under($d):
      ((.cwd // "") | ascii_downcase) as $c | ($d | ascii_downcase) as $e
      | $e != "" and ( $c == $e or ( $c | startswith($e + "/") ) );

    select(
      ( $type == ""    or rec_type == $type )
      and
      ( $project == "" or ( (.project // "") | ascii_downcase | contains($project | ascii_downcase) ) )
      and
      ( $dir == ""     or under($dir) or under($dirp) )
      and
      ( $branch == ""  or (.branch // "") == $branch )
      and
      ( $since == ""   or (.ts // "") >= $since )
      and
      ( $until == ""   or (.ts // "") <  $until )
      and
      ( $q == ""       or ( (text_field | ascii_downcase) as $t
                            | all($q | ascii_downcase | split("\n")[]; . as $w | $t | contains($w)) ) )
    )
  '

  # Stream matching records to a tab-prefixed line for sort+limit.
  # We append ts|jsonl pairs across all files into one pipe and sort once.
  #
  # Note: jq's -c output is single-line per record, so the embedded
  # newline-free invariant is preserved for `sort`.
  local sorted_matches
  sorted_matches="$(
    jq -rR --arg q       "$QUERY"     \
           --arg project "$PROJECT"   \
           --arg dir     "$DIR"       \
           --arg dirp    "$DIR_REAL"  \
           --arg branch  "$BRANCH"    \
           --arg type    "$TYPE"      \
           --arg since   "$SINCE_TS"  \
           --arg until   "$UNTIL_TS"  \
      'fromjson? // empty | '"$jq_filter"' | (.ts // "") + "\t" + tojson' \
      "${files[@]}" \
    | LC_ALL=C sort -t $'\t' -k1,1 -r
  )" || true
  # ^ `|| true` so we don't die on empty matches; the pipeline above is
  # tolerant: malformed lines are dropped via `fromjson? // empty`, and
  # the filter naturally yields no output when nothing matches.

  if [ -z "$sorted_matches" ]; then
    if [ "$COUNT_ONLY" -eq 1 ]; then
      printf '0\n'
    fi
    return 0
  fi

  # Apply LIMIT (0 = unbounded). Doing this after sort guarantees we
  # return the *most recent* N rather than the first N seen.
  if [ "$LIMIT" -gt 0 ]; then
    sorted_matches="$(printf '%s\n' "$sorted_matches" | sed -n "1,${LIMIT}p")"
  fi

  if [ "$COUNT_ONLY" -eq 1 ]; then
    # Re-run without limit for an accurate total.
    local total
    total="$(
      jq -cR --arg q       "$QUERY"     \
             --arg project "$PROJECT"   \
           --arg dir     "$DIR"       \
           --arg dirp    "$DIR_REAL"  \
             --arg branch  "$BRANCH"    \
             --arg type    "$TYPE"      \
             --arg since   "$SINCE_TS"  \
             --arg until   "$UNTIL_TS"  \
        'fromjson? // empty | '"$jq_filter"' | 1' \
        "${files[@]}" \
      | wc -l \
      | tr -d ' '
    )"
    printf '%s\n' "${total:-0}"
    return 0
  fi

  if [ "$EMIT_JSON" -eq 1 ]; then
    # Strip the leading "ts<TAB>" prefix and emit raw JSONL.
    printf '%s\n' "$sorted_matches" | cut -f2-
    return 0
  fi

  # Pretty render. Pipe back through jq to format each line.
  # Field layout: YYYY-MM-DD HH:MM [project/branch] (type) text
  printf '%s\n' "$sorted_matches" \
    | cut -f2- \
    | jq -r --arg cR "$C_RESET"   \
            --arg cC "$C_CYAN"    \
            --arg cY "$C_YELLOW"  \
            --arg cD "$C_DIM"     \
            --arg cW "$C_WHITE"   \
            --arg cG "$C_GREEN"   \
            --arg cM "$C_MAGENTA" '
      def rec_type:
        (.type // "prompt") as $t
        | if $t == "prompt" and (.is_skill == true) then "skill" else $t end;
      def text_field:
        (.prompt // .command // "") | tostring;
      def truncate($n):
        if (length // 0) > $n then (.[0:$n] + "…") else . end;
      def color_for_type:
        rec_type as $t
        | if   $t == "prompt" then $cW
          elif $t == "bash"   then $cG
          elif $t == "skill"  then $cM
          else $cW end;

      # ts is UTC "YYYY-MM-DDTHH:MM:SSZ"; show it as local "YYYY-MM-DD HH:MM"
      ((.ts // "") | try (fromdateiso8601 | strflocaltime("%Y-%m-%d %H:%M")) catch .) as $when
      | (.project // "?") as $proj
      | (.branch  // "?") as $br
      | rec_type as $t
      | (text_field | gsub("[\n\r\t]+"; " ") | truncate(100)) as $txt
      | $cC + $when + $cR
        + " ["
        + $cY + $proj + $cR + $cD + "/" + $br + $cR
        + "] "
        + $cD + "(" + $cR + color_for_type + $t + $cR + $cD + ")" + $cR
        + " "
        + $txt
    '
}

# ──────────────────────────────────────────────────────────────────────
# Main
# ──────────────────────────────────────────────────────────────────────
main() {
  parse_args "$@"
  require_jq
  setup_colors
  build_date_bounds
  run_search
}

main "$@"
