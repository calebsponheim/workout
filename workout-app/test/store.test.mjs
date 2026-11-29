import test from "node:test";
import assert from "node:assert/strict";
import {statusFor, needsSync} from "../public/store.js";

const open = {finishedAt:null}, done = {finishedAt:"2026-11-30T14:00:00Z"};

test("unfinished workouts are drafts", () => {
  assert.equal(statusFor(open, undefined, undefined), "draft");
});
test("a later default save never demotes a finished workout to draft", () => {
  // Finish (pending) then a check-in edit saves again with no explicit status.
  assert.equal(statusFor(done, "pending", "draft"), "pending");
  assert.equal(statusFor(done, undefined, "pending"), "pending");
  assert.equal(statusFor(done, undefined, "draft"), "pending");
});
test("synced stays synced on a plain re-save; explicit pending re-queues", () => {
  assert.equal(statusFor(done, "synced", "pending"), "synced");
  assert.equal(statusFor(done, undefined, "synced"), "synced");
  assert.equal(statusFor(done, "pending", "synced"), "pending");
});
test("anything finished and not synced is queued, whatever its stored status", () => {
  assert.equal(needsSync({workout:done, status:"draft"}), true);
  assert.equal(needsSync({workout:done, status:"pending"}), true);
  assert.equal(needsSync({workout:done, status:"synced"}), false);
  assert.equal(needsSync({workout:open, status:"draft"}), false);
});
