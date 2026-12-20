# log-prompt.jq — turns one UserPromptSubmit hook input into two outputs:
# line 1 = the JSON record, the rest = the markdown entry. Run by log-prompt.sh.
# Arguments: $dir, $branch, $epoch ("" = now), $max (characters kept per prompt).

# VC = characters a credential value is made of. Values are masked only when they
# look like a credential, so code such as `token = request.headers.get(...)`,
# `password: ${DB_PASSWORD}` or `secret: 2026-12-20` is left alone.
# Known limit: a letters-only password after `password=` is not recognised.
def scrub:
    gsub("-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----"; "[REDACTED private key]")
  | gsub("\\bsk-[A-Za-z0-9_-]{20,}"; "[REDACTED]")
  | gsub("\\b[spr]k_(?:live|test)_[A-Za-z0-9]{16,}"; "[REDACTED]")
  | gsub("\\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{30,})"; "[REDACTED]")
  | gsub("\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b"; "[REDACTED]")
  | gsub("\\bAIza[0-9A-Za-z_-]{35}"; "[REDACTED]")
  | gsub("\\bxox[baprs]-[A-Za-z0-9-]{10,}"; "[REDACTED]")
  | gsub("\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}"; "[REDACTED]")
  # user:password@ in a URL (user may be empty, as in redis://:pw@host)
  | gsub("(?<a>://[^:/@\\s]*:)[^@/\\s]+@"; .a + "[REDACTED]@")
  | gsub("(?<k>(?i:bearer|basic)\\s+)[A-Za-z0-9_\\-.=+/]{20,}"; .k + "[REDACTED]")
  # command-line flags: --password x, --token=x, curl -u user:pass
  | gsub("(?<k>--(?i:password|passwd|token|secret|api-?key)(?:=|\\s+))[^\\s\"\\x27]{6,}"; .k + "[REDACTED]")
  | gsub("(?<k>\\s(?:-u|--user)\\s+[^:\\s]+:)[^\\s\"\\x27]+"; .k + "[REDACTED]")
  # NAME = value. Passwords: 6+ characters with a digit or symbol.
  | gsub("(?<k>(?i:password|passwd|pwd)[A-Za-z0-9_-]{0,40}[\"\\x27]?\\s*[=:]\\s*[\"\\x27]?)(?=[A-Za-z0-9_\\-+/=.~!@#%^&*]*[0-9!@#%^&*])(?![A-Za-z0-9_\\-+/=.~!@#%^&*]*\\()[A-Za-z0-9_\\-+/=.~!@#%^&*]{6,}"; .k + "[REDACTED]")
  # Keys and tokens: 10+ characters with both a letter and a digit, not a function call.
  | gsub("(?<k>(?i:secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[A-Za-z0-9_-]{0,40}[\"\\x27]?\\s*[=:]\\s*[\"\\x27]?)(?=[A-Za-z0-9_\\-+/=.~!@#%^&*]*[0-9])(?=[A-Za-z0-9_\\-+/=.~!@#%^&*]*[A-Za-z])(?![A-Za-z0-9_\\-+/=.~!@#%^&*]*\\()[A-Za-z0-9_\\-+/=.~!@#%^&*]{10,}"; .k + "[REDACTED]");

(if $epoch == "" then now else ($epoch | tonumber) end | floor) as $t
| (.session_id // "") as $sid
| (.prompt // "" | tostring) as $raw
| select($raw | test("\\S"))
# This hook also fires when a background agent reports back; that is not a typed prompt.
| select($raw | test("\\A\\s*<task-notification>") | not)
| (($raw | length) > $max) as $cut
# Cut before scrubbing (scrub cost grows faster than length) and drop the
# half word at the cut so a credential is never left partly visible.
| (if $cut then $raw[0:$max] | sub("\\S+\\z"; "") else $raw end | scrub) as $s
| (if $cut then $s + "\n…[cut here: \($raw | length) characters in total]" else $s end) as $p
# "/name" or "/name args" on one line is a command. A file path like /Users/x/y is not.
| (if ($raw | test("\\A/[a-zA-Z][a-zA-Z0-9_:-]*([ \\t][^\\n]*)?\\z")) then $p else null end) as $skill
# search.sh and the page read exactly these fields.
| ( { type: "prompt",
      ts: ($t | strftime("%Y-%m-%dT%H:%M:%SZ")),
      cwd: $dir,
      project: ($dir | split("/") | last),
      branch: $branch,
      session_id: $sid,
      transcript_path: (.transcript_path // ""),
      is_skill: ($skill != null),
      skill_line: $skill,
      prompt: $p,
      truncated: $cut,
      original_bytes: ($raw | utf8bytelength) } | tojson ),
  "## [\($t | strflocaltime("%Y-%m-%d %H:%M:%S")) session:\($sid[0:8])]\(if $skill != null then " _(skill)_" else "" end)\n\n\($p)\n\n---"
