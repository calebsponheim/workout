#!/usr/bin/env node
// Next-workout brief CLI: loads Garmin metrics and logged workouts (D1), then
// prints the readiness brief from brief-core.mjs. Rules: docs/coaching-rules.md.
//
//   node workout-app/tools/brief.mjs [--sync] [--date YYYY-MM-DD] [--local] [--json]
//
// --sync   refresh Garmin first (needs network + the saved Personal API key)
// --date   brief for this date instead of the next lifting day
// --local  read workouts from the local dev database instead of production
// --json   machine-readable output
import {spawnSync} from "node:child_process";
import {readFileSync, existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {homedir} from "node:os";
import {join} from "node:path";
import {today, prescription, nextLift} from "../public/plan.js";
import {buildBrief, renderBrief} from "./brief-core.mjs";

const APP = fileURLToPath(new URL("..", import.meta.url));
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = name => {const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined;};
const notes = [];

const date = option("--date");
if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {console.error("--date must be YYYY-MM-DD"); process.exit(2);}

if (flag("--sync")) {
  const run = spawnSync("python3", ["-I", join(ROOT, "scripts/garmin_sync.py"), "sync"], {encoding:"utf8"});
  if (run.status !== 0) notes.push(`Garmin sync failed, using the last import: ${(run.stderr || run.stdout || "no output").trim()}`);
}

function loadGarmin() {
  const path = join(ROOT, "metrics/garmin.json");
  if (!existsSync(path)) {notes.push("No Garmin data (metrics/garmin.json missing). Run scripts/garmin_sync.py sync."); return {days:{}, activities:{}};}
  try {return JSON.parse(readFileSync(path, "utf8"));}
  catch {notes.push("metrics/garmin.json is unreadable. Re-run scripts/garmin_sync.py sync."); return {days:{}, activities:{}};}
}

function loadWorkouts() {
  const target = flag("--local") ? ["--local", "--persist-to", join(homedir(), ".cache/workout-wrangler")] : ["--remote"];
  // Fixed argv (no shell), so nothing user-supplied reaches a command line.
  const run = spawnSync("npx", ["wrangler", "d1", "execute", "DB", ...target, "--json",
    "--command", "SELECT payload FROM workouts ORDER BY workout_date DESC LIMIT 120"], {cwd:APP, encoding:"utf8"});
  try {
    if (run.status !== 0) throw new Error();
    return JSON.parse(run.stdout)[0].results.map(row => JSON.parse(row.payload));
  } catch {
    const reason = /logged in|auth|token/i.test(`${run.stderr}${run.stdout}`) ? "Wrangler is not authenticated (run `npx wrangler login` or set CLOUDFLARE_API_TOKEN)" : "the query failed";
    notes.push(`Logged workouts unavailable: ${reason}. Lift history, check-ins and app targets below assume no history.`);
    return [];
  }
}

const garmin = loadGarmin();
const workouts = loadWorkouts();
const now = today();
const finishedToday = workouts.some(w => w.date === now && w.finishedAt);
const briefDate = date ?? (prescription(now).exercises.length && !finishedToday ? now : nextLift(now) ?? now);
const out = buildBrief({garmin, workouts, date:briefDate, now, notes});
console.log(flag("--json") ? JSON.stringify(out, null, 2) : renderBrief(out));
