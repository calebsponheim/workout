#!/usr/bin/env python3
"""Pull workout metrics from the official Garmin Connect Personal API."""

import argparse
from datetime import date, datetime, timedelta
import fcntl
from getpass import getpass
import json
import math
import os
from pathlib import Path
from statistics import mean
import sys
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "metrics" / "garmin.json"
KEY = Path.home() / ".config" / "workout-garmin" / "personal-api-key"
BASE = "https://personal.connectapi.garmin.com"
TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token"
TIMEZONE = ZoneInfo("America/New_York")
DAY = timedelta(days=1)


class SyncError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Garmin:
    def __init__(self, key):
        self.opener = build_opener(NoRedirect())
        self.token = self.request(TOKEN_PATH, f"ApiKey {key}", method="POST").decode().strip()
        if not self.token or any(character.isspace() for character in self.token):
            raise SyncError("Garmin returned an invalid access token.")

    def request(self, path, authorization, params=None, method="GET"):
        url = BASE + path
        if params:
            url += "?" + urlencode(params)
        request = Request(url, headers={"Authorization": authorization, "Accept": "*/*"}, method=method)
        try:
            with self.opener.open(request, timeout=30) as response:
                return response.read()
        except HTTPError as exc:
            if exc.code in (401, 403):
                raise SyncError(f"Garmin denied access (HTTP {exc.code}). Check the Personal API key and its expiry.") from None
            if exc.code == 429:
                raise SyncError("Garmin rate-limited the import. Retry later.") from None
            raise SyncError(f"Garmin returned HTTP {exc.code} for {path}.") from None
        except (URLError, TimeoutError):
            raise SyncError("Could not reach Garmin. Check network access and retry.") from None

    def get(self, path, **params):
        payload = self.request(path, f"Bearer {self.token}", params)
        return json.loads(payload) if payload else None


def atomic_write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as out:
            temporary = Path(out.name)
            out.write(content)
            out.flush()
            os.fsync(out.fileno())
        temporary.replace(path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def save_key():
    if not sys.stdin.isatty():
        raise SyncError("Run the setup command in your terminal to enter the key privately.")
    key = getpass("Garmin Personal API key: ").strip()
    if not key or any(character.isspace() for character in key):
        raise SyncError("Enter the single key generated in Garmin Connect.")
    Garmin(key)  # Verify before replacing any locally stored key.
    atomic_write(KEY, key + "\n")
    print("Saved Garmin key locally. Run the sync command to import metrics.")


def load_store(path):
    if not path.exists():
        return {"version": 1, "days": {}, "activities": {}}
    store = json.loads(path.read_text(encoding="utf-8"))
    if store.get("version") != 1:
        raise SyncError("Unsupported metrics file version.")
    return store


def dates(start, end):
    return (start + offset * DAY for offset in range((end - start).days + 1))


def rows(payload, field=None):
    if field and isinstance(payload, dict):
        payload = payload[field]
    if payload is None:
        return []
    if not isinstance(payload, list) or not all(isinstance(item, dict) for item in payload):
        raise SyncError("Garmin returned an unexpected response shape.")
    return payload


def positive(value):
    return value if type(value) in (int, float) and math.isfinite(value) and value > 0 else None


def get_days(garmin, start, end):
    first, last = start.isoformat(), end.isoformat()
    params = {"startDate": first, "endDate": last}
    days = {day.isoformat(): {} for day in dates(start, end)}
    sleep = garmin.get("/sleep-service/sleep/dailySleepSummariesByDate", **params)
    summary = garmin.get("/usersummary-service/v2/dailysummaries", **params)
    hrv = garmin.get(f"/hrv-service/hrv/daily/{first}/{last}")
    weight = garmin.get(f"/weight-service/weight/all/{first}/{last}")
    for item in rows(sleep):
        if item["calendarDate"] in days:
            days[item["calendarDate"]]["sleep_seconds"] = positive(item.get("sleepTimeSeconds"))
    for item in rows(summary, "data"):
        if item["calendarDate"] in days and item.get("source", "garmin").lower() == "garmin":
            days[item["calendarDate"]]["resting_hr_bpm"] = positive((item.get("heartRate") or {}).get("restingValue"))
    for item in rows(hrv, "hrvSummaries"):
        if item["calendarDate"] in days:
            days[item["calendarDate"]].update(
                overnight_hrv_ms=positive(item.get("lastNightAvg")),
                hrv_7day_ms=positive(item.get("weeklyAvg")),
                hrv_status=item.get("status"),
            )
    # Use the earliest weigh-in on each local date to match the morning protocol.
    for item in sorted(rows(weight), key=lambda entry: entry.get("timestampGMT") or entry.get("date") or 0):
        day = days.get(item["calendarDate"])
        if day is not None and "weight_kg" not in day and positive(item.get("weight")):
            # Garmin's weight service reports grams.
            day.update(weight_kg=item["weight"] / 1000, body_fat_pct=positive(item.get("bodyFat")))
    return days


def activity_group(activity_type, parents):
    group = activity_type
    visited = set()
    while parents.get(group) and group not in visited:
        visited.add(group)
        group = parents[group]
    return group


def get_activities(garmin, start, end, parents):
    activities = {}
    offset = 0
    while True:
        page = rows(garmin.get(
            "/activitylist-service/activities/search/activities",
            start=offset, limit=100, startDate=start.isoformat(), endDate=end.isoformat(),
        ))
        if not page:
            return activities
        for item in page:
            local_start = item["startTimeLocal"]
            day = date.fromisoformat(local_start[:10])
            if start <= day <= end:
                kind = item["activityType"]["typeKey"]
                activities[str(item["activityId"])] = {
                    "date": day.isoformat(),
                    "type": kind,
                    "group": activity_group(kind, parents),
                    "multisport_parent": bool(item.get("isParent") or item.get("parent")),
                    "distance_m": item.get("distance"),
                    "duration_seconds": item.get("duration"),
                    "avg_hr_bpm": positive(item.get("averageHR")),
                    "active_sets": item.get("activeSets"),
                    "total_reps": item.get("totalReps"),
                    "max_hr_bpm": positive(item.get("maxHR")),
                    "avg_speed_mps": positive(item.get("averageSpeed")),
                    "grade_adjusted_speed_mps": positive(item.get("avgGradeAdjustedSpeed")),
                    "cadence_spm": positive(item.get("averageRunningCadenceInStepsPerMinute")),
                    "elevation_gain_m": item.get("elevationGain"),
                    "training_load": positive(item.get("activityTrainingLoad")),
                    "aerobic_te": item.get("aerobicTrainingEffect"),
                    "anaerobic_te": item.get("anaerobicTrainingEffect"),
                    "te_label": item.get("trainingEffectLabel"),
                    "hr_zone_seconds": [item.get(f"hrTimeInZone_{zone}") or 0 for zone in range(1, 6)],
                }
        offset += len(page)
        if offset > 5000:
            raise SyncError("Garmin activity pagination did not finish.")


def scale_rating(value):
    """Garmin stores RPE and feel on a 0–100 scale in steps of 10/25; return 0–10."""
    return round(value / 10, 1) if type(value) in (int, float) and math.isfinite(value) and 0 <= value <= 100 else None


def add_ratings(garmin, activities):
    """Self-rated effort (RPE) and feel live only on the per-activity detail endpoint."""
    for activity_id, record in activities.items():
        if record["multisport_parent"]:
            continue
        summary = (garmin.get(f"/activity-service/activity/{activity_id}") or {}).get("summaryDTO") or {}
        record["rpe"] = scale_rating(summary.get("directWorkoutRpe"))
        feel = summary.get("directWorkoutFeel")
        record["feel"] = feel if type(feel) in (int, float) and 0 <= feel <= 100 else None


def sync(garmin, store, start, end):
    types = rows(garmin.get("/activity-service/activity/activityTypes/simple"))
    if not types:
        raise SyncError("Garmin returned no activity types.")
    parents = {item["key"]: item.get("parent") for item in types}
    first, last = start.isoformat(), end.isoformat()
    activities = {key: record for key, record in store["activities"].items() if not first <= record["date"] <= last}
    for offset in range(0, (end - start).days + 1, 28):
        chunk_start = start + offset * DAY
        chunk_end = min(chunk_start + 27 * DAY, end)
        store["days"].update(get_days(garmin, chunk_start, chunk_end))
        fetched = get_activities(garmin, chunk_start, chunk_end, parents)
        add_ratings(garmin, fetched)
        activities.update(fetched)
    store["activities"] = activities
    store["last_sync_at"] = datetime.now(TIMEZONE).isoformat(timespec="seconds")


def weekly_report(store, end):
    start = end - 6 * DAY
    week = [day.isoformat() for day in dates(start, end)]
    days = [store["days"][day] for day in week if day in store["days"]]
    activities = [item for item in store["activities"].values() if item["date"] in week and not item["multisport_parent"]]
    runs = [item for item in activities if "running" in (item["type"], item["group"])]
    distances = [item["distance_m"] for item in runs if item["distance_m"] is not None]
    strength = sum(item["type"] == "strength_training" for item in activities)
    rated = [f"{item['date'][5:]} {item['type'].replace('_', ' ')} {item['rpe']:g}" for item in sorted(activities, key=lambda a: a["date"]) if item.get("rpe") is not None]

    def average(field, divisor, unit):
        values = [item[field] for item in days if item.get(field) is not None]
        return f"{mean(values) / divisor:.1f} {unit} ({len(values)}/7 days)" if values else "— (0/7 days)"

    qualifier = " recorded" if len(distances) != len(runs) or len(days) < 7 else ""
    miles = f"{sum(distances) / 1609.344:.1f} mi{qualifier}" if days else "—"
    longest = f"{max(distances) / 1609.344:.1f} mi" if distances else "—"
    run_summary = f"{miles}, {len(runs)} logged runs, longest recorded {longest}" if days else "—"
    strength_summary = str(strength) if days else "—"
    statuses = ", ".join(f"{day[5:]} {store['days'][day]['hrv_status']}" for day in week if store["days"].get(day, {}).get("hrv_status"))
    return "\n".join([
        f"# Garmin week ending {end}", "", f"- Synced dates in this week — {len(days)}/7",
        f"- Running — {run_summary}",
        f"- Strength sessions logged — {strength_summary}",
        f"- Self-rated effort (RPE 0–10) — {', '.join(rated) or '—'}",
        f"- Sleep — {average('sleep_seconds', 3600, 'h')}",
        f"- Overnight HRV — {average('overnight_hrv_ms', 1, 'ms')}",
        f"- HRV status — {statuses or '—'}",
        f"- Resting HR — {average('resting_hr_bpm', 1, 'bpm')}",
        f"- Weight — {average('weight_kg', 0.45359237, 'lb')}",
        "", "Source — Garmin Connect Personal API.", "",
    ])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("setup", help="verify and save your Personal API key outside Dropbox")
    pull = commands.add_parser("sync", help="refresh the local Garmin metrics and weekly report")
    pull.add_argument("--start", type=date.fromisoformat, help="first date to backfill, YYYY-MM-DD")
    report = commands.add_parser("report", help="print a seven-day summary from local metrics")
    report.add_argument("--end", type=date.fromisoformat, help="last date of report, YYYY-MM-DD")
    args = parser.parse_args()
    today = datetime.now(TIMEZONE).date()
    last_sunday = today - (today.weekday() + 1) * DAY
    try:
        if args.command == "setup":
            save_key()
        elif args.command == "report":
            print(weekly_report(load_store(DATA), args.end or last_sunday), end="")
        else:
            if args.start and args.start > today:
                raise SyncError("The start date must be today or earlier.")
            if not KEY.is_file():
                raise SyncError("Garmin key missing. Run the setup command in your terminal first.")
            if KEY.resolve().is_relative_to(ROOT) or KEY.stat().st_mode & 0o077:
                raise SyncError("Store the Garmin key outside this folder with permissions 0600.")
            key = KEY.read_text(encoding="utf-8").strip()
            if not key or any(character.isspace() for character in key):
                raise SyncError("Invalid local Garmin key. Run setup again.")
            with DATA.with_suffix(".lock").open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                store = load_store(DATA)
                start = args.start or today - 13 * DAY
                if not args.start and store["days"]:
                    start = min(start, date.fromisoformat(max(store["days"])) + DAY)
                sync(Garmin(key), store, start, today)
                atomic_write(DATA, json.dumps(store, indent=2, sort_keys=True, allow_nan=False) + "\n")
                atomic_write(DATA.with_name("weekly.md"), weekly_report(store, last_sunday))
            print(f"Synced Garmin metrics from {start} through {today}.")
    except BlockingIOError:
        parser.exit(1, "Another Garmin sync is already running.\n")
    except SyncError as exc:
        parser.exit(1, f"{exc}\n")
    except (KeyError, ValueError, TypeError, AttributeError, OSError) as exc:
        parser.exit(1, f"Garmin sync could not process the response or local file ({type(exc).__name__}).\n")


if __name__ == "__main__":
    main()
