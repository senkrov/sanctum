# SANCTUM (`sanctum.senkrov.com`) — `v1.0.0`

**SANCTUM** (`v1.0.0`) is a fast-paced, zero-dependency, zero-build 2D top-down dark fantasy **1–4 Player Endless Arena Wave** survival game built for [sanctum.senkrov.com](https://sanctum.senkrov.com) on Cloudflare Workers Static Assets, Cloudflare Durable Objects (`SanctumLobbyRoom`), and Cloudflare D1 (`sanctum-db`).

Fight solo or in **1–4 Player Co-op Lobbies** through infinite escalating waves across **5 rotating Sanctum Arena layouts** (`10` waves per layout): **Waves 1–50** introduce **12 distinct enemy archetypes**, **Blood-Crowned Elites**, **5 Mid-Boss Wardens** (`*5` waves), and **5 Major Bosses** (`*0` waves), while **Waves 51+** cycle the 5 Sanctums indefinitely with rising Elite ratios and multi-boss **Blood Moon** encounters—keeping basic enemy hits-to-kill crisp without sponge inflation. Play **Keyboard-First (zero trackpad needed)**, **Mouse & Keyboard**, or **Mobile & Tablet Touchscreen**, revive downed allies inside the `52px` **Crimson Revival Ring**, and inscribe your run in the global **Hall of Blood** (`ALL`, `SOLO`, and `CO-OP` rankings).

## Architecture

- **Zero-Dependency Vanilla ES Module Runtime (`public/`)**:
  - `public/game.js` — Integer-locked pixel sprite & 4-palette cloak renderer (**Crimson Blade**, **Azure Phantom**, **Gilded Templar**, **Violet Reaper**), WebGL "Crimson Risograph & Torchlit Pixel Dither" post-processor (`gl.NEAREST` + 2D fallback), procedural Web Audio SFX synthesizer, keyboard-first 3-mode input engine, SOCD `WASD` `338 px/s` agile footwork, `Space` burst-dash + `Space + J` close `Dash-Strike` (`32` dmg), short-range `J` fighter blade (`62–74px` 3-hit tap combo `22 -> 25 -> 44` Twin-Fang X-Cleave Finisher + progressive hold-and-release **`105–310px` Charged Dash-Slash** scaling `38 -> 72` dmg & shield-piercing with hold duration + `62` dmg `PARRY WAVE`), 0-frame `Space`/`K` defensive cancels, `K` Smash Bros.-style `0.13s` Power-Shield + shrinking `100`-Endurance Shield Bubble, dynamic `20 HP`-segmented Vitality HUD, Co-op Lobby Modal (`?room=CODE`), and Endless telemetry (`WAVE X`, live timer, `KILLS`, and Personal Best wave).
  - `public/net.js` — Native WebSocket client (`CoopNetClient`), unambiguous 4-character room codes, 25 Hz state & world snapshot transport, 1.5s RTT ping measurement, 60fps dead-reckoned remote interpolation, lag-compensated combat event relay, and seamless mid-run host handover.
  - `public/enemies.js` — `state.players[]`-aware (1–4 players) `SquadDirector` with global attack-token cap (`2.5 + (livingPlayers - 1) * 1.25`), surround-slot flanking, pillar line-of-sight peeking, `300–450ms` locked 1:1 geometric attack telegraphs (including `100 HP` unblockable Boss One-Shots), role-coded `PixelAtlas` procedural sprites, damage/heal-only arena pop-ups, `7s` `+10 HP` Elite Blood Orbs, owner-tagged per-player persistent `+25 HP` Warden Blood Vials and `100 HP` Boss Crimson Hearts (`>= 85%` HP grants permanent `+10 Max HP` **Crimson Mastery**), and `52px` downed-ally proximity revival (`2.0s` solo / `1.3s` duo, `40% Max HP`) + `30% Max HP` wave-clear respawn.
  - `public/waves.js` — Endless Wave Director governing the 5 rotating Sanctum Arena layouts/palettes, staggered Waves 1–50 unlocks, deterministic Waves 51+ Blood Moon wave composition, `partySize` (1–4) threat/boss scaling, reactive `whenAliveAtMost` sub-waves with `0.40s` ground spawn rifts, and wave-clear respawn + automatic owner drop collection on transitions.
- **Cloudflare Workers + Durable Objects + D1 (`worker.js`, `migrations/0001_init.sql`, `wrangler.jsonc`)**:
  - Static game assets serve directly from the edge (`assets.run_worker_first: ["/api/*"]`).
  - `/api/lobby/create`, `/api/lobby/:code`, and `/api/lobby/:code/ws` route 1–4 player rooms to `SanctumLobbyRoom` Durable Objects.
  - `/api/leaderboard` (`sanctum-db`) ranks runs strictly by **`waves_cleared DESC, clear_time_ms ASC, kills DESC`** (`clear_time_ms` locked at the exact completion of `waves_cleared`) with `ALL`, `SOLO`, and `CO-OP` (`party_size` 1–4, `players_json`, atomic `run_token` dedupe) filter tabs.

## Controls, Co-op Links & Sandbox Hooks

| Mode | Move & Dash | Fighter Blade & Charged Dash-Slash | Parry & Shield Bubble |
| --- | --- | --- | --- |
| **Keyboard-First** *(no trackpad)* | `WASD` (SOCD) + `Space` (`Space` starts on Title) | `J` (Tap = `62–74px` 3-Hit Combo; Hold & Release = `105–310px` Charged Dash-Slash; `Space + J` = Dash-Strike) | `K` (Tap = Power-Shield, Hold = Endurance Bubble) |
| **Mouse & Keyboard** *(click arena)* | `WASD` + `Space` | `Left-Click` or `J` (Tap = Combo, Hold & Release = Charged Dash-Slash) | `Right-Click` or `K` |
| **Mobile / Tablet Touch** | Left floating analog thumbstick + `DASH` | `SLASH` (Tap = Combo, Hold & Drag 360° = Charged Dash-Slash) | `SHIELD` (Tap = Parry, Hold = Endurance Bubble) |

- **System Shortcuts**: `Space` launches `PLAY` on the Title Screen; `F` toggles Fullscreen enter/exit; `M` toggles Audio Mute; `P` / `Esc` toggles Pause.

- **Shareable Co-op Link**: `?room=K7RX` — Auto-opens the Co-op Lobby Modal and joins room `K7RX`.
- **Sandbox URL Parameters** *(automatically disable Personal Best & Hall of Blood submission)*:
  - `?wave=N&spawn=<id>&elite=1&count=K` — Jump to any wave/Sanctum and spawn specific archetypes (e.g. `?wave=35&spawn=chanter,executioner&elite=1`).
  - `#warden1`..`#warden5` — Jump to Waves `5, 15, 25, 35, 45`.
  - `#boss1`..`#boss5` — Jump to Waves `10, 20, 30, 40, 50`.

## Tailscale Dev Preview (`oside-omarchy`)

Bind local development servers strictly to Tailscale IP `100.105.199.120` (or `127.0.0.1` for local checks), never `0.0.0.0`:

```bash
wrangler d1 migrations apply sanctum-db --local
wrangler dev --ip 100.105.199.120 --port 8788
```

## Verify & Deploy

Production deployments run automatically via GitHub Actions (`.github/workflows/deploy.yml`, `cloudflare/wrangler-action@v4`) on push to `master`.

```bash
node --check worker.js && node --check public/game.js && node --check public/enemies.js && node --check public/waves.js && node --check public/net.js && wrangler deploy --dry-run
```

Every commit message must end with an exact `Model: <exact model name>` trailer.
