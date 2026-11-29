import test from "node:test";
import assert from "node:assert/strict";
import {buildBrief} from "../tools/brief-core.mjs";
import {move} from "../public/plan.js";
import {finishedWorkout} from "./helpers.mjs";

const nights = (end, n, fields = {overnight_hrv_ms:55, resting_hr_bpm:54, sleep_seconds:7.6 * 3600}) =>
  Object.fromEntries(Array.from({length:n}, (_, i) => [move(end, -i), {...fields}]));
const garmin = (days = nights("2026-12-03", 40), activities = {}) => ({days, activities});
const levels = out => out.flags.map(f => f.level);

test("an earlier knee-pain check-in is not hidden by a later niggle", () => {
  const workouts = [
    finishedWorkout("2026-11-30", {checkin:{knee:"pain", dizzy:false}}),
    finishedWorkout("2026-12-02", {id:crypto.randomUUID(), checkin:{knee:"niggle", dizzy:false}}),
  ];
  const out = buildBrief({garmin:garmin(), workouts, date:"2026-12-04", now:"2026-12-04"});
  assert.ok(out.flags.some(f => f.level === "red" && /Knee pain/.test(f.text)), JSON.stringify(out.flags));
});

test("lightheadedness is always a RED flag", () => {
  const out = buildBrief({garmin:garmin(), workouts:[finishedWorkout("2026-11-30", {checkin:{knee:null, dizzy:true}})], date:"2026-12-02", now:"2026-12-02"});
  assert.equal(levels(out)[0], "red");
});

test("Garmin ratings after the brief date don't displace earlier weak sessions", () => {
  const act = (date, feel) => ({date, type:"running", group:"running", feel, distance_m:5000, multisport_parent:false});
  const activities = {a:act("2026-11-25", 25), b:act("2026-11-26", 25),
    c:act("2026-11-28", 75), d:act("2026-11-29", 75), e:act("2026-11-30", 75), f:act("2026-12-01", 75)};
  const out = buildBrief({garmin:garmin(nights("2026-12-03", 40), activities), workouts:[], date:"2026-11-27", now:"2026-12-03"});
  assert.ok(out.flags.some(f => /Felt weak/.test(f.text)), JSON.stringify(out.flags));
});

test("stale recovery data is reported, not silently blank", () => {
  const out = buildBrief({garmin:garmin(nights("2026-11-20", 40)), workouts:[], date:"2026-12-02", now:"2026-12-02"});
  assert.equal(out.recovery.night, "2026-11-20");
  assert.ok(out.data_notes.some(n => /stale/.test(n)));
});

test("no overnight data at all is reported", () => {
  const out = buildBrief({garmin:{days:{}, activities:{}}, workouts:[], date:"2026-12-02", now:"2026-12-02"});
  assert.ok(out.data_notes.some(n => /No overnight Garmin data/.test(n)));
});

test("planned RIR comes from the plan, not the (null) logged RIR", () => {
  const out = buildBrief({garmin:garmin(), workouts:[], date:"2026-11-30", now:"2026-11-30"});
  assert.equal(out.session.lifts[0].planned_rir, 3);
});

test("recovery strain needs two markers for a yellow-light", () => {
  const days = nights("2026-12-03", 40);
  for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) Object.assign(days[d], {overnight_hrv_ms:40, resting_hr_bpm:60});
  const out = buildBrief({garmin:garmin(days), workouts:[], date:"2026-12-04", now:"2026-12-04"});
  assert.ok(out.flags.some(f => f.level === "amber" && /Recovery strain/.test(f.text)), JSON.stringify(out.flags));
});

test("stale overnight data doesn't hide current runs", () => {
  const run = (date, mi) => ({date, type:"running", group:"running", distance_m:mi * 1609.344, multisport_parent:false});
  const activities = Object.fromEntries(["2026-12-01", "2026-12-03", "2026-12-05", "2026-12-06"].map((d, i) => [i, run(d, 5)]));
  const out = buildBrief({garmin:garmin(nights("2026-11-30", 40), activities), workouts:[], date:"2026-12-07", now:"2026-12-07"});
  assert.equal(out.running.last7_mi, 20);
  assert.equal(out.running.runs.length, 4);
});

test("running window counts seven full days before the brief date", () => {
  const run = (date) => ({date, type:"running", group:"running", distance_m:1609.344, multisport_parent:false});
  const activities = Object.fromEntries(Array.from({length:7}, (_, i) => [i, run(move("2026-12-06", -i))]));
  const out = buildBrief({garmin:garmin(nights("2026-12-07", 40), activities), workouts:[], date:"2026-12-07", now:"2026-12-07"});
  assert.equal(out.running.runs.length, 7);
});

test("a >15% mileage jump flags even on a small base", () => {
  const run = (date, mi) => ({date, type:"running", group:"running", distance_m:mi * 1609.344, multisport_parent:false});
  const activities = {a:run("2026-11-26", 5), b:run("2026-12-03", 6.5)};
  const out = buildBrief({garmin:garmin(nights("2026-12-06", 40), activities), workouts:[], date:"2026-12-07", now:"2026-12-07"});
  assert.ok(out.flags.some(f => /Mileage up 30%/.test(f.text) && /no leg-load increases/.test(f.text)), JSON.stringify(out.flags));
});

test("mileage just over 15% flags (no rounding before comparison)", () => {
  const run = (date, mi) => ({date, type:"running", group:"running", distance_m:mi * 1609.344, multisport_parent:false});
  const activities = {a:run("2026-11-26", 10), b:run("2026-12-03", 11.51)};
  const out = buildBrief({garmin:garmin(nights("2026-12-06", 40), activities), workouts:[], date:"2026-12-07", now:"2026-12-07"});
  assert.ok(out.flags.some(f => /Mileage up/.test(f.text)), JSON.stringify(out.flags));
});

test("fresh sleep but missing HRV/RHR is reported per metric", () => {
  const days = nights("2026-12-06", 40);
  for (const d of ["2026-12-04", "2026-12-05", "2026-12-06"]) days[d] = {sleep_seconds:7.5 * 3600};
  const out = buildBrief({garmin:garmin(days), workouts:[], date:"2026-12-07", now:"2026-12-07"});
  assert.ok(out.data_notes.some(n => /^HRV: no readings/.test(n)), JSON.stringify(out.data_notes));
  assert.ok(out.data_notes.some(n => /^Resting HR: no readings/.test(n)));
});

test("short baseline is reported instead of silently skipping the check", () => {
  const out = buildBrief({garmin:garmin(nights("2026-12-06", 8)), workouts:[], date:"2026-12-07", now:"2026-12-07"});
  assert.ok(out.data_notes.some(n => /only \d+ baseline days/.test(n)), JSON.stringify(out.data_notes));
});

test("sleep just under 7 h counts as a marker (no rounding before comparison)", () => {
  const days = nights("2026-12-06", 40);
  for (const d of ["2026-12-04", "2026-12-05", "2026-12-06"]) Object.assign(days[d], {sleep_seconds:6.96 * 3600, overnight_hrv_ms:40});
  const out = buildBrief({garmin:garmin(days), workouts:[], date:"2026-12-07", now:"2026-12-07"});
  assert.ok(out.flags.some(f => f.level === "amber" && /Recovery strain/.test(f.text) && /sleep/.test(f.text)), JSON.stringify(out.flags));
});

const easyRun = (date, zones) => ({date, type:"running", group:"running", distance_m:5000, multisport_parent:false, hr_zone_seconds:zones});
// 2026-12-01 is a Tuesday (an easy day).
test("easy-run Z3+ share just over 35% flags (no per-zone rounding)", () => {
  const out = buildBrief({garmin:garmin(nights("2026-12-06", 40), {a:easyRun("2026-12-01", [648, 0, 352, 0, 0])}), workouts:[], date:"2026-12-07", now:"2026-12-07"});
  assert.ok(out.flags.some(f => /Easy runs ran hot/.test(f.text)), JSON.stringify(out.flags));
});
test("easy-run Z3+ share at or under 35% does not flag, even if per-zone rounding would sum higher", () => {
  // Z3..Z5 = 34.6% + 0.2% + 0.2% = 35.0% raw; rounding each (35 + 0 + 0) stays 35, raw stays ≤ 35%.
  const out = buildBrief({garmin:garmin(nights("2026-12-06", 40), {a:easyRun("2026-12-01", [650, 0, 346, 2, 2])}), workouts:[], date:"2026-12-07", now:"2026-12-07"});
  assert.ok(!out.flags.some(f => /Easy runs ran hot/.test(f.text)), JSON.stringify(out.flags));
});

test("short sleep baseline never claims the (absolute) sleep check is off", () => {
  const days = nights("2026-12-06", 40, {overnight_hrv_ms:55, resting_hr_bpm:54});
  for (const d of ["2026-12-04", "2026-12-05", "2026-12-06"]) Object.assign(days[d], {sleep_seconds:6 * 3600, overnight_hrv_ms:40});
  const out = buildBrief({garmin:garmin(days), workouts:[], date:"2026-12-07", now:"2026-12-07"});
  assert.ok(out.flags.some(f => /Recovery strain/.test(f.text) && /sleep/.test(f.text)), JSON.stringify(out.flags));
  assert.ok(!out.data_notes.some(n => /^Sleep: .*check is off/.test(n)), JSON.stringify(out.data_notes));
});
