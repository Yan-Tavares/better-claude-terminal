<div align="center">

# better-claude-terminal

**A Claude Code mod that makes the terminal cleaner and shows more of what Claude does.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)
![Tested on Windows](https://img.shields.io/badge/tested%20on-Windows-0078d4)

[Why](#why) · [Install](#install) · [Features](#features) · [Update](#update) · [Remove](#remove) · [Development](#development)

</div>

## Why

I prefer the interface of Claude Code's VS Code extension. But I wanted the experimental code mode, to save usage, and it did not work in the extension. So I moved to the terminal. There, about 80% of the screen was output I did not need, and long sessions gave me headaches and tired eyes. This mod keeps on screen what tells you what Claude is doing, and moves the rest out of the way.

| In the plain terminal | What the mod does |
| --- | --- |
| Your messages, Claude's replies and the tool work look alike. | [Message frame](#message-frame): a frame around your messages, and a bar in the session colour beside Claude's replies. |
| Tool output fills the screen, but you rarely read it. | [Compact results](#compact-results): each tool call shows its command, and a click opens the output (fullscreen view). |
| Focus view hides which skills Claude loads and which agents it starts. | [Message frame](#message-frame): skill and agent pills, and your answers to Claude's questions, under the tool line, also in focus view. |
| You cannot see the model and effort without running a command. | [Model status](#model-status): the model and effort on a row under the composer. |
| Agents pile up at the bottom, and you cannot see which agent started which. | [Model status](#model-status): a tree of the working agents under the model row. |
| You have no feel for how long your plan limits last. | [Model status](#model-status): limit meters with a forecast, an outlook line, a context meter and the time the prompt cache stays warm. |
| The composer has no space between it and the conversation. | [Model status](#model-status): the band above the composer, with an empty row above it. |
| The composer lacks the usual keys. | [Composer keys](#composer-keys): select all, cut the message, and paste a picture (Windows only). |
| Claude Code's own notifications do nothing in the Windows or VS Code terminal. | [Windows notifications](#windows-notifications): a Windows notification when Claude finishes or needs you (Windows only). |

## Install

### Requirements

- The `claude` command in a terminal, the VS Code terminal included. In the VS Code extension's panel, the desktop app or the SDK the mod does nothing at all, notifications included: Claude Code starts those with another `CLAUDE_CODE_ENTRYPOINT`, and every part of the mod checks it first.
- **Windows only:** the notifications, with their bell, and the picture paste. On macOS and Linux the mod leaves them out. The other parts hold no Windows code, but they are tested on Windows 11 alone, with Claude Code 2.1.333.
- The fullscreen view (`/tui fullscreen`) for the parts you click: compact results, agent rows, the Auto-rewarm switch and the notification bell. Clicks reach the mod only in that view.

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

This part changes how the conversation looks.

- Each message you type is drawn in a rounded frame, with an empty row above and below it, so your messages stand apart from Claude's replies.
- The session colour you pick with `/color` colours the frame and a thin bar that runs left of each of Claude's replies. With no colour picked, or after `/color default`, the frame and the bar are grey.
- The skills Claude loads and the agents it starts show as rounded outlined pills under the dim line that counts the tools it called ("Searched for 2 patterns, calling 1 tool"), as a small tree: a "Skills" branch with the skills in orange, and an "Agents" branch with the agents in blue, so you can see what a "calling 1 tool" was. An agent's pill names its type and description ("Explore · Survey the code"). The pills show on the live tool line as soon as each call starts, and leave it when a tool line shows the call. A Skill or Agent call that gets a row of its own, such as `Skill(code-review)`, shows its pill under that row. A call made from inside a script reaches a tool line only when the script ends. Focus view keeps that line.
- After you answer one of Claude's multiple choice questions, your answers show as a short list: each question dim, with your answer under it in the session colour. The list stands under the dim line that counts the tools Claude called ("Searched for 1 pattern, called 1 tool"), or in the question's own row when it has one. Focus view keeps that line, so your answers stay on screen there too.

Notifications and messages from other sessions or agents keep their normal look.

#### Limits

- The line where Claude Code repeats a command you ran (`❯ /reload-plugins`) keeps its normal look. Claude Code draws it with code a mod cannot change.
- The copy of your message pinned at the top of the screen in fullscreen view keeps its normal look, for the same reason.
- Claude's replies lose the `●` dot at their start and the faint "summary" mark on summarized replies: the mod draws the reply text itself, so the bar fits the text exactly.

### Compact results

This part works in the fullscreen view only (`/tui fullscreen`).

- Each tool call shows its command row and one dim line under it, for example `⎿ ▸ 21 lines`, in place of its result.
- A click on that line opens the full command and the full result under the command row. A second click closes them. The full command is shown for tools that run one (Bash, PowerShell, REPL scripts), because the row cuts a long command.
- A shell command or an MCP tool opens to its full text. Other tools, such as an edit's diff, open to Claude Code's own drawing of the result.
- A call that failed keeps its error on screen.
- Ctrl+O and `--verbose` show every result in full, as without the mod.

#### Limits

- The normal view keeps Claude Code's own results. It prints old rows into the terminal scrollback, where a click cannot open or close them.
- Tool calls that Claude Code folds into one count line ("Read 3 files") keep that line. They have no result row to hide.
- After a plugin reload, every opened result is closed again.

### Model status

This part shows the model and effort level the session uses, for example "Opus 5.5 · high", on a second row under the dim hint line below the composer. Claude Code has no setting that keeps either on screen.

While agents work, they hang under the model row as a tree, one line per agent, with its model, effort and the tokens in its context, redrawn every 2 seconds. A status shows only when the agent is not running: "pending" or "waiting".

```
Opus 5.5 · high
├─ Survey the code · Haiku 5.5 · xhigh · 39.0k tokens
│  └─ Nested search · Haiku 5.5 · 12.4k tokens
└─ Review the plan · Sonnet 5.5 · high · waiting · 850 tokens
```

The band above the composer shows whether your plan's limits last until they reset, then the 5-hour and weekly limits and the context meter on one row, with an empty row above:

```
On track with 5H and W limits.
5H ██░░▓░░░ 21% SA 21:20      W ██░░▓░░░ 21% TH 18:00      Context 1M ██░░░░░░ 25%
```

Here `▓` stands for the forecast marker. In the terminal it is a full block in the marker's colour.

- **The outlook line:** "Limit reached. Usage resumes at 20:40." when a limit is used up; "At this pace 5H runs out at 20:05, resets at 21:20." when the pace runs a limit out before it resets; "At this pace 5H runs out at 20:05 (resets at 21:20) and W on Thursday 15:00 (resets on Saturday 21:20)." when both do; otherwise "On track with 5H and W limits." The pace blends the window's own use with a usual use of half a limit per window, so a few early messages do not swing it.
- **5H and W:** the part of each limit used and, after it, when it resets, as the weekday's first two letters and the clock time ("SA 21:20"), as Claude Code's last response reported them. The bar is amber from 75% used, red from 90%.
- **The forecast marker:** one cell in the 5H and W bars, where the use is forecast to reach by the reset. Each of the 8 cells covers 12.5%, and a forecast of 87.5% or more sits in the last cell. There, only the marker's colour tells how far the forecast goes:

  | Forecast at reset | Marker |
  | --- | --- |
  | under 87.5% | grey, in the cell it reaches |
  | 87.5% to 99.9% | grey, in the last cell: you reach the reset with almost nothing left |
  | 100% to 130% | amber, in the last cell: you run out before the reset |
  | above 130% | red, in the last cell: you run out well before the reset |

  When the forecast falls inside the filled part of the bar, the marker sits on the last filled cell: the use ends about where it is now.
- **Context:** the context window's size and the part used. Amber from 60%, red from 80%.

The model row under the composer also shows how long the prompt cache stays warm: `Opus 5.5 · high · Cache 54m left`. Claude Code keeps the prompt cache for five minutes or one hour, as each request's cache write says; every request that reads the cache starts that time again. The countdown starts at the main conversation's last request. "Cache COLD" means the next message writes the cache again, which costs more than a read. A compaction (`/compact` or the automatic one) also makes the cache COLD, because the next request sends a new conversation.

After the cache time, a switch reads "Auto-rewarm OFF". Each click turns it to the next mode: "ONCE", then "ON", then "OFF" again (fullscreen view only, where clicks reach the mod). "Auto-rewarm ONCE" sends one ping, then turns to "OFF". While it is ON or ONCE and no turn runs, the mod sends Claude a short prompt, "Cache keep-alive from better-claude-terminal. Reply with only: ok", 5 minutes before a 1-hour cache goes cold, or 1 minute before a 5-minute one. Reading the cache starts its time again, so with "ON" the cache stays warm with no limit on the number of pings. Each ping costs a cache read and a one-word reply, and stays in the conversation. A cache that is already cold, for example after the computer slept, the session was closed or the conversation was compacted, is not pinged. The switch is off in each new session.

The band and the model row redraw every 30 seconds.

The tree shows working agents (pending, running or waiting), and the agents above them, nested subagents included. It disappears when none work.

Click an agent's name to put its transcript in the main view; click the model row to go back to the main conversation. Claude Code's own agent list under the composer is hidden, since the tree shows the same agents; "↓ to manage" still opens the full list.

The mod reads the model when the session starts, right after each `/model`, and at the start of each turn. So a switch made another way shows by the next turn.

A mod cannot ask Claude Code for the effort level. The mod reads it from each request Claude sends to the model, and from the level you type with `/effort high`. A change with Shift+Up or Shift+Down, or through the `/effort` picker, shows with the next request. In a new session the effort appears after your first message.

### Composer keys

Windows-style keys for the composer of Claude Code in a terminal, which has no text selection of its own.

| Key | What it does |
| --- | --- |
| Ctrl+A | Selects the whole message: highlights it, without copying |
| Backspace or Delete, right after Ctrl+A | Deletes the whole message |
| Ctrl+U | Cuts the whole message: copies it, then empties the composer |
| Ctrl+X | Cuts the whole message, through a hidden button in the composer's footer |

Ctrl+V stays with Claude Code's own paste. When your `keybindings.json` switches Ctrl+V off, `/bct-setup-keys` turns it back on.

**Picture paste (Windows only).** With only a picture on the clipboard, a terminal that pastes by itself pastes nothing. The mod then saves the picture as a PNG file in `%TEMP%\claude-paste\` and pastes `[ @<path to the file> ]`. When you send the message, Claude Code reads that file and attaches the picture. The composer shows the path, not an "[Image #1]" mark: a mod cannot add a picture to the composer. The folder is not emptied by the mod; Windows Disk Cleanup or a manual delete clears it.

In an empty composer, Ctrl+A and Ctrl+U keep their normal Claude Code action.

#### How Ctrl+X works

The composer never passes Ctrl+X to a mod. So `/bct-setup-keys` links Ctrl+X to the engine action `app:cycleDiffBase`, and a hidden button of the mod takes that action's key. The button draws nothing and takes no room. For this, the file switches off every Claude Code shortcut that starts with Ctrl+X. These still have another key:

| Action | Other key |
| --- | --- |
| Open the message in an editor | Ctrl+G |
| Send now | Ctrl+Enter |
| Raise or lower the effort | Shift+Up / Shift+Down |
| Move a running task to the background | Ctrl+B |

These have no key any more: stop all agents, queue a message, show or hide the band above the prompt, move the focus to that band, switch the diff base, and grow, shrink or close a side pane.

Ctrl+X works only while the composer's footer is drawn. In the diff panel, Ctrl+X switches the diff base instead.

### Windows notifications

**Windows only.** On macOS and Linux the mod shows no notification and no bell.

This part shows Windows notifications:

- when Claude finishes a turn: the start of Claude's last reply;
- when Claude Code needs you, for a permission question or a wait for your input: Claude Code's own message.

The title names the chat and the project folder, for example "Main - my-project", so notifications from several sessions can be told apart. The chat's name is the one set with `/rename`, or else the title Claude Code gave the chat. The text is cut after 160 characters.

The bell at the right end of the model row under the composer ("🕭 ON" or a grey "🕭 OFF") turns the notifications of this session off and on again, in the fullscreen view, where clicks reach the mod. Each new session starts with your last choice; other open sessions keep their own.

Claude Code's own notification setting does nothing in the VS Code or Windows terminal: it only knows Apple Terminal, iTerm2, kitty and ghostty. This part shows them through Windows PowerShell instead.

#### Limits

- It shows a notification at the end of every turn, also while you are looking at the terminal.
- Windows hides notifications while Focus or Do Not Disturb is on.

### When a part fails

Claude Code skips a hook that fails and goes on without it. The mod then shows one toast that names the part and the reason, for example `better-claude-terminal: the model row failed (...). Claude Code went on without it.` Each part reports once per session. `claude --debug` writes every failure to the debug log.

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
| `hooks/windows.ts` | The check that keeps the notifications and the picture paste to Windows |
| `hooks/report-failure.ts` | The toast that names a part of the mod that failed |
| `hooks/cli-only.ts` | The check at the start of every hook that keeps the mod to the `claude` command |
| `hooks/*.test.tsx`, `hooks/*.test.ts` | The tests of the file with the same name; `hooks/testing.ts` runs them as a `claude` command session |
| `types/index.d.ts` | The values the mod keeps in `$.state` |
| `keybindings.json` | The key settings for Ctrl+X, which `/bct-setup-keys` adds |

## License

[MIT](LICENSE)
