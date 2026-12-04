// Pure brief logic: (Garmin store, finished workouts, dates) -> brief object + markdown.
// No I/O here so the flag rules are unit-testable (test/brief.test.mjs).
import {move, prescription, makeSession, warmupFor, START, RACE, loadOf, totalWeight} from "../public/plan.js";

const MI = 1609.344;
export const FEEL = {0:"very weak", 25:"weak", 50:"normal", 75:"strong", 100:"very strong"};

const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const sd = xs => {const m = mean(xs); return xs.length > 1 ? Math.sqrt(mean(xs.map(x => (x - m) ** 2))) : null;};
const round = (x, d = 0) => x == null ? null : Math.round(x * 10 ** d) / 10 ** d;
const range = (end, days) => Array.from({length:days}, (_, i) => move(end, -i)).reverse();
const pace = mps => {if (!mps) return null; const s = MI / mps; return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}/mi`;};
const overnight = day => typeof day?.overnight_hrv_ms === "number" || typeof day?.sleep_seconds === "number";

/**
 * @param {object} p
 * @param {{days:object, activities:object, last_sync_at?:string}} p.garmin
 * @param {object[]} p.workouts  logged workouts (any order)
 * @param {string} p.date        brief date (YYYY-MM-DD)
 * @param {string} p.now         today (YYYY-MM-DD, New York)
 * @param {string[]} [p.notes]   data-quality notes gathered while loading inputs
 */
export function buildBrief({garmin, workouts, date, now, notes = []}) {
  notes = [...notes];
  const flags = [];
  const flag = (level, text) => flags.push({level, text});
  const days = garmin.days ?? {};

  // ---------- Recovery ----------
  // Garmin files last night's sleep/HRV under the wake-up date. Anchor on the latest
  // night at or before min(brief date, today) that has overnight data, and say if it's stale.
  const cap = date < now ? date : now;
  const anchor = Object.keys(days).filter(d => d <= cap && overnight(days[d])).sort().at(-1) ?? null;
  if (!anchor) notes.push("No overnight Garmin data (sleep/HRV) at or before this date: recovery can't be assessed.");
  else if (anchor < move(cap, -1)) notes.push(`Latest overnight Garmin data is from ${anchor}: recovery numbers are stale. Sync the watch and re-run with --sync.`);
  const end = anchor ?? cap;
  const recent3 = range(end, 3), baseline = range(move(end, -3), 28);
  const values = (dates, field) => dates.map(d => days[d]?.[field]).filter(v => typeof v === "number");
  const metric = (field, scale = 1) => {
    const base = values(baseline, field).map(v => v / scale);
    const last = anchor ? days[anchor][field] : undefined;
    // Raw statistics drive the flags; rounding is for display only (see `shown`).
    return {last:typeof last === "number" ? last / scale : null, recent:mean(values(recent3, field).map(v => v / scale)),
      baseline:mean(base), sd:sd(base), n:base.length};
  };
  const shown = m => ({last:round(m.last, 1), recent:round(m.recent, 1), baseline:round(m.baseline, 1), sd:round(m.sd, 1), n:m.n});
  const hrv = metric("overnight_hrv_ms"), rhr = metric("resting_hr_bpm"), sleep = metric("sleep_seconds", 3600);
  const statuses = anchor ? recent3.map(d => days[d]?.hrv_status).filter(Boolean) : [];
  const strain = [];
  if (hrv.recent != null && hrv.baseline != null && hrv.n >= 14 && hrv.recent < hrv.baseline - Math.max(hrv.sd ?? 0, hrv.baseline * .07)) strain.push(`HRV 3-day ${round(hrv.recent, 1)} ms vs ${round(hrv.baseline, 1)} baseline`);
  if (rhr.recent != null && rhr.baseline != null && rhr.n >= 14 && rhr.recent >= rhr.baseline + 4) strain.push(`resting HR 3-day ${round(rhr.recent, 1)} vs ${round(rhr.baseline, 1)} baseline`);
  if (sleep.recent != null && sleep.recent < 7) strain.push(`sleep 3-day ${round(sleep.recent, 1)} h`);
  if (statuses.filter(s => /LOW|UNBALANCED|POOR/.test(s)).length >= 2) strain.push(`HRV status ${statuses.join(", ")}`);
  if (strain.length >= 2) flag("amber", `Recovery strain (${strain.join("; ")}). Yellow-light: lower-body lifts 3→2 sets, hold loads, squat→leg press if it doesn't feel right.`);
  else if (strain.length === 1) flag("info", `One recovery marker off: ${strain[0]}. Proceed as planned; watch warm-up feel.`);
  if (sleep.last != null && sleep.last < 6 && !strain.some(s => s.startsWith("sleep"))) flag("info", `Short sleep last night (${round(sleep.last, 1)} h). Fine to train; if warm-up sets feel heavy, hold loads rather than chase reps.`);
  // Per-metric coverage: a missing metric must be reported, never silently skip its check.
  // HRV and resting HR are judged against the baseline; sleep uses an absolute 7 h line.
  if (anchor) for (const [label, m, field, needsBaseline] of [["HRV", hrv, "overnight_hrv_ms", true], ["Resting HR", rhr, "resting_hr_bpm", true], ["Sleep", sleep, "sleep_seconds", false]]) {
    const recentN = values(recent3, field).length;
    if (!recentN) notes.push(`${label}: no readings in the last 3 nights, so its recovery check is off.`);
    else if (needsBaseline && m.n < 14) notes.push(`${label}: only ${m.n} baseline days (need 14), so its recovery check is off.`);
    else if (recentN < 3) notes.push(`${label}: 3-day value uses ${recentN} of 3 nights.`);
  }
  if (!values(range(end, 7), "weight_kg").length) notes.push("No weigh-ins in the last 7 days: check the Index scale is syncing to this Garmin account.");

  // ---------- Running load ----------
  // Only activities strictly before the brief date (and not after today) count.
  const acts = Object.values(garmin.activities ?? {}).filter(a => !a.multisport_parent && a.date < date && a.date <= now);
  const runsIn = dates => acts.filter(a => dates.includes(a.date) && (a.type === "running" || a.group === "running"));
  // Running windows end the day before the brief date (capped at today), independent of
  // when overnight data stops, so seven full eligible days always count.
  const runEnd = move(date, -1) < now ? move(date, -1) : now;
  const week = range(runEnd, 7), prior = range(move(runEnd, -7), 7);
  const runs = runsIn(week), priorRuns = runsIn(prior);
  const meters = rs => rs.reduce((s, a) => s + (a.distance_m || 0), 0);
  const miles = rs => round(meters(rs) / MI, 1);   // display only; compare raw meters
  // Zone shares as raw fractions; the threshold compares the raw Z3+ fraction.
  const zoneShare = rs => {const z = [0, 0, 0, 0, 0]; rs.forEach(a => (a.hr_zone_seconds || []).forEach((v, i) => z[i] += v)); const t = z.reduce((a, b) => a + b, 0); return t ? z.map(v => v / t) : null;};
  const easyShare = zoneShare(runs.filter(a => ![4, 6].includes(new Date(a.date).getUTCDay())));   // not Thu quality / Sat long
  const easyZones = easyShare && easyShare.map(v => Math.round(v * 100));   // display
  const hot = easyShare && easyShare[2] + easyShare[3] + easyShare[4];
  if (hot > .35) flag("amber", `Easy runs ran hot: ${Math.round(hot * 100)}% of easy-run time in Z3+ (target ≲20%). Slow easy days down; protect Thursday quality and Saturday long run.`);
  const m1 = miles(runs), m0 = miles(priorRuns);
  const d1 = meters(runs), d0 = meters(priorRuns);
  if (d0 > 0 && d1 > d0 * 1.15) flag("info", `Mileage up ${Math.round((d1 / d0 - 1) * 100)}% week over week (${m0} → ${m1} mi). No added leg volume and no leg-load increases this week.`);
  const rated = acts.filter(a => a.date >= move(date, -10) && a.feel != null).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  const weak = rated.filter(a => a.feel <= 25).length;
  if (weak >= 2) flag("amber", `Felt weak in ${weak} of the last ${rated.length} rated sessions (Garmin feel). Treat as a recovery signal alongside sleep/HRV.`);

  // ---------- Lifting ----------
  const finished = workouts.filter(w => w.finishedAt && w.date < date).sort((a, b) => b.date.localeCompare(a.date));
  const plan = prescription(date);
  const session = makeSession(date, finished);
  const lastFor = id => {for (const w of finished) {const ex = w.exercises.find(e => e.id === id && e.sets.some(s => s.done)); if (ex) return {date:w.date, ex};} return null;};
  // Stored weights: barbell = total incl. bar, dumbbell = per dumbbell (see plan.js LOADS).
  const lb = (ex, w) => {const t = totalWeight(ex, w); return t === null || t === w ? `${w}` : `${w} (${t} total)`;};
  const setsText = ex => ex.sets.filter(s => s.done).map(s => ex.unit === "lb" ? `${lb(ex, s.weight)}×${s.reps}` : ex.unit === "seconds" ? `${s.reps}s` : `${s.reps}`).join(", ");
  const lifts = session.exercises.map((ex, i) => {
    const last = lastFor(ex.id) ?? (ex.alternate ? lastFor(ex.alternate.id) : null);
    return {name:ex.name, prescription:`${ex.count} × ${ex.min === ex.max ? ex.min : `${ex.min}–${ex.max}`}${ex.perSide ? "/side" : ""}${ex.unit === "seconds" ? " s" : ""}`,
      planned_rir:plan.exercises[i].rir,   // session ex.rir is the *logged* RIR (null here)
      app_target:ex.unit === "lb" ? (ex.targetWeight == null ? `set weight × ${ex.targetReps}` : `${ex.targetWeight} lb${loadOf(ex) === "pair" ? " per dumbbell" : loadOf(ex) === "barbell" ? " total incl. bar" : ""} × ${ex.targetReps}`) : `${ex.targetReps}${ex.unit === "seconds" ? " s" : " reps"}`,
      last:last ? `${last.date} (${last.ex.name}): ${setsText(last.ex)}${last.ex.rir != null ? ` · RIR ${last.ex.rir}` : " · RIR not logged"}` : "none", legs:!!ex.legs};
  });
  for (const w of finished.slice(0, 3)) {
    const missing = w.exercises.filter(e => e.unit !== "seconds" && e.sets.some(s => s.done) && e.rir == null).map(e => e.name);
    if (missing.length) {flag("info", `RIR missing on ${w.date} for ${missing.join(", ")}: the app holds progression for those lifts.`); break;}
  }
  // Safety: scan the whole 14-day window; the most severe entry wins regardless of order.
  const checkins = finished.filter(w => w.date >= move(date, -14) && w.checkin);
  const dizzy = checkins.filter(w => w.checkin.dizzy === true);
  if (dizzy.length) flag("red", `Lightheadedness logged ${dizzy.map(w => w.date).join(", ")}. Per plan-review: no heavy compounds that provoke it until it's been evaluated; stop the set if it recurs. Not a load-adjustment problem.`);
  const pain = checkins.filter(w => w.checkin.knee === "pain");
  const niggle = checkins.find(w => w.checkin.knee === "niggle");
  if (pain.length) flag("red", `Knee pain logged ${pain.map(w => w.date).join(", ")}. Skip or regress loaded knee-dominant work (squat, split squat, step-up) today; note swelling/instability; persistent pain → get it assessed.`);
  else if (niggle) flag("amber", `Knee niggle logged ${niggle.date}. Keep leg work at the planned RIR or easier, controlled range, no load increase on knee-dominant lifts.`);
  const strength = acts.filter(a => a.type === "strength_training" && a.date >= move(date, -14)).map(a => `${a.date} RPE ${a.rpe ?? "—"}${a.feel != null ? `, felt ${FEEL[a.feel] ?? a.feel}` : ""}`);
  flags.sort((a, b) => ["red", "amber", "info"].indexOf(a.level) - ["red", "amber", "info"].indexOf(b.level));

  return {
    date, today:now, block:{start:START, race:RACE, week:plan.week ?? null, phase:plan.phase ?? null, days_to_race:Math.round((Date.parse(RACE) - Date.parse(date)) / 864e5)},
    session:{label:plan.label, focus:plan.focus, cardio:plan.cardio ?? null, warmup:warmupFor(date).map(w => w.name), lifts},
    recovery:{night:anchor, hrv_ms:shown(hrv), resting_hr_bpm:shown(rhr), sleep_h:shown(sleep), hrv_status_3d:statuses},
    running:{last7_mi:m1, prior7_mi:m0, runs:runs.map(a => ({date:a.date, mi:round(a.distance_m / MI, 1), pace:pace(a.avg_speed_mps), gap:pace(a.grade_adjusted_speed_mps), avg_hr:a.avg_hr_bpm, te:a.te_label, rpe:a.rpe, feel:FEEL[a.feel] ?? null})), easy_run_zone_pct:easyZones},
    strength_sessions_garmin:strength, checkins:checkins.map(w => ({date:w.date, ...w.checkin})),
    flags, data_notes:notes, last_garmin_sync:garmin.last_sync_at ?? null,
  };
}

export function renderBrief(out) {
  const f = v => v ?? "—";
  const {hrv_ms:hrv, resting_hr_bpm:rhr, sleep_h:sleep} = out.recovery;
  const s = out.session, r = out.running;
  return [
    `# Brief for ${out.date} — ${s.label}${out.block.week ? ` (week ${out.block.week}, ${out.block.phase})` : ""}`,
    `${s.focus}${s.cardio ? ` · also: ${s.cardio}` : ""} · ${out.block.days_to_race} days to race`, "",
    "## Flags", ...(out.flags.length ? out.flags.map(x => `- **${x.level.toUpperCase()}** ${x.text}`) : ["- None. Proceed with the app's targets."]), "",
    `## Recovery (Garmin, night of ${f(out.recovery.night)} / 3-day / 28-day baseline)`,
    `- HRV ${f(hrv.last)} / ${f(hrv.recent)} / ${f(hrv.baseline)} ms (n=${hrv.n}) · status ${out.recovery.hrv_status_3d.join(", ") || "—"}`,
    `- Resting HR ${f(rhr.last)} / ${f(rhr.recent)} / ${f(rhr.baseline)} bpm`,
    `- Sleep ${f(sleep.last)} / ${f(sleep.recent)} / ${f(sleep.baseline)} h`, "",
    `## Running (7 days: ${r.last7_mi} mi, prior 7: ${r.prior7_mi} mi${r.easy_run_zone_pct ? ` · easy-run zones Z1–5 ${r.easy_run_zone_pct.join("/")}%` : ""})`,
    ...(r.runs.length ? r.runs.map(x => `- ${x.date} ${x.mi} mi @ ${f(x.pace)} (GAP ${f(x.gap)}) · HR ${f(x.avg_hr)} · ${f(x.te)} · RPE ${f(x.rpe)} · felt ${f(x.feel)}`) : ["- No runs recorded."]), "",
    "## Lifts (app target = what the app will pre-fill)",
    ...(s.lifts.length ? s.lifts.map(l => `- **${l.name}** ${l.prescription}${l.planned_rir == null ? " (timed hold, no RIR)" : ` @ ${l.planned_rir} RIR`} → app target ${l.app_target} · last: ${l.last}`) : ["- Not a lifting day."]),
    ...(out.strength_sessions_garmin.length ? ["", `Garmin strength sessions: ${out.strength_sessions_garmin.join("; ")}`] : []),
    ...(out.checkins.length ? ["", `Check-ins: ${out.checkins.map(c => `${c.date} knee ${f(c.knee)}${c.dizzy ? ", lightheaded" : ""}`).join("; ")}`] : []),
    ...(out.data_notes.length ? ["", "## Data gaps", ...out.data_notes.map(n => `- ${n}`)] : []),
    "", `Garmin last synced ${f(out.last_garmin_sync)}. Apply docs/coaching-rules.md to turn this into advice.`,
  ].join("\n");
}
