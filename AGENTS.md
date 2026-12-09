# AGENTS.md

Personal training system for a 15-week concurrent strength + half-marathon block (Nov 30, 2026 – Mar 14, 2027). Single user. The repo lives in Dropbox.

## Layout

| Path | What it is |
| --- | --- |
| `../visuals/design-system/apps/workout/` | **The live phone app** since 2026-12-09: React, design-system components, ds-auth sign-in, served at https://workout.calebsponheim.com (Worker `ds-workout`). Same D1 database and payload format as the old app. Its `plan.ts` is the **single source of truth** for the program (calendar, sessions, exercises, rep ranges, ramps, checklists, progression); change the program there. |
| `workout-app/` | The **retired** vanilla-JS app (Worker `personal-workout-log`, deployed with no route). Kept for rollback: restore the route in `wrangler.jsonc` and deploy. Its `public/plan.js` is frozen; don't edit it for program changes. The brief tools below live here. |
| `workout-app/public/app.js` | UI: Today (accordion of Warm-up → exercises → Cool-down), History, sync, rest timer. Vanilla JS, no build step. |
| `workout-app/public/theme.js` | EL / e-ink display toggle. |
| `workout-app/tools/make-icons.py` | Regenerates the app icons (`python3 -I tools/make-icons.py`). Flat, opaque, full-bleed: iOS 26 derives its Liquid Glass variants from it. |
| `workout-app/public/store.js` | IndexedDB wrapper; workouts are saved on the phone first, then synced. |
| `workout-app/src/index.js` | Worker: Access JWT check, `GET/POST /api/workouts`. A re-POST is a success only if `isRetryOf` (same id **and** same athlete-entered data, compared on the fields the stored copy has); anything else is a 409 and the phone keeps its copy. |
| `workout-app/src/normalize.js` | Server-side validation/canonicalization of a finished workout against `plan.js`. |
| `scripts/garmin_sync.py` | Garmin Connect Personal API importer → `metrics/` (stdlib only, Python ≥3.10). Includes per-activity self-rated RPE/feel (detail endpoint), HR zones, pace, training effect. |
| `workout-app/tools/brief.mjs` | **Next-workout brief** CLI (I/O); rules live in pure `tools/brief-core.mjs` (tested): merges Garmin + logged workouts (D1) + plan into readiness flags. `node workout-app/tools/brief.mjs --sync`. Reads the live `plan.ts` through `tools/plan.mjs` (Node ≥ 22.18; `WORKOUT_PLAN` overrides the path). |
| `docs/coaching-rules.md` | Rules for turning the brief into advice. Skill: `.claude/skills/next-workout`. |
| `metrics/` | Generated, git-ignored personal health data (except its README). |
| `docs/` | `training-plan.md` (source plan), `plan-review.md` (critique/changes), `weekly-log.md` (hand-written log template). |
| `training-log/` | Unused starter scaffold, git-ignored. Not part of the project. |

## Working on the app

```sh
cd workout-app
npm ci
npm run db:local      # local D1 migrations
npm run dev           # http://127.0.0.1:8787/?demo=1  (demo = first workout, sample squat weight)
npm run check         # syntax check
npm test              # node:test suite (normalize + Worker retry/409, plan helpers, brief flags) — run before committing
```

- Deploy: `npx wrangler d1 migrations apply DB --remote` (if new migrations), then `npm run deploy`. Deploying is outward-facing; ask the owner first.
- **Bump `NAME` in `public/sw.js`** whenever any file in `public/` changes, or phones keep the old cached shell.
- Local D1/Miniflare state is persisted to `~/.cache/workout-wrangler` (outside Dropbox). Inside Dropbox, file syncing locked the SQLite file and crashed `wrangler dev` with `SQLITE_BUSY`.

## Data model rules (easy to break)

- A workout payload is validated in `src/index.js#normalize` against `prescription(date)`. Any new field on a session or exercise must be added to **both** `plan.js` (creation + `upgrade()` for sessions already stored on phones) **and** `normalize`, or syncs fail with 400.
- `normalize` output is stored verbatim. Keep it deterministic: rebuild lists from the plan, don't echo arbitrary client fields. Conflicts compare athlete-entered data (`src/normalize.js#isRetryOf`), not payload bytes, so adding a field or rewording plan text never breaks retries, while a divergent copy still gets a 409.
- Local status (`public/store.js#statusFor`/`needsSync`): a finished workout stays queued until the server accepts it; no save may demote it to draft, and `store.save` refuses (inside one IndexedDB transaction) to replace a finished record with an unfinished snapshot.
- A finished server copy replaces an unfinished local draft of the same day (`store.js#serverWins`); iOS gives Safari and the home-screen app separate storage, so stale drafts happen.
- Known limitation: no cross-tab coordination. Two tabs editing the same day can diverge; the server 409s a divergent copy and the phone keeps it, but there's no merge UI.
- Brief flags compare raw (unrounded) values; round only for display.
- Checklists (`warmup`, `cooldown`) are stored as `[{id, done}]` and rebuilt from `warmupFor(date)` / `cooldownFor(date)` on the server. Renaming an item's `id` orphans old history; changing `name`/`dose` is safe.
- `checkin` = `{knee: none|niggle|pain|null, dizzy: bool|null}`, set in the Finish sheet. Effort (RPE) is *not* duplicated in the app; it comes from the Garmin rating.
- Ramp-up sets live in `exercise.warmups` (same shape as `sets`) and are excluded from progression and set counts. Suggested weights come from `rampWeights()`; steps that would repeat or exceed the target are hidden.
- In a session, `ex.rir` is the *logged* last-set RIR; the planned RIR comes from `prescription(date).exercises[i].rir`.
- Stored weights never changed meaning: barbell = **total incl. the 45 lb bar** (`BAR`), dumbbell = **per dumbbell**. The UI types barbell weight **per side** and shows the derived total (`plan.js` `LOADS`, `loadOf`, `entryWeight`/`storedWeight`/`totalWeight`); `load` is looked up by id so old stored sessions work. Overhead press (fixed-weight barbell), trap bar and machines stay "total as typed".
- Timed holds (`unit:"seconds"`) have `rir:null`: no RIR prompt, and they progress +5 s when every set reached the target hold.

## UI principles

- Gym-floor use on an iPhone: one hand, 44px targets, no prose that doesn't change what the user does next. Labels over sentences.
- Everything the user does is a logged action (tap a check), not a paragraph of advice.
- Visual language: monochrome **electroluminescent instrument** display. One ink color at four luminance tiers (`--t1` hairlines → `--t4` live values) plus "tier 5" inverted cutouts (`.key`, ink fill + background-colored text). Square corners, Departure Mono bitmap font (`public/fonts`, OFL, license in `third_party/`) at multiples of 11/3 px only (`--s/--m/--l/--xl`), borders at `--px` (one font pixel), mixed-case labels, hatched fills for progress. No glow or grain; motion is limited to stepped instrument behavior (rest-bar hatch crawl, e-ink refresh flash on display switch), both off under reduced motion; single font weight, so emphasize with inversion/size/tier, never `bold`. No new hues; express state with tier, inversion, hatching, dashed vs solid borders, or step-blink.
- Two displays, set as `data-display` on `<html>` by `public/theme.js` (blocking classic script, so no flash; CSP forbids inline scripts): `el` = amber phosphor on black; `eink` = charcoal on matte gray. The header `DISP` button toggles and saves the choice in `localStorage`; otherwise the system setting applies. Define tokens in both theme blocks in `styles.css`.
- Inputs stay ≥16px font size, or iOS Safari zooms on focus.
- Fonts must be self-hosted (CSP is `'self'`-only) and listed in `sw.js` for offline use.
- HMI behaviors to keep: later sets default to the last weight actually used; logged sets stay editable (a corrected weight carries to later sets; invalid edits revert on blur); the warm-up card auto-advances only when every item, optional ones included, is checked; a finished exercise stays open until last-set RIR is tapped; screen wake lock while a workout is in progress (`public/wake.js`, serialized + re-checked); rest-end beep (toggle in the Status sheet); dock hides while typing; banner for unfinished past workouts.

## Advising on workouts

Use the `next-workout` skill (or follow it by hand): run the brief, apply `docs/coaching-rules.md`. Never diagnose; lightheadedness and knee pain are stop-and-check signals, not load problems. Production D1 reads need Wrangler auth; for unattended runs set `CLOUDFLARE_API_TOKEN` to a token scoped to **D1 Read** on this account.

## Training-content guardrails

- `docs/plan-review.md` overrides `docs/training-plan.md` where they conflict (e.g., no "anti-flame-out" protocol, lightheadedness = stop the set).
- The 2019 knee: keep step-up height controllable, pogo hops optional.
