# GrepoBot Pro

A Tampermonkey userscript that adds an automation panel to the browser game Grepolis:
farming, building, training, research, trade, wonders, festivals, an incoming-attack alert with details, cave stashing, timed spies, a resource balancer between your towns, a daily self-check, intel from the reports you open, a read-only gold exchange watcher, favor use, island quest rewards, an all-towns overview, an editable build order, build goals and a research planner,
and an attack/support scheduler that can land on an exact second.

This repository holds only the bot's own code. No game files are included.

## Install

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension.
2. Open [grepobot-pro.user.js](https://raw.githubusercontent.com/MrSpeed27/Stuff/main/grepobot-pro.user.js). Tampermonkey offers to install it.
3. Reload Grepolis. The panel shows the version and "12/12 modules loaded" in its Log tab.

Tampermonkey checks this repository for new versions and updates the script by itself
(Dashboard > Settings > Script Update sets how often).

## Layout

| Path | What it is |
| --- | --- |
| `grepobot-pro.user.js` | The one file Tampermonkey installs: the core and every module, built from the files below |
| `boot.js` | The core: panel, log, storage, safety rails (dry run, request budget, circuit breaker, captcha backoff, refused-action memory, activity hours), module health dots, settings export and import, module loader |
| `gpb/manifest.json` | Version number and the list of modules |
| `gpb/modules/*.js` | One file per module |
| `build_local.py` | Rebuilds `grepobot-pro.user.js` |

## Rebuild

```
python build_local.py . grepobot-pro.user.js https://raw.githubusercontent.com/MrSpeed27/Stuff/main/grepobot-pro.user.js
```

Raise the version in `gpb/manifest.json` before rebuilding, or Tampermonkey will not see the update.

## Safety

The bot never spends gold. Free Build only clicks the game's own "free" button, and premium
calls are never sent directly. Use at your own risk: automation can break the game's rules.
