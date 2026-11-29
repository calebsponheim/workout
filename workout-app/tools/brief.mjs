#!/usr/bin/env node
// Next-workout brief: merges Garmin metrics, logged workouts (D1) and the plan
// into one readiness summary with rule-based flags (docs/coaching-rules.md).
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
import {today, move, prescription, nextLift, makeSession, warmupFor, START, RACE} from "../public/plan.js";

const APP = fileURLToPath(new URL("..", import.meta.url));
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = name => {const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined;};
const MI = 1609.344;
const FEEL = {0:"very weak", 25:"weak", 50:"normal", 75:"strong", 100:"very strong"};
const notes = [];   // data-quality problems
const flags = [];   // {level: red|amber|info, text}

// ---------- Inputs ----------

if (flag("--sync")) {
  const run = spawnSync("python3", ["-I", join(ROOT, "scripts/garmin_sync.py"), "sync"], {encoding:"utf8"});
  if (run.status !== 0) notes.push(`Garmin sync failed, using the last import: ${(run.stderr || run.stdout).trim()}`);
}

function loadGarmin() {
  const path = join(ROOT, "metrics/garmin.json");
  if (!existsSync(path)) {notes.push("No Garmin data (metrics/garmin.json missing). Run scripts/garmin_sync.py sync."); return {days:{}, activities:{}};}
  return JSON.parse(readFileSync(path, "utf8"));
}

function loadWorkouts() {
  const target = flag("--local") ? ["--local", "--persist-to", join(homedir(), ".cache/workout-wrangler")] : ["--remote"];
  const run = spawnSync("npx", ["wrangler", "d1", "execute", "DB", ...target, "--json",
    "--command", "SELECT payload FROM workouts ORDER BY workout_date DESC LIMIT 120"], {cwd:APP, encoding:"utf8"});
  try {
    if (run.status !== 0) throw new Error();
    return JSON.parse(run.stdout)[0].results.map(row => JSON.parse(row.payload));
  } catch {
    const reason = /logged in|auth|token/i.test(run.stderr + run.stdout) ? "Wrangler is not authenticated (run `npx wrangler login` or set CLOUDFLARE_API_TOKEN)" : "the query failed";
    notes.push(`Logged workouts unavailable: ${reason}. Lift history and app targets below assume no history.`);
    return [];
  }
}

const garmin = loadGarmin();
const workouts = loadWorkouts();
const now = today();
const finishedToday = workouts.some(w => w.date === now);
const date = option("--date") ?? (prescription(now).exercises.length && !finishedToday ? now : nextLift(now) ?? now);

// ---------- Helpers ----------

const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const sd = xs => {const m = mean(xs); return xs.length > 1 ? Math.sqrt(mean(xs.map(x => (x - m) ** 2))) : null;};
const round = (x, d = 0) => x == null ? null : Math.round(x * 10 ** d) / 10 ** d;
const range = (end, days) => Array.from({length:days}, (_, i) => move(end, -i)).reverse();
const dayVals = (dates, field) => dates.map(d => garmin.days[d]?.[field]).filter(v => typeof v === "number");
const pace = mps => {if (!mps) return null; const s = MI / mps; return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}/mi`;};
const flag_ = (level, text) => flags.push({level, text});

// ---------- Recovery (Garmin) ----------

// Garmin files last night's sleep/HRV under the wake-up date, so anchor on the most
// recent day (≤ the brief date and ≤ today) that actually has overnight readings.
let yesterday = date < now ? date : now;
for (let i = 0; i < 7 && !garmin.days[yesterday]?.overnight_hrv_ms && !garmin.days[yesterday]?.sleep_seconds; i++) yesterday = move(yesterday, -1);
const recent3 = range(yesterday, 3), baseline = range(move(yesterday, -3), 28);
function metric(field, scale = 1) {
  const base = dayVals(baseline, field).map(v => v / scale);
  const last = garmin.days[yesterday]?.[field];
  return {last:typeof last === "number" ? round(last / scale, 1) : null,
    recent:round(mean(dayVals(recent3, field).map(v => v / scale)), 1), baseline:round(mean(base), 1), sd:round(sd(base), 1), n:base.length};
}
const hrv = metric("overnight_hrv_ms"), rhr = metric("resting_hr_bpm"), sleep = metric("sleep_seconds", 3600);
const statuses = range(yesterday, 3).map(d => garmin.days[d]?.hrv_status).filter(Boolean);
const strain = [];
if (hrv.recent != null && hrv.baseline != null && hrv.n >= 14 && hrv.recent < hrv.baseline - Math.max(hrv.sd ?? 0, hrv.baseline * .07)) strain.push(`HRV 3-day ${hrv.recent} ms vs ${hrv.baseline} baseline`);
if (rhr.recent != null && rhr.baseline != null && rhr.n >= 14 && rhr.recent >= rhr.baseline + 4) strain.push(`resting HR 3-day ${rhr.recent} vs ${rhr.baseline} baseline`);
if (sleep.recent != null && sleep.recent < 7) strain.push(`sleep 3-day ${sleep.recent} h`);
if (statuses.filter(s => /LOW|UNBALANCED|POOR/.test(s)).length >= 2) strain.push(`HRV status ${statuses.join(", ")}`);
if (strain.length >= 2) flag_("amber", `Recovery strain (${strain.join("; ")}). Yellow-light: lower-body lifts 3→2 sets, hold loads, squat→leg press if it doesn't feel right.`);
else if (strain.length === 1) flag_("info", `One recovery marker off: ${strain[0]}. Proceed as planned; watch warm-up feel.`);
if (sleep.last != null && sleep.last < 6 && !strain.some(s => s.startsWith("sleep"))) flag_("info", `Short sleep last night (${sleep.last} h). Fine to train; if warm-up sets feel heavy, hold loads rather than chase reps.`);
if (!dayVals(range(yesterday, 7), "weight_kg").length) notes.push("No weigh-ins in the last 7 days: check the Index scale is syncing to this Garmin account.");

// ---------- Running load (Garmin) ----------

const acts = Object.values(garmin.activities).filter(a => !a.multisport_parent);
const runsIn = dates => acts.filter(a => dates.includes(a.date) && (a.type === "running" || a.group === "running"));
const week = range(yesterday, 7), prior = range(move(yesterday, -7), 7);
const runs = runsIn(week), priorRuns = runsIn(prior);
const miles = rs => round(rs.reduce((s, a) => s + (a.distance_m || 0), 0) / MI, 1);
const zoneShare = rs => {const z = [0, 0, 0, 0, 0]; rs.forEach(a => (a.hr_zone_seconds || []).forEach((v, i) => z[i] += v)); const t = z.reduce((a, b) => a + b, 0); return t ? z.map(v => Math.round(v / t * 100)) : null;};
const easyRuns = runs.filter(a => ![4, 6].includes(new Date(a.date).getUTCDay()));   // not Thu quality / Sat long
const easyZones = zoneShare(easyRuns);
if (easyZones && easyZones[2] + easyZones[3] + easyZones[4] > 35) flag_("amber", `Easy runs ran hot: ${easyZones[2] + easyZones[3] + easyZones[4]}% of easy-run time in Z3+ (target ≲20%). Slow easy days down; protect Thursday quality and Saturday long run.`);
const m1 = miles(runs), m0 = miles(priorRuns);
if (m0 > 0 && m1 > m0 * 1.15 && m1 - m0 > 2) flag_("info", `Mileage up ${Math.round((m1 / m0 - 1) * 100)}% week over week (${m0} → ${m1} mi). Don't also add leg volume this week.`);
const rated = acts.filter(a => a.date >= move(yesterday, -9) && a.feel != null).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
if (rated.filter(a => a.feel <= 25).length >= 2) flag_("amber", `Felt weak in ${rated.filter(a => a.feel <= 25).length} of the last ${rated.length} rated sessions (Garmin feel). Treat as a recovery signal alongside sleep/HRV.`);

// ---------- Lifting (app) ----------

const finished = workouts.filter(w => w.finishedAt && w.date < date).sort((a, b) => b.date.localeCompare(a.date));
const session = makeSession(date, finished);
const plan = prescription(date);
const lastFor = id => {for (const w of finished) {const ex = w.exercises.find(e => e.id === id && e.sets.some(s => s.done)); if (ex) return {date:w.date, ex};} return null;};
const setsText = (ex) => ex.sets.filter(s => s.done).map(s => ex.unit === "lb" ? `${s.weight}×${s.reps}` : ex.unit === "seconds" ? `${s.reps}s` : `${s.reps}`).join(", ");
const lifts = session.exercises.map((ex, i) => {
  const last = lastFor(ex.id) ?? (ex.alternate ? lastFor(ex.alternate.id) : null);
  return {name:ex.name, prescription:`${ex.count} × ${ex.min === ex.max ? ex.min : `${ex.min}–${ex.max}`}${ex.perSide ? "/side" : ""}${ex.unit === "seconds" ? " s" : ""}`,
    planned_rir:plan.exercises[i].rir, app_target:ex.unit === "lb" ? (ex.targetWeight == null ? `set weight × ${ex.targetReps}` : `${ex.targetWeight} lb × ${ex.targetReps}`) : `${ex.targetReps}${ex.unit === "seconds" ? " s" : " reps"}`,
    last:last ? `${last.date} (${last.ex.name}): ${setsText(last.ex)}${last.ex.rir != null ? ` · RIR ${last.ex.rir}` : " · RIR not logged"}` : "none", legs:!!ex.legs};
});
for (const w of finished.slice(0, 3)) {
  const missing = w.exercises.filter(e => e.sets.some(s => s.done) && e.rir == null).map(e => e.name);
  if (missing.length) {flag_("info", `RIR missing on ${w.date} for ${missing.join(", ")}: the app holds progression for those lifts.`); break;}
}
const checkins = finished.filter(w => w.date >= move(date, -14) && w.checkin);
const dizzy = checkins.filter(w => w.checkin.dizzy === true);
if (dizzy.length) flag_("red", `Lightheadedness logged ${dizzy.map(w => w.date).join(", ")}. Per plan-review: no heavy compounds that provoke it until it's been evaluated; stop the set if it recurs. Not a load-adjustment problem.`);
const knee = checkins.find(w => w.checkin.knee && w.checkin.knee !== "none");
if (knee?.checkin.knee === "pain") flag_("red", `Knee pain logged ${knee.date}. Skip or regress loaded knee-dominant work (squat, split squat, step-up) today; note swelling/instability; persistent pain → get it assessed.`);
else if (knee) flag_("amber", `Knee niggle logged ${knee.date}. Keep leg work at the planned RIR or easier, controlled range, no load increase on knee-dominant lifts.`);
const strength = acts.filter(a => a.type === "strength_training" && a.date >= move(date, -14)).map(a => `${a.date} RPE ${a.rpe ?? "—"}${a.feel != null ? `, felt ${FEEL[a.feel] ?? a.feel}` : ""}`);

// ---------- Output ----------

const week_ = plan.week ?? null;
const out = {
  date, today:now, block:{start:START, race:RACE, week:week_, phase:plan.phase ?? null, days_to_race:Math.round((Date.parse(RACE) - Date.parse(date)) / 864e5)},
  session:{label:plan.label, focus:plan.focus, cardio:plan.cardio ?? null, warmup:warmupFor(date).map(w => w.name), lifts},
  recovery:{hrv_ms:hrv, resting_hr_bpm:rhr, sleep_h:sleep, hrv_status_3d:statuses},
  running:{last7_mi:m1, prior7_mi:m0, runs:runs.map(a => ({date:a.date, mi:round(a.distance_m / MI, 1), pace:pace(a.avg_speed_mps), gap:pace(a.grade_adjusted_speed_mps), avg_hr:a.avg_hr_bpm, te:a.te_label, rpe:a.rpe, feel:FEEL[a.feel] ?? null})), easy_run_zone_pct:easyZones},
  strength_sessions_garmin:strength, checkins:checkins.map(w => ({date:w.date, ...w.checkin})),
  flags, data_notes:notes, last_garmin_sync:garmin.last_sync_at ?? null,
};

if (flag("--json")) {console.log(JSON.stringify(out, null, 2)); process.exit(0);}

const f = v => v ?? "—";
const lines = [
  `# Brief for ${date} — ${plan.label}${week_ ? ` (week ${week_}, ${plan.phase})` : ""}`,
  `${plan.focus}${plan.cardio ? ` · also: ${plan.cardio}` : ""} · ${out.block.days_to_race} days to race`, "",
  "## Flags", ...(flags.length ? flags.map(x => `- **${x.level.toUpperCase()}** ${x.text}`) : ["- None. Proceed with the app's targets."]), "",
  `## Recovery (Garmin, night of ${yesterday} / 3-day / 28-day baseline)`,
  `- HRV ${f(hrv.last)} / ${f(hrv.recent)} / ${f(hrv.baseline)} ms (n=${hrv.n}) · status ${statuses.join(", ") || "—"}`,
  `- Resting HR ${f(rhr.last)} / ${f(rhr.recent)} / ${f(rhr.baseline)} bpm`,
  `- Sleep ${f(sleep.last)} / ${f(sleep.recent)} / ${f(sleep.baseline)} h`, "",
  `## Running (7 days: ${m1} mi, prior 7: ${m0} mi${easyZones ? ` · easy-run zones Z1–5 ${easyZones.join("/")}%` : ""})`,
  ...(runs.length ? out.running.runs.map(r => `- ${r.date} ${r.mi} mi @ ${f(r.pace)} (GAP ${f(r.gap)}) · HR ${f(r.avg_hr)} · ${f(r.te)} · RPE ${f(r.rpe)} · felt ${f(r.feel)}`) : ["- No runs recorded."]), "",
  "## Lifts (app target = what the app will pre-fill)",
  ...(lifts.length ? lifts.map(l => `- **${l.name}** ${l.prescription} @ ${l.planned_rir} RIR → app target ${l.app_target} · last: ${l.last}`) : ["- Not a lifting day."]),
  ...(strength.length ? ["", `Garmin strength sessions: ${strength.join("; ")}`] : []),
  ...(out.checkins.length ? ["", `Check-ins: ${out.checkins.map(c => `${c.date} knee ${f(c.knee)}${c.dizzy ? ", lightheaded" : ""}`).join("; ")}`] : []),
  ...(notes.length ? ["", "## Data gaps", ...notes.map(n => `- ${n}`)] : []),
  "", `Garmin last synced ${f(out.last_garmin_sync)}. Apply docs/coaching-rules.md to turn this into advice.`,
];
console.log(lines.join("\n"));
