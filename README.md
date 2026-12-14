# eascend Agents for Herdr

An agent cockpit for [Herdr](https://herdr.dev). It runs many Claude Code agents at once and shows you what each one is doing. A planner agent breaks the work down and hands each piece to a role agent (web, marketing, research and so on). The role agents do the work and report back. You watch it all from one window and answer their questions without switching tabs.

It has two parts:

- **Mods and a layout** (`mods/`, `layouts/`): the Herdr window itself. A usage card with Claude's week pace and your OpenRouter, fal and ElevenLabs balances, spaces with their agents grouped by status, tab pills with a side-panel tool switch, an Agents panel where you answer agent questions, a Tasks panel, a Flight deck of context and token use, a Timeline of each agent's conversation with buttons to answer it, a Git panel, an Agent Usage dialog and a Cmd+K jump palette.
- **Role templates** (`templates/`): one file per agent role. Each says how to start the agent and what it may and may not do.

![eascend Agents](preview.png)

## Close up

The Agent Usage dialog (click the usage card or the status bar): where Claude's week is heading, which project and agent used it, and what's left on OpenRouter, fal and ElevenLabs.

![Agent Usage dialog](screenshots/agent-usage.png)

<table>
<tr>
<td width="40%" valign="top"><img src="screenshots/sidebar.png" alt="Sidebar"></td>
<td width="60%" valign="top"><img src="screenshots/tasks.png" alt="Tasks panel"></td>
</tr>
<tr>
<td valign="top">The sidebar: week pace, spend chips, spaces, and agents by status with each one's latest ask.</td>
<td valign="top">The Tasks panel: the focused agent's plan from <code>plans/*.md</code>. Click an item to move it along in the file.</td>
</tr>
</table>

The Timeline panel: the api agent is waiting on a question, so its options show as buttons. Click one and Herdr answers in the agent's terminal.

<img src="screenshots/timeline.png" alt="Timeline panel" width="480">

Numbers in these shots are from a demo setup, not a real account.

## Requirements

- macOS. The health and usage scripts use `top`, `vm_stat`, `df` and the Keychain.
- [Herdr](https://herdr.dev), with `herdr-app` (mods and layouts) and `hc` from herdr-core (templates, `hc run`, `hc send`).
- [Claude Code](https://claude.com/claude-code) (`claude` on your PATH). Task, live action, usage and touched files come from its session files under `~/.claude`.
- Node 18 or later (the Agent Usage dialog's collectors and the tests), Python 3 for the Flight deck.
- `git-panel` and `git-diff` from [stefanoginella/herdr-powertools](https://github.com/stefanoginella/herdr-powertools) for the Git panel.
- `roundup-files` from [carstenlucke/herdr-roundup](https://github.com/carstenlucke/herdr-roundup) for the Files tree, or Herdr's shipped `files` mod.
- Optional: OpenRouter, fal and ElevenLabs keys to see their balances.

OpenCode and Codex agents show their status, but not task details.

## Install

Ask the Herdr agent to add this layout from `github.com/eascendco/herdr-agents`, or copy it yourself:

1. Copy `layouts/eascend-agents.json` (and `eascend-agents.svg`) into `~/.config/herdr-app/layouts/` and each `mods/ea-*` folder into `~/.config/herdr-app/mods/`.
2. Install `git-panel` and `git-diff` from Power Tools, and `roundup-files` (or point the `files-tree` block in the layout at Herdr's shipped `files` mod).
3. Merge `keys.json` into your Herdr keys for the Cmd+K jump.
4. Optional: put your OpenRouter, fal and ElevenLabs keys in the macOS Keychain (services `openrouter`, `fal`, `elevenlabs`) or in `~/.config/<service>/key`. The sidebar leaves out any service without a key. Clicking a service's card in the Agent Usage dialog opens its details (days, top models or voices, recent requests). These take their own read-only keys: an OpenRouter management key (service `openrouter-management`, needed for per-model activity; it can also create keys, and the mod only sends it to GET /api/v1/activity), a fal key that may read request history (`fal-history`), and an ElevenLabs key with usage and History read access.
5. Run `herdr-app check` on each mod, then switch layouts with Ctrl+Shift+L.
6. Copy the files in `templates/` into `~/.config/herdr-core/templates/` and edit them for your own projects.

What it runs and reads: `claude` (its own usage request), `node`, `curl` to openrouter.ai, api.fal.ai and api.elevenlabs.io with your keys (sent on stdin), `hc` (read, keys, send, get, machine), `git status`, `top`, `vm_stat`, `df`, `ps`, and Claude Code's session files under `~/.claude`.

## How the role templates work

Each template is a Markdown file with front matter (`name`, `description`, `command`) and a short body of rules. The command is `claude --agent <name>`, so each role also needs a matching Claude Code agent file in your project's `.claude/agents/`. Those agent files are yours to write. They hold the role's model, tools and full instructions.

The flow:

- You start the planner in a project folder: `claude --agent planner`. It plans and delegates. It never edits files, runs builds or commits.
- The planner, or a master session, starts a role agent for one job: `hc run --bg --name <name> --cwd <folder> <role> "<task>"`.
- The role agent works inside its limits (for example, write files only, or commit only when its task says so and never push) and reports with `hc send <address> "<summary>"`.
- Pushing, deploying and publishing stay with you. Every template says so.

The templates here are the ones this setup uses: `planner`, plus `eascend-marketing`, `eascend-notion`, `eascend-researcher`, `eascend-secondshift`, `eascend-vizamp` and `eascend-web`. Rename the roles and folders to fit your work.

## How the mods work

Each mod is a folder with a `mod.json` (title and placement) and a `main.js` that Herdr runs. The layout places them: the sidebar on the left, tab pills on top, the active tab in the middle, a side panel on the right and a status bar at the bottom. The mods share state through Herdr's `shared()` store, so one mod reads Claude's session files and the others reuse what it found.

- `ea-sidebar`: the usage card (5-hour and week bars, where the week is heading, spend chips), spaces with an agent count, agents grouped by status (Needs you, Working, Done, Idle) with each one's latest ask, sub-agents, machines with CPU, memory and disk, and a one-click relaunch for agents that came back as a plain shell.
- `ea-tabs`: tab pills with the model on the active tab, and the switch between the side panel's tools.
- `ea-agents`: the Agents panel. Who needs you, with question cards you answer from the panel (it re-reads the screen before sending keys), what just finished, what the planner delegated, and a Machines view.
- `ea-tasks`: the focused agent's task from a `plans/*.md` file, with work items you can move along and an add box.
- `ea-flightdeck`: every local Claude agent's context fill, tokens in and out, tool calls and run time.
- `ea-timeline`: one timeline per Claude agent in the space, so a question an agent asked you doesn't get buried under later reports. Each open question gets a red card until a later reply settles it: press an option to type "A: <option>" into that agent (only while it's idle), Yes or No for yes-or-no questions, or Dismiss. An agent sitting on a permission or question prompt gets that prompt's options as buttons, and one that has been working with nothing new in its log for 15 minutes gets a Stuck? card (Interrupt, Ask for status, It's fine). These cards show even when the agent is folded. Nothing is sent unless you press a button. Below are your messages, short summaries of each reply (full text on click), thumbnails of images and pages it opened or linked, idle gaps, and agent-to-agent messages folded into one row. Summaries come from Haiku through `claude -p` on your own Claude plan, once per reply and cached; set `"timeline": { "summaries": false }` in `data/ea-settings.json` to turn them off. Page thumbnails use headless Chrome if it's installed.
- `ea-activity`: what the focused agent is doing right now and the last files it read or edited, above the Files tree.
- `ea-usage`: the Agent Usage dialog, adapted from Power Tools' `agent-usage`: the week's forecast and chart, Burning now, usage by agent and project, models and spend.
- `ea-jump`: the Cmd+K palette to jump to any agent, space or action.
- `ea-status`: the status bar with the machine, branch, agent count, usage, CPU and memory.
- `ea-inbox`: the older Inbox panel. The Agents panel replaced it in this layout; it ships for anyone who wants it back.

Each space starts with a bot avatar. A space whose name contains "eascend" or "lab" gets its own bot from `mods/ea-sidebar/bots/`; others get one in the space's color. Option-click an avatar to cycle through the pixel sprites.

## Tests

```sh
node --test mods/ea-tasks/plans.test.mjs
```

## More

`RECIPE.md` describes the whole build, sizes, colors and behavior. The eascend logo in `mods/ea-sidebar/logo.svg` is eascend's mark; swap it for your own.

Apache-2.0. Credits for adapted code and art are in `THIRD_PARTY_NOTICES.md`.
