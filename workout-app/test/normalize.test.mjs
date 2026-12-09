import test from "node:test";
import assert from "node:assert/strict";
import {normalize} from "../src/normalize.js";
import worker from "../src/index.js";
import {finishedWorkout, fakeDB} from "./helpers.mjs";

test("accepts a valid workout and defaults a missing checkin (older clients)", () => {
  const w = finishedWorkout();
  delete w.checkin;
  const out = normalize(structuredClone(w));
  assert.deepEqual(out.checkin, {knee:null, dizzy:null});
});

test("normalize is deterministic (byte-identical on repeat)", () => {
  const w = finishedWorkout();
  assert.equal(JSON.stringify(normalize(structuredClone(w))), JSON.stringify(normalize(structuredClone(w))));
});

test("keeps a valid checkin", () => {
  const out = normalize(finishedWorkout(undefined, {checkin:{knee:"pain", dizzy:true}}));
  assert.deepEqual(out.checkin, {knee:"pain", dizzy:true});
});

for (const [label, checkin] of [["null", null], ["array", []], ["bad knee", {knee:"sore", dizzy:null}], ["string dizzy", {knee:null, dizzy:"yes"}], ["number", 3]]) {
  test(`rejects malformed checkin: ${label}`, () => {
    assert.equal(normalize(finishedWorkout(undefined, {checkin})), null);
  });
}

test("rejects a workout with no logged sets", () => {
  const w = finishedWorkout();
  w.exercises[0].sets[0] = {done:false, reps:null, weight:null};
  assert.equal(normalize(w), null);
});

const env = db => ({DB:db, LOCAL_PREVIEW:"1"});
const post = body => new Request("http://127.0.0.1/api/workouts", {method:"POST", headers:{"Content-Type":"application/json", Origin:"http://127.0.0.1"}, body:JSON.stringify(body)});

test("retrying a workout stored by an older normalize (fewer fields) succeeds, not 409", async () => {
  const db = fakeDB();
  const w = finishedWorkout();
  const old = normalize(structuredClone(w)); delete old.checkin; delete old.warmup;
  db.rows.set(w.date, {workout_id:w.id, payload:JSON.stringify(old)});
  const res = await worker.fetch(post(w), env(db));
  assert.equal(res.status, 200);
});

test("a different workout for an already-stored date is a 409 conflict", async () => {
  const db = fakeDB();
  const first = finishedWorkout();
  assert.equal((await worker.fetch(post(first), env(db))).status, 200);
  const second = finishedWorkout(undefined, {id:crypto.randomUUID()});
  assert.equal((await worker.fetch(post(second), env(db))).status, 409);
});

test("an id already used on another date is not reported as saved", async () => {
  const db = fakeDB();
  const w = finishedWorkout();
  db.rows.set("2026-11-23", {workout_id:w.id, payload:"{}"});
  assert.equal((await worker.fetch(post(w), env(db))).status, 409);
});

test("same id with different entered data (second tab) is a 409, not a silent success", async () => {
  const db = fakeDB();
  const a = finishedWorkout();
  assert.equal((await worker.fetch(post(a), env(db))).status, 200);
  const b = structuredClone(a);
  b.exercises[0].sets[1] = {done:true, reps:5, weight:95};
  b.checkin = {knee:"pain", dizzy:false};
  assert.equal((await worker.fetch(post(b), env(db))).status, 409);
});

test("retry of a copy stored with older plan wording still succeeds", async () => {
  const db = fakeDB();
  const w = finishedWorkout();
  const old = normalize(structuredClone(w));
  old.exercises[0].note = "Controlled lowering. Use a range you can control.";
  db.rows.set(w.date, {workout_id:w.id, payload:JSON.stringify(old)});
  assert.equal((await worker.fetch(post(w), env(db))).status, 200);
});

test("an identical re-POST succeeds", async () => {
  const db = fakeDB();
  const w = finishedWorkout();
  assert.equal((await worker.fetch(post(w), env(db))).status, 200);
  assert.equal((await worker.fetch(post(w), env(db))).status, 200);
});

// A session started before a plan change shortened its ramp (e.g. overhead press 3 → 1 step)
// still syncs: logged ramp sets are kept, unused extra slots are dropped.
test("accepts ramp slots left over from an older, longer ramp", () => {
  const w = finishedWorkout("2026-12-09", {finishedAt:"2026-12-09T14:00:00.000Z"});
  const ohp = w.exercises.findIndex(ex => ex.id === "ohp");
  w.exercises[ohp].warmups = [{reps:8, weight:45, done:true}, {reps:null, weight:null, done:false}, {reps:null, weight:null, done:false}];
  let out = normalize(structuredClone(w));
  assert.ok(out);
  assert.deepEqual(out.exercises[ohp].warmups, [{reps:8, weight:45, done:true}]);
  w.exercises[ohp].warmups[2] = {reps:3, weight:60, done:true};
  out = normalize(structuredClone(w));
  assert.equal(out.exercises[ohp].warmups.length, 3);
  w.exercises[ohp].warmups = Array.from({length:20}, () => ({reps:5, weight:45, done:true}));
  assert.equal(normalize(w), null);
});
