---
name: prompt-search
description: Search, find, recall or grep past Claude Code prompts and slash commands. One log, searched with search.sh by text, folder, project, branch, type or date. Use for "what did I ask about X", "find my prompt for Y", "which folder did I run Z in". Not for the live session.
---

# prompt-search

Finds prompts the user typed in earlier Claude Code sessions. Part of
[claude-prompt-history](https://github.com/rajeshkanaka/claude-prompt-history).

## Where the data is

- `~/.claude/hooks/log-prompt.sh` (a `UserPromptSubmit` hook) appends every
  prompt to `~/.claude/prompts/<folder-slug>.jsonl` and to `user_prompt.md` in
  the folder Claude Code was started from.
- Each record has `ts` (ISO, UTC), `cwd`, `project`, `branch`, `session_id`,
  `prompt`, `is_skill`, `truncated`.
- Secrets are masked when the record is written. The masking is best-effort,
  so still read a prompt before quoting it somewhere shared.

## How to search

Always run the script. Do not hand-roll `jq` or `grep` over the log.

```bash
~/.claude/skills/prompt-search/search.sh [OPTIONS] [WORDS]
```

| The user wants | Flag |
|---|---|
| prompts containing all these words, any order | trailing `WORDS` |
| a folder and everything under it | `-d, --dir <path>` |
| a project name | `-p, --project <substring>` |
| a git branch | `-b, --branch <exact>` |
| only prompts or only slash commands | `-t, --type prompt\|skill` |
| a time window (local days) | `-s, --since` and `-u, --until` with `YYYY-MM-DD`, `today`, `yesterday` or `Nd` |
| more or fewer rows | `-n, --limit <N>` (default 50, `0` = all) |
| raw records | `-j, --json` |
| just the number | `-c, --count` |

Example: `search.sh -d ~/work -s 45d "rate limit"`

## After searching

- A question ("what did I ask about X?") gets a short plain answer with the
  date and folder of the best matches, not a dump of rows.
- Point the user to the click page for browsing: `http://127.0.0.1:47800`
  (their "My Prompts" Desktop shortcut). A link can open it on a search:
  `http://127.0.0.1:47800/?q=rate+limit&folder=~/work&when=45`.
- Zero results: widen the dates, drop the folder, use fewer words. Never
  invent a record.

## Limits

- The current session's newest prompts may not be in the log yet.
- Only prompts sent after the hook was installed are there.
