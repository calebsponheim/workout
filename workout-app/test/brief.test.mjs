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
