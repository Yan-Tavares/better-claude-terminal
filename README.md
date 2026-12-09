<div align="center">

# better-claude-terminal

**The same Claude terminal, but cleaner and more capable**

Reduces the tool call/output verbose. Improves padding. Improves contrast between messages and tools. Highlights skill calls. Highlights agent call. Adds usage tracker. Adds context tracker. Adds interactive agent tree. Adds Windows notifications. Adds cache keep-alive

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Claude Code plugin - 2.1.333](https://img.shields.io/badge/Claude%20Code-plugin-d97757)
![For Windows](https://img.shields.io/badge/tested%20on-Windows-0078d4)

[Overview](#overview) · [Compatibility](#compatibility--requirements) · [Install](#install) · [Features](#features) · [Update](#update) · [Remove](#remove) · [Development](#development)

<img src="docs/screens/overview.png" alt="The same Claude Code session twice: on the left as Claude Code ships, on the right with better-claude-terminal" width="100%">

<sub>One scripted session, run twice. Left: Claude Code in its normal view. Right: Claude Code with the mod, in the fullscreen view, with a session colour picked with <code>/color</code>.</sub>

</div>

I have always been using VS Code extension for Claude Code despite knowing that Claude Terminal outperforms the extension when looking into overall capabilities of the tool. The reason was that with or without `/focus` mode, Claude Terminal used to give me a headache and made me lose track of the work I am doing due to the high amount of verbose and lack of emphasis on what actually matters for me.

However Claude launched their **Experimental Code Mode** and it was said that it would drastically improve usage. As a matter of fact, it did; with the mode turned on in every session I started to save 25-35% of my total weekly usage. It was then time to make Claude Terminal a better place. 

## Overview

| In the plain terminal | Better-Claude-Terminal |
| --- | --- |
| Your messages, Claude's replies and the tool work look alike. | [Message frame](#message-frame): a frame around your messages, and a bar in the session colour beside Claude's replies. |
| Tool output fills the screen, but you rarely read it. | [Compact results](#compact-results): each tool call shows its command, and a click opens the output (fullscreen view). |
| Focus view hides which skills Claude loads and which agents it starts. | [Message frame](#message-frame): skill and agent pills, and your answers to Claude's questions, under the tool line, also in focus view. |
| The composer has no space between it and the conversation. | [Model status](#model-status): the band above the composer, with an empty row above it. |
| You cannot see the model and effort without running a command. | [Model status](#model-status): the model and effort on a row under the composer. |
| Agents pile up at the bottom, and you cannot see which agent started which. | [Model status](#model-status): a tree of the working agents under the model row, at most 10 rows high, with page buttons. |
| You have no feel for how long your plan limits last. | [Model status](#model-status): limit meters with a forecast, an outlook line, a context meter and the time the prompt cache stays warm. |
| The prompt cache goes cold while you read or think, and the next message writes it again, which costs more than a read. | [Model status](#model-status): an Auto-rewarm switch that sends Claude a short prompt before the cache goes cold (fullscreen view). |
| Claude Code's own notifications do nothing in the Windows or VS Code terminal. | [Windows notifications](#windows-notifications): a Windows notification when Claude finishes or needs you. |
| The composer lacks the usual keys. | [Composer keys](#composer-keys): select all, and cut the message or the part you selected. When Ctrl+V cannot paste a picture, a toast points to Alt+V (Windows only). |

## Compatibility & Requirements

**Windows terminals** (PowerShell and CMD) with Claude Terminal installed, callable via `claude`. Windows terminals within VS Code also have full compatibility. Features are fully disabled at Claude VS Code extension, desktop app and SDK by filtering via `CLAUDE_CODE_ENTRYPOINT`. 

**The fullscreen view is recommended** (`/tui fullscreen`) for complete functionality of the parts you click: compact results, agent rows, the Auto-rewarm switch, the notification bell, and Ctrl+X on a part of the message you selected. Clicks and mouse selections reach the mod only in that view. 

**Hardware acceleration is also recommended** for better reading of the usage bars. However, all features will still function without it.

## Install

### Steps

1. Add the repository as a marketplace and install the mod:

   ```
   claude plugin marketplace add Yan-Tavares/better-claude-terminal
   claude plugin install better-claude-terminal@better-claude-terminal
   ```

2. For Ctrl+X, run `/bct-setup-keys` in Claude Code. It adds the mod's key settings to `~/.claude/keybindings.json`, turns Ctrl+V back on where that file switches it off, keeps your other settings, and saves the old file as `keybindings.json.bak`. Until you run it, each session start shows a short reminder.

3. Restart Claude Code. It reads `keybindings.json` only when it starts.

## Features

### Message frame

Your message, the skills and agents Claude calls, your answers to its questions, and its reply:

```
╭───────────────────────────────────────────────╮
│ ❯ Review the plan, then fix the failing test. │
╰───────────────────────────────────────────────╯

● Searched for 1 pattern, called 2 tools
  ⎿  Skills
     ╭─────────────╮
     │ code-review │
     ╰─────────────╯
  ⎿  Agents
     ╭───────────────────────────╮
     │ Explore · Survey the code │
     ╰───────────────────────────╯

● Answered Claude's questions
  ⎿  Fix the test before the plan review?
     → Yes
  ⎿  ▸ show result
  
● Running 1 command · 14s…
  ⎿  $ npm test (12s)

✻ Orbiting… (1m 28s · ↓ 1.7k tokens)
```

- The frame and the reply bar take the session colour you pick with `/color`, or grey without one.
- Skill pills are orange and agent pills are blue. Focus view keeps the pills, and your answers when they show under a tool line.

#### Limits

- Claude Code draws two rows with code a mod cannot change, so they keep their normal look: the line that repeats a command you ran (`❯ /reload-plugins`), and the copy of your message pinned at the top in fullscreen view.
- Claude's replies lose the `●` dot at their start and the faint "summary" mark.
- When Claude starts several agents in one reply, Claude Code draws them as one row ("2 background agents launched") that a mod cannot add pills to. That row names each agent itself.

### Compact results

Fullscreen view only (`/tui fullscreen`). Each tool call shows its command and one dim line, such as `⎿ ▸ 21 lines`, in place of its result. Click the line to open the full command and result. Click again to close them.

In the fullscreen view, Claude Code itself folds each shell command, file read and search into one summary line, such as `Ran 1 shell command`. The mod's line shows on the rows that Claude Code keeps: edits, agent and skill calls, and the commands inside a REPL script.

- A failed call keeps its error on screen.
- Ctrl+O and `--verbose` show every result in full.

#### Limits

- Calls that Claude Code folds into one count line ("Read 3 files") keep that line.
- A plugin reload closes every opened result.

### Model status

<img src="docs/screens/working.png" alt="While two agents and their four subagents work: Claude Code's own agent list on the left; on the right the agent tree under the model row, and the limits band above the composer" width="100%">

The row under the composer shows the model, the effort level and the prompt cache. While agents work, a tree under it shows each agent:

```
Opus 5.5 · high · Cache 54m left · Auto-rewarm OFF                    🕭 ON
├─ Survey the code · Haiku 5.5 · xhigh · 39.0k tokens
│  └─ Nested search · Haiku 5.5 · 12.4k tokens
└─ Review the plan · Sonnet 5.5 · high · waiting · 850 tokens
```

- **Agents:** click an agent to see its transcript in the main view. Click the model row to go back. The tree replaces Claude Code's own agent list, and "↓ to manage" still opens that list.
- **Long trees:** the tree takes at most 10 rows. A longer tree shows 9 agents, with "▲ n more" and "▼ n more" under them. Click those to move a page up or down. The mouse wheel does not scroll the tree: Claude Code sends the wheel to a mod only in a side pane or the band above the composer.
- **Cache:** the time before the prompt cache goes cold, counted from the main conversation's last request. "COLD" means the next message writes the cache again, which costs more than a read. A compaction also makes the cache cold.
- **Auto-rewarm:** a click moves it to the next mode: OFF, ONCE, ON. While it is ONCE or ON and no turn runs, the mod sends Claude a short prompt before the cache goes cold: 5 minutes before for a 1-hour cache, 1 minute before for a 5-minute cache. ONCE sends one prompt, then turns OFF. Each prompt costs a cache read and a one-word reply, and stays in the conversation. A cache that is already cold gets no prompt. Each new session starts with OFF.
- **Bell:** see [Windows notifications](#windows-notifications).

The band above the composer shows your plan limits and the context:

```
On track with 5H and W limits.
5H ██░░▓░░░ 21% SA 21:20      W ██░░▓░░░ 21% TH 18:00      Context 1M ██░░░░░░ 25%
```

- **Outlook line:** when a limit runs out before its reset at the current pace, it tells when, for example "At this pace 5H runs out at 20:05, resets at 21:20". When a limit is used up, it tells when usage resumes.
- **5H and W:** the use of the 5-hour and weekly limits, and the day and time each one resets. Amber from 75%, red from 90%.
- **Forecast marker** (`▓` here, a coloured block in the terminal): where the use will be at the reset, at the current pace. Amber when the forecast is 100% to 130%, red above 130%.
- **Context:** amber from 60%, red from 80%.

#### Limits

- A mod cannot ask Claude Code for the effort level. A level you type, such as `/effort high`, shows at once. A change with Shift+Up, Shift+Down or the `/effort` picker shows with the next request. In a new session, the effort shows after your first message.

### Composer keys

| Key | What it does |
| --- | --- |
| Ctrl+A | Selects the whole message, without copying |
| Backspace or Delete, right after Ctrl+A | Deletes the whole message |
| Ctrl+U | Cuts the whole message |
| Ctrl+X | Cuts the part of the message you selected with the mouse (fullscreen view), or else the whole message (needs `/bct-setup-keys`) |
| Ctrl+V with only a picture on the clipboard (Windows only) | The terminal pastes nothing. The mod shows a toast that says to press Alt+V, Claude Code's own picture paste. |

In an empty composer, Ctrl+A and Ctrl+U keep their normal action.

The mod learns the selected text, but not where it lies. So a selected text that is in the message more than once is not cut, and a toast asks for a longer part. Part of a run such as `aaaaaa` is still cut, because a cut at any place there leaves the same message. A selection made before your last key in the composer is old, and Ctrl+X cuts the whole message. If you select the same text again after you type, that selection also counts as old.

#### Ctrl+X

The composer never passes Ctrl+X to a mod. So `/bct-setup-keys` gives Ctrl+X to a hidden button of the mod, and switches off Claude Code's own shortcuts that start with Ctrl+X. These keep another key:

| Action | Other key |
| --- | --- |
| Open the message in an editor | Ctrl+G |
| Send now | Ctrl+Enter |
| Raise or lower the effort | Shift+Up / Shift+Down |
| Move a running task to the background | Ctrl+B |

These have no key any more: stop all agents, queue a message, show, hide or focus the band above the prompt, switch the diff base, and grow, shrink or close a side pane. In the diff panel, Ctrl+X switches the diff base.

### Windows notifications

**Windows only.** A notification shows when Claude finishes a turn, with the start of its reply, and when Claude Code needs you, with its own message. The title names the chat and the project folder, for example "Main - my-project". The bell on the model row turns the notifications of this session off and on. A new session starts with your last choice.

#### Limits

- A notification shows at the end of every turn, also while you look at the terminal.
- Windows hides notifications while Focus or Do Not Disturb is on.

### When a part fails

Claude Code skips a hook that fails and goes on without it. The mod then shows one toast per part, with the reason, for example `better-claude-terminal: the model row failed (...). Claude Code went on without it.`

## Update

```
claude plugin marketplace update better-claude-terminal
claude plugin update better-claude-terminal@better-claude-terminal
```

Then run `/reload-plugins` in Claude Code, or restart it. When a session start reminds you to run `/bct-setup-keys`, run it and restart Claude Code.

## Remove

```
claude plugin uninstall better-claude-terminal@better-claude-terminal
claude plugin marketplace remove better-claude-terminal
```

Then remove the mod's entries (those in its `keybindings.json`) from `~/.claude/keybindings.json`, or put back `keybindings.json.bak`, and restart Claude Code.

## Development

To change the mod, install it from a local clone instead of from GitHub:

```
git clone https://github.com/Yan-Tavares/better-claude-terminal.git
claude plugin marketplace add ./better-claude-terminal
claude plugin install better-claude-terminal@better-claude-terminal
```

If you installed the mod from GitHub first, run `claude plugin marketplace remove better-claude-terminal` before the second command.

Claude Code reads a marketplace that is a local folder from that folder itself. So after a change, run `/reload-plugins` in Claude Code: no new version and no reinstall are needed. A change to `keybindings.json` also needs `/bct-setup-keys` and a restart.

### Test

Run the tests from the clone's folder:

```
claude plugin test .
```

### Files

| File | What it holds |
| --- | --- |
| `hooks/register.tsx` | Joins the parts into one plugin, and runs their work at the session start and the end of each turn |
| `hooks/message-frame.tsx` | Message frame |
| `hooks/model-status.tsx` | Model status |
| `hooks/composer-keys.tsx` | Composer keys |
| `hooks/compact-results.tsx` | Compact tool results |
| `hooks/setup-keys.ts` | `/bct-setup-keys`, which adds the key settings to `~/.claude/keybindings.json` |
| `hooks/windows-notify.ts` | Windows notifications: runs `hooks/windows-notify.ps1` when Claude finishes or needs you, and holds the bell that turns them off for a session |
| `hooks/windows-notify.ps1` | Shows one Windows notification, with the chat's name, the project folder and the start of the message |
| `hooks/windows.ts` | The check that keeps the notifications and the Alt+V toast to Windows |
| `hooks/report-failure.ts` | The toast that names a part of the mod that failed |
| `hooks/cli-only.ts` | The check at the start of every hook that keeps the mod to the `claude` command |
| `hooks/*.test.tsx`, `hooks/*.test.ts` | The tests of the file with the same name; `hooks/testing.ts` runs them as a `claude` command session |
| `types/index.d.ts` | The values the mod keeps in `$.state` |
| `keybindings.json` | The key settings for Ctrl+X, which `/bct-setup-keys` adds |

## License

[MIT](LICENSE)
