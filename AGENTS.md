# Agent notes — `senkrov/sanctum` (`sanctum.senkrov.com`)

> **Global Standards:** Inherits account-wide rules from https://raw.githubusercontent.com/senkrov/.github/master/AGENTS.md

`senkrov/sanctum` (`sanctum.senkrov.com`, `v1.0.0`) is a zero-dependency, zero-build 2D top-down dark fantasy **1–4 Player Endless Arena Wave** survival game served via Cloudflare Workers Static Assets (`public/` + `worker.js` + `wrangler.jsonc`), real-time 1–4 player co-op rooms backed by Cloudflare Durable Objects (`SanctumLobbyRoom` + WebSockets), and a global Hall of Blood leaderboard backed by Cloudflare D1 (`sanctum-db`). Keep startup instant with plain HTML5 Canvas, CSS, procedural Web Audio SFX, and native browser vanilla ES modules—no npm runtime packages, bundlers, or external CDNs. The default branch is `master` (SHA-256 object format).

## Layout

- `public/index.html`, `public/styles.css`, `public/favicon.svg`, `public/_headers` — pixelated dark-fantasy arena shell, stepped pixel Endless & Co-op Party HUD (`WAVE X`, live combat timer, `KILLS`, Personal Best wave), 1–4 player Co-op Lobby Modal (`CREATE ROOM`, `JOIN ROOM`, `COPY CODE`, `COPY LINK`, `?room=CODE`), multi-touch virtual joystick & combat pad, Hall of Blood modal with `ALL` / `SOLO` / `CO-OP` filter tabs, and security headers (`connect-src 'self' ws: wss:;`).
- `public/game.js` — core simulation loop, integer-locked pixel sprite, 4-palette cloak remapper (**Crimson Blade** `#ff4f6d`, **Azure Phantom** `#5ce1ff`, **Gilded Templar** `#f4cc7a`, **Violet Reaper** `#c79bff`) & 5-Sanctum floor/pillar renderer, WebGL "Crimson Risograph & Torchlit Pixel Dither" post-processor (`gl.NEAREST` + 2D fallback), procedural Web Audio synthesizer, keyboard-first 3-mode input engine (**Keyboard-First WASD + Space + J/K**, **Mouse & Keyboard**, and **Mobile Multi-Touch**), SOCD `338 px/s` agile footwork, `Space` burst-dash + `SPACE + J` close dodge-thrust (`32` dmg), short-range `J` melee fighter kit (0-frame `62–74px` 3-hit tap combo `22 -> 25 -> 44` Twin-Fang X-Cleave Finisher + progressive hold-and-release **`105–310px` Charged Dash-Slash** scaling `38 -> 72` dmg & shield-piercing with hold duration + `62` dmg `PARRY WAVE`), 0-frame `SPACE`/`K` cancels, finisher-only hitstop, `K` Smash Bros.-style Power-Shield + shrinking Endurance Bubble, dynamic `20 HP`-segmented Vitality HUD, `52px` pulsing Crimson Revival Ring, wave-completion `clear_time_ms` locking, and Hall of Blood D1 client.
- `public/net.js` — zero-dependency browser/Node ES module (`CoopNetClient`) handling 4-character unambiguous room codes (`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`), WebSocket lifecycle, 25 Hz player & world snapshot transport, 1.5s EWMA RTT ping measurement, 60fps remote interpolation, lag-compensated hit/parry/pickup events, and seamless mid-run host handover.
- `public/enemies.js` — `state.players[]`-aware (1–4 players) `SquadDirector` with global attack-token governor (`2.5 + (livingPlayers - 1) * 1.25`), surround-slot flanking, pillar LoS raycasting, tangential obstacle corner-sliding, 12 regular enemy archetypes, *Blood-Crowned* Elites (`7s` `+10 HP` Blood Orb drop), 5 Mid-Boss Wardens (owner-tagged per-player persistent `+25 HP` Blood Vial), 5 Major Bosses (owner-tagged per-player persistent `100 HP` Crimson Heart + `>= 85%` HP `+10 Max HP` **Crimson Mastery**), downed-ally aggro drop + `52px` proximity revive (`2.0s` solo / `1.3s` duo, `40% Max HP` + `1.2s` mercy i-frames) + `30% Max HP` wave-clear respawn, role-coded `PixelAtlas` procedural sprites, 3-tier `300–450ms` 1:1 geometric attack telegraphs, and strict damage/heal-only arena pop-ups (`ARENA_POPUP_REGEX`).
- `public/waves.js` — Endless Wave Director governing the 5 rotating Sanctum Arena layouts (`10` waves per layout), staggered Waves 1–50 unlocks (`*5` Wardens, `*0` Major Bosses), deterministic Waves 51+ infinite Blood Moon wave composition (bounded regular HTK, rising Elite ratios, multi-boss encounters), `partySize` (1–4) scaling, reactive `whenAliveAtMost` sub-waves, and `handleWaveClearTransition` (`respawnDownedPlayersOnWaveClear` + `autoCollectPersistentDrops` + safe pillar reposition).
- `public/assets/sprites.png`, `public/assets/pixel.ttf`, `public/assets/spritesheet.jpg` — lossless feet-anchored RGBA pixel sprite sheet, local bitmap TrueType pixel font, and reference sprite sheet.
- `worker.js`, `migrations/0001_init.sql`, `wrangler.jsonc` — Cloudflare Worker + `SanctumLobbyRoom` Durable Object handling `/api/lobby/create`, `/api/lobby/:code`, `/api/lobby/:code/ws`, and `/api/leaderboard` (`GET ?filter=all|solo|coop` and validated/rate-limited `POST` storing `waves_cleared`, `clear_time_ms`, `kills`, `party_size`, `players_json`, and `run_token` ranked strictly by `waves_cleared DESC, clear_time_ms ASC, kills DESC`) against D1 (`DB` -> `sanctum-db`), while static assets bypass the Worker at the edge (`assets.run_worker_first: ["/api/*"]`).
- `.github/workflows/deploy.yml` — SHA-256 GitHub Actions workflow deploying via `cloudflare/wrangler-action@v4` on push to `master`.

## Controls & Debug Hooks

- **Keyboard-First Mode (Zero Trackpad Needed)**:
  - `WASD` Move (SOCD last-key-wins, `338 px/s` micro-accel + 0-frame stop/pivot, `100%` speed while combo-slashing) + `SPACE` Dash (`SPACE + J` triggers nimble close `Dash-Strike`; 0-frame cancels any attack/sheathe/shield)
  - `J` — Close Fighter Blade & Charged Dash-Slash: Tap for short-range `62–74px` 3-Hit Flurry (`Cut 1 -> Cut 2 -> Cut 3 Twin-Fang X-Cleave Finisher`, 0ms hitstop on light cuts); Hold & Release to charge the ranged **`105–310px` Piercing Dash-Slash** (`38–72` dmg, scaling distance & shield-piercing with hold duration)
  - `K` — Smash Bros.-Style Parry & Shield Bubble (`0.13s` initial Power-Shield Perfect Parry; 0-frame cancels any attack/sheathe; hold to sustain shrinking `100`-Endurance Shield Bubble with Out-of-Shield cancels, HP spillover & `4s` lockout)
  - `SPACE` on Title Screen launches `PLAY`; `F` toggles Fullscreen enter/exit; `M` toggles Mute; `P` / `ESC` toggles Pause.
- **Mouse & Keyboard Mode** *(activates only on arena click)*:
  - `WASD` Move, `SPACE` Dash, 360° Mouse Cursor Aiming, `LMB` / `J` Instant Slash, `RMB` / `K` Parry & Shield Bubble.
- **Mobile & Tablet Multi-Touch Mode**:
  - Left floating virtual analog thumbstick + right-thumb 3-button combat arc (`SLASH` with hold & 360° drag-aim, `SHIELD` with tap-parry & hold-bubble, and `DASH`).
- **Co-op Shareable URL & Sandbox Hooks**:
  - `?room=K7RX` — Auto-opens Co-op Lobby Modal and joins room `K7RX`.
  - `?wave=N&spawn=<id>&elite=1&count=K` — Sandbox jump directly to Wave `N` and/or spawn specific archetypes *(disables Personal Best & Hall of Blood submission)*.
  - `#warden1`..`#warden5` — Sandbox jump to Waves `5, 15, 25, 35, 45`.
  - `#boss1`..`#boss5` — Sandbox jump to Waves `10, 20, 30, 40, 50`.

## Repo hygiene

Never commit or publish:

- `.env*`, `.dev.vars*`, API keys, service-account JSON, or credentials
- `.wrangler/`, `node_modules/`, `dist/`, `build/`, `logs/`, `*.log`, `*.tar.gz`, `.DS_Store`
- `keystore/`, `*.jks`, `*.keystore`, `local.properties`, `*.apk`, `*.aab`, `*.mp4`, `*.tflite`
- Scratch/debug crops or headless screenshots (`*.png` outside `public/`, `.playwright-cli/`)

## `oside-omarchy` + Tailscale preview workflow

Development lives on `oside-omarchy` under `/home/nev/projects/sanctum`. Bind preview servers strictly to Tailscale IP `100.105.199.120` (or `127.0.0.1` for local checks), never `0.0.0.0`:

```sh
wrangler d1 migrations apply sanctum-db --local
wrangler dev --ip 100.105.199.120 --port 8788
```

## Verification

Before committing or deploying changes to `worker.js`, `wrangler.jsonc`, `migrations/`, or `public/`, run:

```sh
node --check worker.js && node --check public/game.js && node --check public/enemies.js && node --check public/waves.js && node --check public/net.js && wrangler deploy --dry-run
```

## Git & CI/CD

- GitHub account: `senkrov` (`nev@senkrov.com`), SHA-256 repository on `master`.
- GitHub Actions (`.github/workflows/deploy.yml`) deploys to Cloudflare Workers via `cloudflare/wrangler-action@v4` on push to `master`.
- Stage files explicitly rather than running blind `git add .` or `git add -A`.
- Do not commit or push unless explicitly asked. Never force-push.
- Every commit message must end with an exact `Model: <exact model name>` trailer (for example, `Model: Gemini 4 Carbon`).
