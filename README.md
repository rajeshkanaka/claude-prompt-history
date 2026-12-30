<h1 align="center">
<img src="assets/hero.svg" width="100%" alt="claude-prompt-history: shell history for your Claude Code prompts. The words 'rate limit' are typed into a search box and four past prompts appear with the matching words marked in yellow.">
</h1>

<div align="center">

<a href="https://github.com/rajeshkanaka/claude-prompt-history/actions/workflows/checks.yml"><img src="https://img.shields.io/github/actions/workflow/status/rajeshkanaka/claude-prompt-history/checks.yml?branch=main&label=checks&style=flat-square&labelColor=17212B" alt="Checks"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2B3FA8?style=flat-square&labelColor=17212B" alt="MIT license"></a>
<img src="https://img.shields.io/badge/runs%20on-macOS-2B3FA8?style=flat-square&labelColor=17212B&logo=apple&logoColor=white" alt="Runs on macOS">
<img src="https://img.shields.io/badge/made%20for-Claude%20Code-2B3FA8?style=flat-square&labelColor=17212B" alt="Made for Claude Code">
<img src="https://img.shields.io/badge/your%20prompts-stay%20on%20your%20Mac-FFE27A?style=flat-square&labelColor=17212B" alt="Your prompts stay on your Mac">

<br><br>

<a href="#install"><b>Install</b></a>
&nbsp;&nbsp;&nbsp;&nbsp;
<a href="#the-page"><b>The page</b></a>
&nbsp;&nbsp;&nbsp;&nbsp;
<a href="#the-terminal"><b>The terminal</b></a>
&nbsp;&nbsp;&nbsp;&nbsp;
<a href="#how-it-works"><b>How it works</b></a>
&nbsp;&nbsp;&nbsp;&nbsp;
<a href="#privacy"><b>Privacy</b></a>
&nbsp;&nbsp;&nbsp;&nbsp;
<a href="#questions"><b>Questions</b></a>

</div>

<br>

> You wrote a great prompt three weeks ago. Which folder was it in? What were the exact words?
>
> Your shell remembers the commands you ran. Claude Code keeps your prompts in a file that is
> hard to read by hand, and deletes old sessions after about a month.
> **claude-prompt-history** gives your prompts the memory your shell already has.

It saves every prompt the moment you send it, masks keys and passwords, and keeps two plain-text
copies: one beside your project, one in a shared log. Then it gives you a page where you find any
past prompt by word, folder or date, copy it with one click, or reopen the session it came from.

<div align="center">
<br>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/page-dark.png">
  <img src="assets/page-light.png" width="92%" alt="The My prompts page: a sky of coloured points shows every saved prompt by date and time, with totals above it. Below are the list of prompts and the selected one in full, with buttons to copy it, reopen its session, open the folder log, or show the folder in Finder.">
</picture>
<br>
<sub>The page, running on made-up prompts. It follows your light or dark setting.</sub>
<br><br>
<img src="assets/marker.svg" width="200" alt="">
</div>

## Why you will like it

<table>
<tr>
<td width="33%" valign="top">
<h3>Claude never waits</h3>
The logger is a background hook. Claude Code starts answering while the prompt is being saved, so you feel nothing.
</td>
<td width="33%" valign="top">
<h3>Readable by a person</h3>
Each project folder gets a <code>user_prompt.md</code>: date, session and the full prompt, in plain Markdown you can open anywhere.
</td>
<td width="33%" valign="top">
<h3>One search for everything</h3>
Every folder feeds one log. Search all of it, one folder, or a folder with everything inside it.
</td>
</tr>
<tr>
<td width="33%" valign="top">
<h3>Click, do not type</h3>
A page with a search box, dropdowns and buttons. No commands to remember. The terminal finder is there if you want it.
</td>
<td width="33%" valign="top">
<h3>Back into the session</h3>
One button reopens the Claude Code session a prompt came from, in the right folder, for as long as Claude Code still has it.
</td>
<td width="33%" valign="top">
<h3>Yours alone</h3>
No cloud, no account, no database. Keys and passwords are masked before anything is written. Nothing leaves your Mac.
</td>
</tr>
</table>

## Install

You need a Mac with [Claude Code](https://claude.com/claude-code), `jq` 1.7 or newer, and Apple's
command line tools (they provide `/usr/bin/python3`). The terminal finder also needs `fzf`.

```bash
git clone https://github.com/rajeshkanaka/claude-prompt-history.git
cd claude-prompt-history
./install.sh
```

The page opens by itself. Start a new Claude Code session, send a prompt, and it shows up on the
page within a minute.

<details>
<summary><b>What the installer changes on your Mac</b></summary>
<br>

| Where | What |
|---|---|
| `~/.claude/settings.json` | One `UserPromptSubmit` hook entry is added. A backup is saved next to it first. |
| `~/.claude/hooks/` | `log-prompt.sh` and `log-prompt.jq`, the logger. |
| `~/.claude/prompts/` | The shared log. Made private to your account. |
| `~/.claude/prompts-page/` | The page and its small local helper. |
| `~/.claude/skills/prompt-search/` | A skill, so Claude can search the log when you ask. |
| `~/bin/ccp` | The terminal finder. |
| `~/Library/LaunchAgents/` | One launch agent that starts the page's helper when you log in. |
| `~/Desktop/My Prompts.webloc` | The shortcut that opens the page. |

Running `./install.sh` again updates the program files and never touches your logs.
If port 47800 is taken, choose another: `PROMPTS_PAGE_PORT=47900 ./install.sh`.

</details>

One tip. The per-folder log is called `user_prompt.md`. Keep it out of your commits:

```bash
f=$(git config --global --path core.excludesfile || echo ~/.config/git/ignore)
mkdir -p "$(dirname "$f")" && echo user_prompt.md >> "$f"
```

The logger already refuses to write to a `user_prompt.md` that git tracks.

## The page

Open **My Prompts** from your Desktop. Everything is one click.

At the top is your **prompt sky**: every prompt is a point of light, placed by date (left to right)
and time of day (top to bottom), in the colour of its folder. Lines join the prompts of one session.
Point at a light to preview it, click it to read it. Your search and filters light up the matches.

| You want to | Do this |
|---|---|
| Find a prompt by its words | Type them in **Search**. Every word must appear, in any order. Put a phrase in `"quotes"` to match it exactly. |
| Look in one project | Pick it in **Folder**, or click its coloured name above the sky. Untick **Include folders inside it** to see only that exact folder. |
| Look at a period | Pick **Today**, **Yesterday**, the last 7, 30, 45 days, 3 months or 12 months in **When**. |
| See only slash commands, or only prompts | Use **Show**. |
| Use a prompt again | **Copy prompt** puts the full text on your clipboard. |
| Continue that conversation | **Reopen this session** opens Claude Code on that session, in its folder, in a new terminal window. |
| Read the folder's whole history | **Open folder log** opens its `user_prompt.md`. |
| See everything from one sitting | **Only this session** lists the prompts of that session. |

<kbd>/</kbd> jumps to the search box. <kbd>↑</kbd> and <kbd>↓</kbd> move through the list.
New prompts appear by themselves, without disturbing the prompt you are reading.

## The terminal

The same search, for people who live in a terminal.

```text
ccp                    prompts from this folder and every folder under it
ccp notes unit 3       ...containing all these words, in any order
ccp "unit 3 notes"     ...containing this exact phrase
ccp -d ~/some/folder   start from another folder
ccp -a                 all folders
ccp -s 45d             only the last 45 days   (also: -s 2026-11-01, -u <date>)
ccp -l                 plain list, no picker   (automatic when piped)
```

In the picker, <kbd>Enter</kbd> copies the prompt, <kbd>Ctrl</kbd>+<kbd>R</kbd> reopens its session
and <kbd>Ctrl</kbd>+<kbd>O</kbd> opens that folder's log. If `ccp` is not found, add `~/bin` to your `PATH`.

Or just ask Claude: *"find my prompt about the login rate limit"*. The installed skill searches the log for you.

## How it works

<div align="center">
<img src="assets/flow.svg" width="100%" alt="You send a prompt in Claude Code. A background hook masks secrets and saves the prompt twice: in user_prompt.md inside that project folder, and in one shared log under ~/.claude/prompts. The shared log is read by the page, by the ccp terminal finder, and by Claude itself.">
</div>

It is small on purpose: one shell script, one `jq` filter, one Python file that uses only the
standard library, and a page written in plain HTML, CSS and JavaScript. There is nothing to build
and no package to install. The log is plain text, one prompt per line, so it will outlive this tool.

## Privacy

Your prompts are among the most private things on your computer. The tool treats them that way.

- **Nothing is sent anywhere.** There is no server but the one on your own Mac, at `127.0.0.1`.
  The page is not allowed to load anything from the internet.
- **The page needs a key.** Any program on a Mac can reach a local port, so the helper answers
  only to a secret key. Your Desktop shortcut carries it, and only your account can read it.
  If your Desktop syncs to iCloud, the shortcut syncs too; it holds the key, never a prompt, and the
  key opens nothing outside your Mac.
- **Secrets are masked before writing.** API keys, tokens, private keys, passwords in URLs and
  in `password=` style text are replaced with `[REDACTED]`. This is pattern matching, so treat it
  as a safety net and not a guarantee.
- **The logs are private to your account.** Other accounts on the same Mac cannot read the shared
  log, or any `user_prompt.md` the tool creates.
- **Buttons cannot be tricked.** They accept only the id of a prompt already in your log, never a
  path or a command.
- **What you type in the search box is not kept** in the address bar or the browser history.

## Good to know

- **macOS only** for now. The page's helper, the Finder button and the Reopen button use Mac parts.
- **Reopen works for about 30 days.** Claude Code deletes old sessions after that. The prompt
  itself stays in your log for good; only the button turns off.
- **History starts at install.** Prompts you sent before installing are not in the log.
- **Very long prompts are cut at 50,000 characters**, and the entry says so.
- **Sessions started in a temp folder are skipped**, so throwaway work does not fill the log.

## Questions

<details>
<summary><b>Does it slow Claude Code down?</b></summary>
<br>
No. The hook is registered as a background hook, so Claude Code does not wait for it. The page's
helper sits idle until you open the page.
</details>

<details>
<summary><b>A new browser says it does not hold the key. What now?</b></summary>
<br>
Open <b>My Prompts</b> from your Desktop once in that browser. The shortcut hands over the key and
the browser remembers it for that page.
</details>

<details>
<summary><b>How do I know it is still saving?</b></summary>
<br>
The top right corner of the page says <b>Saving is on</b> with the time of your latest prompt. If
the logger ever fails, the page shows the error in red.
</details>

<details>
<summary><b>How do I remove it?</b></summary>
<br>

```bash
./uninstall.sh
```

The program files are moved to your Trash and the hook entry is removed. Your logs are kept.
</details>

<details>
<summary><b>How do I check that it works after changing the code?</b></summary>
<br>

```bash
node page/logic.test.js            # search and folder rules
/usr/bin/python3 page/server.test.py   # the page's helper: key, buttons, bad input
./test-install.sh                  # install, log, find and uninstall in an empty test home
```

</details>

## Help and contributing

Found a bug or have an idea? [Open an issue](https://github.com/rajeshkanaka/claude-prompt-history/issues).
Pull requests are welcome; please run the three checks above first. A Linux version of the page's
helper would be the most useful addition.

Made and maintained by [Rajesh Pandhare](https://github.com/rajeshkanaka)
(<a href="mailto:pandharerajesh@gmail.com">pandharerajesh@gmail.com</a>).
Released under the [MIT license](LICENSE).

<div align="center">
<br>
<img src="assets/marker.svg" width="200" alt="">
<br>
<sub>Never lose a good prompt again.</sub>
</div>
