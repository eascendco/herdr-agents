# eascend Agents for Herdr

An agent cockpit for [Herdr](https://herdr.dev). It runs many Claude Code agents at once and shows you what each one is doing. A planner agent breaks the work down and hands each piece to a role agent (web, marketing, research and so on). The role agents do the work and report back. You watch it all from one window and answer their questions without switching tabs.

It has two parts:

- **Role templates** (`templates/`): one file per agent role. Each says how to start the agent and what it may and may not do.
- **Mods and a layout** (`mods/`, `layouts/`): the Herdr window itself. Spaces and agents grouped by status, a card per tab with its task and live action, an Inbox for agent questions, a Tasks panel, a Flight deck of context and token use, and a Cmd+K jump palette.

## Screenshot

_Screenshot coming. It will show the sidebar, the tab cards, a working agent and an Inbox question._

## Requirements

- macOS. The health and usage scripts use `top`, `vm_stat`, `df` and the Keychain.
- [Herdr](https://herdr.dev), with `herdr-app` (mods and layouts) and `hc` from herdr-core (templates, `hc run`, `hc send`).
- [Claude Code](https://claude.com/claude-code) (`claude` on your PATH). Task, live action and touched files come from its session files under `~/.claude`.
- Python 3 for the Flight deck, Node 18 or later to run the tests.
- Optional: an OpenRouter key (Keychain service `openrouter`, or `~/.config/openrouter/key`) for the usage bar, and `roundup-files` from [carstenlucke/herdr-roundup](https://github.com/carstenlucke/herdr-roundup) for the Files tree.

OpenCode and Codex agents show their status, but not task details.

## Install

1. Copy `layouts/eascend-agents.json` into `~/.config/herdr-app/layouts/`.
2. Copy each `mods/ea-*` folder into `~/.config/herdr-app/mods/`.
3. Install `roundup-files`, or point the `files-tree` block in the layout at Herdr's shipped `files` mod.
4. Merge `keys.json` into your Herdr keys (Cmd+K jump, Cmd+Shift+T fold the tab bar).
5. Run `herdr-app check` on each mod, then switch layouts with Ctrl+Shift+L.
6. Copy the files in `templates/` into `~/.config/herdr-core/templates/` and edit them for your own projects.

## How the role templates work

Each template is a Markdown file with front matter (`name`, `description`, `command`) and a short body of rules. The command is `claude --agent <name>`, so each role also needs a matching Claude Code agent file in your project's `.claude/agents/`. Those agent files are yours to write. They hold the role's model, tools and full instructions.

The flow:

- You start the planner in a project folder: `claude --agent planner`. It plans and delegates. It never edits files, runs builds or commits.
- The planner, or a master session, starts a role agent for one job: `hc run --bg --name <name> --cwd <folder> <role> "<task>"`.
- The role agent works inside its limits (for example, write files only, or commit only when its task says so and never push) and reports with `hc send <address> "<summary>"`.
- Pushing, deploying and publishing stay with you. Every template says so.

The templates here are the ones this setup uses: `planner`, plus `eascend-marketing`, `eascend-notion`, `eascend-researcher`, `eascend-secondshift`, `eascend-vizamp` and `eascend-web`. Rename the roles and folders to fit your work.

## How the mods work

Each mod is a folder with a `mod.json` (title and placement) and a `main.js` that Herdr runs. The layout places them: the sidebar on the left, tab cards on top, the active tab in the middle, a side panel on the right and a status bar at the bottom. The mods share state through Herdr's `shared()` store, so one mod reads Claude's session files and the others reuse what it found.

- `ea-sidebar`: spaces as cards with their agents grouped by status (Needs you, Done, Working, Idle), sub-agents, machines with CPU, memory and disk, Claude and OpenRouter usage, and a one-click relaunch for agents that came back as a plain shell.
- `ea-tabs`: the tab bar, one card per tab with the agent's task, what it's doing now, its last reply, model and context size.
- `ea-inbox`: agents that need you or just finished. Answer a choice question from the panel; it re-reads the screen before sending keys.
- `ea-activity`: what the focused agent is doing right now and the last files it read or edited.
- `ea-tasks`: the focused agent's task from a `plans/*.md` file, with work items you can move along and an add box.
- `ea-flightdeck`: every local Claude agent's context fill, tokens in and out, tool calls and run time.
- `ea-jump`: the Cmd+K palette to jump to any agent, space or action.
- `ea-status`: the status bar with usage, Herdr's CPU and memory, working agent count and the machine.

Each space starts with a bot avatar. A space whose name contains "eascend" or "lab" gets its own bot from `mods/ea-sidebar/bots/`; others get one in the space's color. Option-click an avatar to cycle through the pixel sprites.

## Tests

```sh
node --test mods/ea-tasks/plans.test.mjs
```

## More

`RECIPE.md` describes the whole build, sizes, colors and behavior. The eascend logo in `mods/ea-sidebar/logo.svg` is eascend's mark; swap it for your own.

Apache-2.0. Credits for adapted code and art are in `THIRD_PARTY_NOTICES.md`.
