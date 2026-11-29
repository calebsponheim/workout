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
