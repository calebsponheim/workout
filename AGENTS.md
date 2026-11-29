# AGENTS.md

Personal training system for a 15-week concurrent strength + half-marathon block (Nov 30, 2026 – Mar 14, 2027). Single user. The repo lives in Dropbox.

## Layout

| Path | What it is |
| --- | --- |
| `workout-app/` | The phone workout logger (PWA). Cloudflare Worker + D1, live at https://workout.calebsponheim.com behind Cloudflare Access. |
| `workout-app/public/plan.js` | **Single source of truth** for the program: calendar, sessions, exercises, rep ranges, ramp-up sets, warm-up and cool-down checklists, progression rules. Shared by the browser and the Worker. |
| `workout-app/public/app.js` | UI: Today (accordion of Warm-up → exercises → Cool-down), History, sync, rest timer. Vanilla JS, no build step. |
| `workout-app/public/store.js` | IndexedDB wrapper; workouts are saved on the phone first, then synced. |
| `workout-app/src/index.js` | Worker: Access JWT check, `GET/POST /api/workouts`, server-side validation (`normalize`) against `plan.js`. |
| `scripts/garmin_sync.py` | Garmin Connect Personal API importer → `metrics/` (stdlib only, Python ≥3.10). |
| `metrics/` | Generated, git-ignored personal health data (except its README). |
| `docs/` | `training-plan.md` (source plan), `plan-review.md` (critique/changes), `weekly-log.md` (hand-written log template). |
| `training-log/` | Unused starter scaffold, git-ignored. Not part of the project. |

## Working on the app

```sh
cd workout-app
npm ci
npm run db:local      # local D1 migrations
npm run dev           # http://127.0.0.1:8787/?demo=1  (demo = first workout, sample squat weight)
npm run check         # syntax check — run before committing
```

- Deploy: `npx wrangler d1 migrations apply DB --remote` (if new migrations), then `npm run deploy`. Deploying is outward-facing; ask the owner first.
- **Bump `NAME` in `public/sw.js`** whenever any file in `public/` changes, or phones keep the old cached shell.
- The local `.wrangler/` state sits inside Dropbox. If `wrangler dev` dies with `SQLITE_BUSY`, Dropbox is holding the file; restart the server (or pause Dropbox syncing).

## Data model rules (easy to break)

- A workout payload is validated in `src/index.js#normalize` against `prescription(date)`. Any new field on a session or exercise must be added to **both** `plan.js` (creation + `upgrade()` for sessions already stored on phones) **and** `normalize`, or syncs fail with 400.
- `normalize` output is stored verbatim and compared byte-for-byte on re-send (409 conflict detection). Keep it deterministic: rebuild lists from the plan, don't echo arbitrary client fields.
- Checklists (`warmup`, `cooldown`) are stored as `[{id, done}]` and rebuilt from `warmupFor(date)` / `cooldownFor(date)` on the server. Renaming an item's `id` orphans old history; changing `name`/`dose` is safe.
- Ramp-up sets live in `exercise.warmups` (same shape as `sets`) and are excluded from progression and set counts. Suggested weights come from `rampWeights()`; steps that would repeat or exceed the target are hidden.
- In a session, `ex.rir` is the *logged* last-set RIR; the planned RIR comes from `prescription(date).exercises[i].rir`.
- Dumbbell weights are per dumbbell. Barbell = 45 lb (`BAR`).

## UI principles

- Gym-floor use on an iPhone: one hand, 44px targets, no prose that doesn't change what the user does next. Labels over sentences.
- Everything the user does is a logged action (tap a check), not a paragraph of advice.
- Light and dark themes via CSS custom properties in `styles.css` `:root`; add new colors as tokens in both blocks.

## Training-content guardrails

- `docs/plan-review.md` overrides `docs/training-plan.md` where they conflict (e.g., no "anti-flame-out" protocol, lightheadedness = stop the set).
- The 2019 knee: keep step-up height controllable, pogo hops optional.
