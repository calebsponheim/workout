---
name: next-workout
description: Advise on the next strength workout using Garmin recovery/running data, the workout app's logged history and the plan. Use when asked what to do today/next session, whether to push or back off, how training is going, or to review recent workouts.
---

1. From the repo root run `node workout-app/tools/brief.mjs --sync` (add `--date YYYY-MM-DD` for a specific day). It needs network for Garmin and Wrangler auth (or `CLOUDFLARE_API_TOKEN`) for the app database; if either fails it says so under "Data gaps": report that rather than guessing.
2. Read `docs/coaching-rules.md` and apply it to the brief. RED flags override everything.
3. Answer in the output format from the rules: the decision first, then only the lift changes that differ from the app's targets, with the exact numbers to enter.
4. Don't edit the app or the plan to apply advice; the athlete enters target changes with **Edit** in the app.
