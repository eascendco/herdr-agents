# Third-party notices

The layout and its `ea-*` mods are Apache-2.0 (see `LICENSE`). Parts adapt other people's open-source work; each file names its origin in a comment at its top.

| Part | Based on | License |
| --- | --- | --- |
| `mods/ea-sidebar/sprites.js` (8x8 space sprites) | [pilmokim/herdr-pixel-spaces](https://github.com/pilmokim/herdr-pixel-spaces), headphones sprite added | Apache-2.0 |
| `mods/ea-sidebar/` space cards with agents, `claude-usage.sh` | [VladTemp27/herdr-orca](https://github.com/VladTemp27/herdr-orca) | Apache-2.0 |
| `mods/ea-sidebar/` sub-agent rows and their menu | `agents-plus` from [Lakris2407/herdr-mods](https://github.com/Lakris2407/herdr-mods) | Apache-2.0 |
| `mods/ea-status/` CPU and memory of Herdr's terminals | `resources` from [VladTemp27/herdr-orca](https://github.com/VladTemp27/herdr-orca) | Apache-2.0 |
| `mods/ea-tabs/`, `mods/ea-jump/`, parts of `mods/ea-sidebar/` | Herdr's shipped `tabs`, `picker`, `spaces` and `workspace-chrome` mods | Apache-2.0 |
| Inbox idea, now the Agents panel's question cards (no code taken) | [johnny4young/herdr-relevo](https://github.com/johnny4young/herdr-relevo) | Apache-2.0 |
| Question cards, machine health, relaunch and login cards, jump palette (ideas, no code taken) | [eliasstravik/shepherdr](https://github.com/eliasstravik/shepherdr) | |
| `mods/ea-sidebar/bot.svg`, `mods/ea-sidebar/bots/*.svg` (space avatars) | "Bottts" by Pablo Stanley (https://bottts.com/), generated with [DiceBear](https://www.dicebear.com) `bottts-neutral` | Free for personal and commercial use |
| `mods/ea-sidebar/openrouter.svg`, `mods/ea-usage/openrouter.svg` | OpenRouter's mark. Source not recorded | Trademark of OpenRouter |
| `mods/ea-sidebar/fal.svg`, `mods/ea-usage/fal.svg` | fal's mark. Source not recorded | Trademark of fal |
| `mods/ea-sidebar/elevenlabs.svg`, `mods/ea-usage/elevenlabs.svg` | ElevenLabs' mark, drawn as two bars. Source not recorded | Trademark of ElevenLabs |
| `mods/ea-usage/` (Agent Usage dialog): `main.js` rewritten, `reduce.js` changed, `collect.mjs`, `pace.js`, `limits.js`, `alias.js`, `remote-run.js`, `model-rules.js` unchanged, `agents.mjs` new; `mods/ea-sidebar/pace.js` is a copy of its `pace.js` | `agent-usage` from [stefanoginella/herdr-powertools](https://github.com/stefanoginella/herdr-powertools). The NOTICE comment at the top of `main.js` lists the changes | Apache-2.0 (notice below) |
| Layout shape: usage card with week pace, compact spaces with agents by status, side-panel tool switch, Git panel (ideas, no layout file copied) | [stefanoginella/herdr-powertools](https://github.com/stefanoginella/herdr-powertools) `layouts/herdr-powertools.json` | Apache-2.0 |
| `mods/ea-agents/` Agents panel: header pill, view tabs with a Space / All switch, one headline with one action, a count strip, delegation map lines, a status line and a footer with one action (design, no code taken) | [runkids/skillshare](https://github.com/runkids/skillshare/tree/main/herdr/skillshare) Herdr panel | MIT |
| `mods/ea-flightdeck/` readout thresholds, status words and number formats | [kedarvyas/claude-flight-deck](https://github.com/kedarvyas/claude-flight-deck) `readout.ts` | MIT (notice below) |

The eascend logo (`mods/ea-sidebar/logo.svg`) is eascend's mark. Swap it for your own. The OpenRouter, fal and ElevenLabs marks are shown only to name those services; they belong to their owners.

## Herdr Power Tools notice

`mods/ea-usage/` is derived from Herdr Power Tools, which carries this notice:

```
Herdr Power Tools
Copyright 2026 Stefano Ginella
```

## claude-flight-deck license

```
MIT License

Copyright (c) 2026 Kedar Vyas

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
