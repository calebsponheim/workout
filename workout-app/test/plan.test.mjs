import test from "node:test";
import assert from "node:assert/strict";
import {carriedWeight, rirDue, makeSession, upgrade} from "../public/plan.js";

const ex = () => ({targetWeight:95, rir:null, skipped:false, sets:[{done:false}, {done:false}, {done:false}]});

test("carriedWeight: later sets default to the last weight actually logged", () => {
  const e = ex(); e.sets[0] = {done:true, weight:100, reps:5};
  assert.equal(carriedWeight(e, 1), 100);
  assert.equal(carriedWeight(e, 2), 100);
});
test("carriedWeight: falls back to the target when nothing is logged", () => {
  assert.equal(carriedWeight(ex(), 1), 95);
});
test("rirDue only when every set is logged and RIR is missing", () => {
  const e = ex();
  assert.equal(rirDue(e), false);
  e.sets.forEach(s => s.done = true);
  assert.equal(rirDue(e), true);
  e.rir = 2;
  assert.equal(rirDue(e), false);
  assert.equal(rirDue({...ex(), skipped:true}), false);
});
test("upgrade back-fills checkin on sessions stored before it existed", () => {
  const s = makeSession("2026-11-30", []); delete s.checkin;
  assert.deepEqual(upgrade(s).checkin, {knee:null, dizzy:null});
});

import {prescription, rampWeights, entryWeight, storedWeight, totalWeight, targetFor, cooldownFor, BAR} from "../public/plan.js";
const lift = (date, id) => {const ex = prescription(date).exercises.find(e => e.id === id || e.alternate?.id === id); return ex.id === id ? ex : ex.alternate;};

test("barbell weights are typed per side; storage stays total incl. the bar", () => {
  const squat = lift("2026-11-30", "squat");
  assert.equal(entryWeight(squat, 135), 45);
  assert.equal(storedWeight(squat, 45), 135);
  assert.equal(totalWeight(squat, 135), 135);
  assert.equal(entryWeight(squat, BAR), 0);
  assert.equal(entryWeight(squat, null), null);
});
test("dumbbell pairs are typed per dumbbell and total doubles", () => {
  const incline = lift("2026-11-30", "incline");
  assert.equal(entryWeight(incline, 30), 30);
  assert.equal(storedWeight(incline, 30), 30);
  assert.equal(totalWeight(incline, 30), 60);
});
test("stacks and single dumbbells have no derived total", () => {
  assert.equal(totalWeight(lift("2026-12-04", "single-row"), 40), null);
  assert.equal(totalWeight(lift("2026-11-30", "pallof"), 20), null);
});
test("load type is found for sessions stored before the field existed", () => {
  const {load, ...old} = lift("2026-11-30", "squat");
  assert.equal(entryWeight(old, 135), 45);
});
test("barbell ramp suggestions land on whole 5 lb per side", () => {
  const squat = {...lift("2026-11-30", "squat"), targetWeight:135};
  const ramp = rampWeights(squat);
  assert.deepEqual(ramp, [45, 65, 105]);
  for (const w of ramp) assert.equal(entryWeight(squat, w) % 5, 0);
});
test("timed holds have no RIR, never ask for it, and progress by 5 s", () => {
  for (const date of ["2026-12-04", "2026-12-18", "2027-03-05"]) {
    const plank = prescription(date).exercises.find(e => e.id === "copenhagen");
    if (plank) assert.equal(plank.rir, null);
  }
  const plank = lift("2026-12-18", "copenhagen");
  const sets = n => [{done:true, reps:n, weight:null}, {done:true, reps:n, weight:null}];
  const history = held => [{date:"2026-12-11", finishedAt:"x", exercises:[{id:"copenhagen", rir:null, targetReps:20, sets:sets(held)}]}];
  assert.equal(targetFor(plank, "2026-12-18", history(20)).targetReps, 25);
  assert.equal(targetFor(plank, "2026-12-18", history(15)).targetReps, 20);
  const done = {unit:"seconds", rir:null, skipped:false, sets:[{done:true}]};
  assert.equal(rirDue(done), false);
});
test("face pull has a no-rope alternate; cool-down uses the standing quad stretch", () => {
  assert.equal(lift("2026-12-04", "face-pull").alternate.id, "rear-delt");
  const quad = cooldownFor("2026-12-04").find(item => item.id === "couch");
  assert.equal(quad.name, "Standing quad stretch");
});
test("overhead press is a fixed-weight bar: total as typed, ramp at two-thirds", () => {
  const ohp = lift("2026-12-02", "ohp");
  assert.equal(entryWeight(ohp, 60), 60);
  assert.equal(totalWeight(ohp, 60), null);
  assert.deepEqual(rampWeights({...ohp, targetWeight:60}), [40]);
});
