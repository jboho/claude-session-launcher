# Claude Launcher — Roadmap

**Where we are:** working v1 on macOS — a Claude-branded menu-bar/dock widget that
launches `claude` CLI sessions with model / mode / effort (+ working dir + command)
preselected, with saved presets. **Goal:** a macOS-only tool that anyone can install and use.

---

## Done

- Button-panel UI: Model / Mode / Effort dials, live launch-string preview, presets lane, Settings overlay
- Claude branding: orange accent, sunburst mark, serif title
- Two ways to summon: **⌥W** global hotkey · menu-bar icon (+ tray click); no Dock icon (Accessory activation policy)
- Model-aware dials: Haiku greys out Effort + Auto
- Modes: Plan · Auto · Accept (Manual = default when none selected); Bypass removed (org-locked)
- Presets: save, delete, ✎ load-into-composer; **starter presets** seeded on first run
- Inline command/prompt field (per-launch)
- Terminals: iTerm (new tab) · Apple Terminal · Ghostty
- macOS packaging: signed + notarized `.app`/`.dmg` via `pnpm tauri:build:signed` (Tauri bundler)
- Portable JSON config (`~/.config/claude-launcher/`; `CLAUDE_LAUNCHER_CONFIG` override)
- **#3 — Make it work for anyone (generality):**
  - `claude` binary detection via a login-shell `command -v claude` probe (matches the terminal's own PATH); a "Claude not found" banner shows only when detection fails **and** no override is set; an optional "Claude binary" path field in Settings — when set, its shell-quoted value is used in the launch string in place of bare `claude`.
  - Terminal detection: only installed terminals (iTerm / Apple Terminal / Ghostty, probed via `open -Ra`) are offered in Settings; falls back to Terminal, which always ships with macOS.
  - Configurable model list: an editable Models list in Settings (value + label rows, add/remove); unknown/custom model values are unrestricted, while known families (Haiku, including dated ids like `claude-haiku-…`) still grey out Effort + Auto. Model values are validated against a shell-safe charset (ASCII letters and digits, `.`, `_`, `-`, `[` and `]`, with no leading `-`) since they go into the launch string; the `[1m]` item below covers the brackets.
  - Configurable global hotkey: a recorder control in Settings; default remains Option+W (`Alt+W`); registered from saved settings at startup with a same-key/default fallback, and re-registered live from Settings with honest feedback on which accelerator actually ended up active.
  - Starter presets carry **no hardcoded paths** (done — working dir left blank).
  - `[1m]` bracket context-variants (e.g. `claude-opus-4-8[1m]`) **are** supported (PR #5): the model-value charset allows `[`/`]` and the Rust launch builder single-quotes the model token when it isn't a bare-safe id, so the brackets reach the shell literally instead of glob-expanding.
  - *Deferred:* no dedicated model-version-picker UI — the model list still takes free-text aliases/full dated ids, not a curated version selector.
- **#4 — Distribution (internal):**
  - Real app icon (bolt → `.icns`) and a menu-bar bolt template PNG, embedded in the Rust binary (`src-tauri/icons/`, via `include_bytes!`).
  - The **Tauri bundler** builds the macOS `.app` + `.dmg`. Local builds are **signed with a Developer ID and notarized + stapled** via `scripts/build-signed.sh` (`pnpm tauri:build:signed`, credentials in a gitignored `.env.signing`). GitHub Actions run build+test on every PR (`ci.yml`) and, on a `v*` tag, build a **signed + notarized** Tauri DMG and attach it to a GitHub Release (`release.yml`; falls back to unsigned if the signing secrets are empty, so spctl-check every release).
  - `docs/INSTALL.md` covers download, the Gatekeeper story (notarized opens cleanly; unsigned needs the quarantine bypass), and local/CI release.
  - *Deferred:* auto-update.

- **#5 — Public release (v1.0.0, 2026-10-05):** repo scrubbed and recreated (old history kept in a private archive), v1.0.0 signed + notarized in CI, repo public with secret scanning, push protection, CodeQL, Dependabot and a squash-only ruleset. README restructured (#9); CodeQL alert fixed (#8); Dependabot alert #5 (`qs`) closed with a pnpm override (#12); alerts #27–29 (`vite` / `launch-editor`) fixed by a `vite: ^8.3.3` override (#16); alert #33 (`@vitest/mocker`) fixed by bumping vitest to 4.1.12 (#18).

---

## Parked

- **Warp** — no supported way to auto-run a command on launch (no `-e`, no CLI); would only open a blank window. Dropped.
- **Windows** — dropped 2026-11-30. The Rust backend is macOS-only and stays that way.
