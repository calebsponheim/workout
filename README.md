# Half-marathon and strength training

- [Training plan](docs/training-plan.md) — copy of the supplied source plan.
- [Plan review](docs/plan-review.md) — recommended changes and questions to resolve before setting training targets.
- [Weekly log](docs/weekly-log.md) — lift details, effort, knee symptoms, fueling and other observations that need your input.
- [AGENTS.md](AGENTS.md) — repo layout and rules for coding agents.
- [Garmin metrics](metrics/README.md) — location of the generated metrics and weekly summary.

## Connect Garmin once

1. In Garmin Connect Web, open **Settings → Personal API Key**, create a key, review the terms, and choose an expiry. Make sure the watch and the Index scale are both syncing to this Garmin Connect account. [Garmin key settings](https://connect.garmin.com/app/settings/personalApiToken) · [Garmin’s setup instructions](https://support.garmin.com/en-US/?faq=HfTwLfw1Gn2A7WS1GdAMH8)
2. In a Terminal opened in this folder, run the commands below. Paste the key into the hidden prompt. Python 3.10 or later is required. The script uses Python’s standard library.

   ```sh
   python3 scripts/garmin_sync.py setup
   python3 scripts/garmin_sync.py sync --start 2026-10-19
   ```

The backfill date covers about six weeks before the plan starts on November 30. The key is verified and saved with owner-only permissions at `~/.config/workout-garmin/personal-api-key`, outside Dropbox. A short-lived bearer token is requested for each sync and held in memory. To replace an expired or revoked key, generate another in Garmin Connect and rerun `setup`. [Garmin Personal API authentication](https://developer.garmin.com/gc-developer-program/personal/personal-faq/)

## Daily or weekly sync

Run `python3 scripts/garmin_sync.py sync` daily or weekly. The same command works for either cadence. Monday morning after the devices sync to Garmin Connect is the suggested weekly run. Future runs refresh the latest 14 calendar dates and pick up any missed interval after the newest imported date. `--start YYYY-MM-DD` backfills or refreshes an earlier interval. A failed Garmin request leaves the existing dataset in place. Use one Mac as the writer to the Dropbox copy.

The sync writes `metrics/garmin.json` and refreshes `metrics/weekly.md` for the most recent completed Monday–Sunday week. To display another seven-day period, run `python3 scripts/garmin_sync.py report --end YYYY-MM-DD`. Dates use New York time for scheduling and Garmin’s local dates for measurements and activity starts. Weekly averages use available measurements and show the sample count. The weight average uses the earliest valid weigh-in each day, in pounds in the report. The JSON keeps weight in kg and activity distance in meters.

Imported data includes activity type, distance, time, average HR, Garmin’s strength session totals when available, sleep duration, overnight HRV and status, resting HR as reported in Garmin’s daily summary, weight, and available scale body-fat readings. Garmin’s official Personal API does not expose Training Readiness. Use the weekly log for that score and for corrected per-set reps and loads, reps in reserve, session effort, symptoms and fueling. Route coordinates and Garmin credentials are excluded from the dataset. The generated health metrics and any notes you add to the log are in this Dropbox folder and inherit its sharing settings. [Garmin Personal API endpoints](https://developer.garmin.com/gc-developer-program/personal/swagger-docs/)

A local Codex agent on the Mac that holds the key can run `python3 scripts/garmin_sync.py sync` from this folder. The command needs outbound HTTPS to Garmin, so a restricted session may require network approval. The agent can run the command without reading or printing the key in its output. `python3 scripts/garmin_sync.py report` works from the existing local dataset without network access. The first live import succeeded on November 29, 2026. Run the sync on demand until you set a recurring schedule.

## Phone workout app

[Open Workout](https://workout.calebsponheim.com) to see the day’s plan, log sets, or review completed workouts on desktop. See the [app README](workout-app/README.md) for iPhone installation, offline sync and development.
