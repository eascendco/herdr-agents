# eascend Agents

A control room for running many coding agents at once. On the left, every space shows as a card with a pixel sprite and its agents grouped by status (Needs you, Done, Working, Idle), including sub-agents. Machines get a CPU, memory and disk line, and Claude and OpenRouter usage sit on top. Across the top, each tab is a card with the agent's task, what it's doing right now, its last reply and its plan progress. On the right, a side panel switches between Files (with what the agent just read or edited), an Inbox where you answer the agents' questions without leaving the panel, Tasks from the project's `plans/` folder, and a Flight deck with every Claude agent's context fill and token use. Cmd+K jumps to any agent.

## What you see

Colors are the live theme's tokens. The build was tuned on a dark theme: background `#21252b`, chrome `#16191d`, raised `#35393e`, border `#ffffff18`, foreground `#eeeeef`, muted `#9c9ea1`, dim `#6f7175`, accent `#61afef`, working `#e5c07b`, blocked `#e06c75`, done `#61afef`. Type is the UI font at 10.5 to 13.5px.

Left to right:

1. **Sidebar** (280px, chrome background, not resizable, folds to 44):
   - **Head** (50px, draggable window area): a 24px rounded tile tinted `#09afb920` holding the 16px logo, "eascend Agents" (13.5px semibold) over "Herdr" (10.5px dim), and a search button that opens the shipped `picker`. On macOS it leaves 80px on the left for the window buttons.
   - **Usage**: "Usage" with "Nm ago" on the right (click to refresh). A Claude row with two 4px bars, "5h N%" and "7d N%". An OpenRouter row with one bar, "$X left of $Y", and under it each machine's own key spend ("Mac $0.03 · Lab $0.03 · Other $30.17"). Bars turn working-yellow at 70% and blocked-red at 90%.
   - **Spaces** header with a + (new space), then one section per machine: a header line with a monitor or server icon, the machine name ("This computer" for here) and "CPU 40% · 37/48 GB · disk 69%" on the right, or "needs login" in red.
   - **Space cards** (10px radius, background at 50% alpha, accent border at 40% alpha when active): a 34px header with a fold chevron, the 8x8 pixel sprite in the space's color, the name, its git branch (`⑂ main`) and agent count. Folded, the count becomes colored dots per status. Inside: group labels in their status color, then agent rows (28px): program icon, tab name, the task in dim text, and a spinner (working) or a 7px dot (idle is a hollow ring). A working agent gets a second line with what it is doing now; a blocked one gets its question in red. Sub-agents hang under their parent as 23px rows drawn with `├─` and `└─` in JetBrains Mono, with a ◇ for Claude's own subagents and their run time.
   - **Cards above the spaces** when needed: "Herdr is logged out of `<machine>`" with a Log in button (purple), and "N agent tabs are a plain shell" with a Relaunch agents button (yellow).
   - **Foot** (64px): Settings and Add machine rows.
2. **Work column**:
   - **Tab bar** (128px, chrome, draggable): the shown space's tabs as 232x110 cards (9px radius). Each has the program icon, the tab name, the status with its time ("Working · 2m"), the task in semibold, a yellow `▸ now` line while working ("▸ Editing main.js"), the last reply in two dim lines, and a footer with either a progress bar plus "task-key 3/7" (when the agent has a plan) or the model chip, then a context chip ("146k ctx"). A working card has a 2px top border in working-yellow; the active card is raised with an accent border. On the right, in one row in both modes: "▭ Compact ⌘⇧T", +, and the panel switch "Files ±", "Inbox" (with a red count of agents that need you or finished), "Tasks" and "Flight deck". Compact mode shrinks the bar to 42px with 29px pills.
   - **Main pane** (8px padding and gap): the active tab, 10px radius, a 30px header from the shipped `pane` mod, 1px border that turns accent on focus.
   - **Side panel** (368px, 280 to 900) is a stack with three children:
     - **Files**: a 212px "Right now" box (the focused agent's current action with its age, yellow-tinted while working, "Waiting for you" or "Idle" otherwise), then "Claude touched": the last 5 files with a purple dot (read) or orange dot (edited), file name, folder relative to the agent's folder, and age. Below it, the `roundup-files` tree.
     - **Inbox**: header with All / Needs you filters, then groups. An agent waiting on a choice shows as a red-bordered card with the question text and one button per option (label and description). Others are cards with the space / tab, the task, and the last reply.
     - **Tasks**: the focused agent's current task from `plans/`, its work items with stage chips (spec blue, design purple, build orange, track cyan, test green, ship pink), items in progress highlighted in their stage color, an add box ("stage: title"), Up next, and every other agent's task with progress.
     - **Flight deck**: header with the agent count and Σ of all their tokens, then one card per local Claude agent, fullest context first, in Menlo: the space / tab, a status word from context fill (green ◉ NOMINAL under 50%, amber CAUTION from 50%, red ALERT over 80%, white-on-red CONTEXT CRITICAL over 90%), a 14-segment ▰▱ context bar with the percent, tokens/window and the model chip, then I/O (last reply's tokens in ↓ and out ↑), TOOLS, T+ (time since the session started, ticking) and Σ (every token sent and received this run). Click a card to go to the agent. Thresholds and formats follow the claude-flight-deck plugin; the window is 1M unless `data/ea-settings.json` sets `"flightDeck": { "window": n }`.
   - **Status bar** (28px): Claude usage, OpenRouter balance, the palette key, CPU and memory of Herdr's terminals, working agent count, and the machine.

## How it behaves

- **Statuses**: working shows a spinning yellow spinner, a yellow top border on the tab card and the `▸ now` line. Blocked (needs you) shows a red dot, the question under the agent's sidebar row and an Inbox card. Done shows a blue dot and lands in the Inbox until you look. Idle shows a hollow ring and "No task running".
- **Sidebar**: click a space header to show it; right-click for the space menu. Click the chevron to fold (remembered). Option-click the sprite to cycle sprites. Click an agent row to select its tab and focus it. Click a sub-agent to peek at it; right-click for Peek, Open as tab, Stop (asks first unless idle).
- **Tab cards**: click to select, drag to reorder (the shipped `tabs` behavior). Cmd+Shift+T folds the bar between cards and pills. The panel buttons show, switch or hide the side panel.
- **Inbox answers**: press an option and the mod re-reads the agent's screen. If the same question is still there it sends the arrow keys and Enter with `hc keys`; if the screen changed it does nothing.
- **Files**: click a touched file to open it in its app, Option-click to reveal it in Finder.
- **Tasks**: click an item to move it draft → todo → doing → done → todo. Type "build: Wire the API" and press Enter to add one. Press an Up next task to make it current.
- **Cmd+K** opens the jump palette (620px wide, 75% tall, near the top): type to filter agents (here and on other machines), spaces and actions (Open the inbox, Fold the tab bar, New tab, New space, plus Relaunch agents and `Log in to <machine>` when they apply). Up, Down, Enter, Esc.
- **Relaunch**: after a restart, a tab that ran `claude`, `opencode` or `codex` and is now a plain shell gets offered a one-click relaunch with the same command line.
- **Restart all agents** (sidebar footer): click, then click again within 5 s. Runs `claude update` once, then restarts every idle agent and sub-agent on this computer on its same conversation, so all of them pick up the new version (handy after "Auto-update failed"). Working and waiting agents are left alone and listed in the notification. Also `herdr-app do ea-sidebar.restart-all`.
- Timers: tab info every 8 s, inbox screens every 3 s while someone needs you, machines and health every 30 s (60 s for other machines), usage every 5 minutes while the window is active.

## Built from

- **Layout** `layouts/eascend-agents.json`: `root` row (theme `graphite`, `titlebar: none`) → `sidebar` column [`brand` block 50px `ea-sidebar {part: head}`, `sidebar-body` weight 1 `ea-sidebar {part: body}`, `sidebar-footer` 64px `ea-sidebar {part: foot}`] and `work` column [`tabs` 128px `ea-tabs`, `work-body` row (padding 8, gap 8) [`main` block `{tab: active}` with a `pane` header, `panel` column 368px [`panel-body` stack: `files` column (`files-activity` 212px `ea-activity`, `files-tree` `roundup-files`), `inbox` `ea-inbox`, `tasks` `ea-tasks`, `deck` `ea-flightdeck`]], `status` 28px `ea-status`].
- **Mods**:
  - `ea-sidebar`: head, body and foot by `props.part`. Keeps `shared("ea.usage")`, `ea.openrouter`, `ea.machines`, `ea.health`, `ea.sprites`, `space.colors`. Commands: `ea-sidebar.relaunch`, `ea-sidebar.login=<machine>`.
  - `ea-tabs`: tab cards. Keeps `shared("ea.info")` per agent (task, last reply, model, context tokens, `now`, `touched`, Claude subagents) from Claude Code's files: `~/.claude/sessions/<pid>.json` and the last 300 KB of the session transcript. Command `ea-tabs.fold`.
  - `ea-inbox` (`dialog.js` parses a choice dialog from the screen: the `❯` cursor list, numbered or bare options, and the "Enter to select / Esc to cancel" footer). Publishes `shared("ea.questions")`.
  - `ea-activity`, `ea-tasks` (`plans.js` reads and writes the plan format), `ea-jump` (overlay popup), `ea-status`.
  - `ea-flightdeck` (`scan.py` reads a Claude transcript from where it last stopped: tool calls, tokens per reply counted once by message id, the last reply's input and output; only lines since the session started).
- **Shipped mods it uses**: `pane`, `picker`, `menu`, `new-menu`, `confirm`, `machine-add`. **Third-party**: `roundup-files` from [carstenlucke/herdr-roundup](https://github.com/carstenlucke/herdr-roundup), not included here.
- **herdr functions**: `agents`, `terminals`, `spaces`, `panes`, `machines`, `focused`, `layout`, `run`, `exec` (with `on` for other machines), `hc`, `readTextFile`, `writeTextFile` (with the expected old text), `watchFolder`, `shared` / `setShared`, `nextCommand`, `openOverlay`, `notify`, `setAgentOrder`. Commands: `tab.select`, `agent.focus`, `space.select`, `space.new`, `tab.new`, `terminal.peek`, `terminal.keep`, `terminal.kill`, `layout.show` / `layout.hide` / `layout.select`, `mod.open`.
- **Programs it runs**: `claude` (its own usage request, no prompt), `curl` to openrouter.ai (key from the macOS Keychain service `openrouter`, else `~/.config/openrouter/key`, else OpenCode's `auth.json`; sent on stdin), `top`, `vm_stat`, `sysctl`, `df`, `ps`, `tail`, `open`, `hc read`, `hc keys`, `hc send`, `hc get`, `hc machine ls`, `hc machine login`.
- **Art**: the eascend logo, Lucide-style 24px stroke icons, the OpenRouter mark, 14 8x8 sprites from pilmokim/herdr-pixel-spaces.

## Watch out

- Write each mod's `mod.json` before its `main.js`. A mod without one loads with the default placement and docks itself on the right.
- `terminals()` has no `agent` field. Use `foreground.argv` (what runs now) and `labels.where` ("space / tab") as the key that survives a restart.
- When parsing a dialog from `hc read`, drop the screen's trailing blank rows first, or the footer is never found. Clip side panes at `│`.
- Never answer a dialog blind: re-read the screen and compare a signature of the question and options before sending keys.
- `hc send` from inside a mod needs `env -u HC_TERMINAL_ID`, or it targets the wrong terminal.
- gpui has no `whitespace_pre_wrap`, hover `opacity` or `text_align_right`: use one div per line, swapped colors and `text_right`.
- Health and usage scripts are macOS-only (`top -l`, `vm_stat`, `/System/Volumes/Data`, `security`).
- The Tasks panel only fills when an agent's folder or a parent has `plans/*.md`: front matter (`task`, `title`, `status`, ...) and a `## Work items` list of `- [ ] Title \`stage\`` lines (`[~]` doing, `[x]` done, `[?]` draft). It also reads eascend-dev's picks store if present; without it, the open task with the earliest date is current.
- Optional `data/ea-settings.json`: `{ "machineLabels": { "my-server": "Lab" } }` renames machines in the spend line.
- Task, `now` and touched files come from Claude Code's transcripts. OpenCode and Codex agents show status but no task details.
- The tab bar shows one space's tabs; cards scroll sideways past the window width.

## Done when

- `herdr-app check` passes for every `ea-*` mod and `layout.switch eascend-agents` shows the window above.
- A Claude agent that is working shows a spinner in the sidebar, a yellow-topped tab card with a `▸` line, and its files appear under Claude touched.
- When an agent asks a permission question, a card with its options appears in the Inbox, the Inbox button shows a count, and pressing an option answers it in the terminal.
- Cmd+K opens the palette, typing part of a tab name and pressing Enter focuses that agent.
- Cmd+Shift+T switches the tab bar between cards and pills.
- With a `plans/` folder, the Tasks panel lists its items, clicking one moves it along in the file, and the tab card shows the progress bar.
- After restarting Herdr, an agent tab that came back as a shell shows the Relaunch card, and pressing it restarts the agent.
