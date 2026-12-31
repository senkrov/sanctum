# SANCTUM

Play live at **[sanctum.senkrov.com](https://sanctum.senkrov.com)**

**SANCTUM** is a fast-paced, zero-dependency 2D top-down pixel-art dark fantasy arena survival game for **1–4 players**. Fight solo or squad up in co-op lobbies through endless waves of enemies, Wardens, and Bosses, and climb the global **Hall of Blood** leaderboard.

## Features

- **1–4 Player Online Co-op & Solo** — Create or join rooms with a 4-character code or shareable link, revive downed allies inside the Crimson Revival Ring, and rank on the **Hall of Blood** (`ALL`, `SOLO`, and `CO-OP`).
- **Endless Escalating Waves** — Battle across **5 rotating Sanctum arenas** featuring **12 enemy archetypes**, **Blood-Crowned Elites**, **5 Mid-Boss Wardens**, **5 Major Bosses**, and infinite **Blood Moon** waves beyond Wave 50.
- **Responsive Melee & Parry Combat** — Agile movement, burst dashes, 3-hit melee combos, hold-and-release piercing **Charged Dash-Slash**, and a **Power-Shield / Parry** system with instant defensive cancels.
- **Play Anywhere** — Designed for **Keyboard-First** play (no mouse or trackpad needed), **Mouse & Keyboard**, and **Mobile / Tablet Multi-Touch**.
- **Zero-Build Vanilla Web Stack** — Built with plain HTML5 Canvas, WebGL pixel-dither post-processing (with 2D fallback), procedural Web Audio SFX, and native ES modules with no runtime dependencies.

## Controls

| Mode | Move & Dash | Attack | Parry & Shield |
| --- | --- | --- | --- |
| **Keyboard-First** *(default)* | `WASD` + `Space` | `J` *(Tap: 3-Hit Combo · Hold: Charged Dash-Slash · `Space + J`: Dash-Strike)* | `K` *(Tap: Perfect Parry · Hold: Shield Bubble)* |
| **Mouse & Keyboard** *(click arena)* | `WASD` + `Space` | `Left-Click` or `J` | `Right-Click` or `K` |
| **Mobile / Tablet Touch** | Floating thumbstick + `DASH` | `SLASH` *(Tap: Combo · Hold & Drag: Aimed Dash-Slash)* | `SHIELD` *(Tap: Parry · Hold: Shield Bubble)* |

**Shortcuts:** `Space` starts from the title screen · `F` toggles fullscreen · `M` toggles audio mute · `P` / `Esc` pauses.

## URL Shortcuts

- **Direct Co-op Join:** `?room=CODE` opens the co-op lobby and joins that room.
- **Practice / Sandbox Mode** *(disables Personal Best and Hall of Blood submission)*:
  - `?wave=N` — Jump directly to wave `N` (optionally with `&spawn=<id>&elite=1&count=K`).
  - `#warden1`–`#warden5` — Jump to Mid-Boss Warden waves (`5, 15, 25, 35, 45`).
  - `#boss1`–`#boss5` — Jump to Major Boss waves (`10, 20, 30, 40, 50`).

## Project Structure

- `public/index.html`, `public/styles.css` — Game shell, pixel-art HUD, modals, and responsive touch/desktop layouts.
- `public/game.js` — Core simulation loop, pixel sprite renderer, WebGL post-processor, procedural Web Audio SFX, input engine, and UI controller.
- `public/enemies.js` — Enemy AI, squad token director, archetypes, Wardens, Bosses, telegraphs, drops, and co-op revival.
- `public/waves.js` — Endless wave director, Sanctum arena layouts, and party-size scaling.
- `public/net.js` — Real-time co-op networking, room sync, and remote player interpolation.
- `public/assets/` — Pixel sprite sheets and bitmap font.
