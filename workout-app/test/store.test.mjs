import test from "node:test";
import assert from "node:assert/strict";
import {statusFor, needsSync, serverWins} from "../public/store.js";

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

import {shouldReplace, save} from "../public/store.js";

test("an unfinished snapshot never replaces a finished record (stale tab)", () => {
  const finished = {workout:{finishedAt:"2026-11-30T14:00:00Z"}, status:"pending"};
  assert.equal(shouldReplace(finished, {workout:{finishedAt:null}, status:"draft"}), false);
  assert.equal(shouldReplace(finished, {workout:{finishedAt:"2026-11-30T14:00:00Z"}, status:"synced"}), true);
  assert.equal(shouldReplace({workout:{finishedAt:null}}, {workout:{finishedAt:null}}), true);
  assert.equal(shouldReplace(undefined, {workout:{finishedAt:null}}), true);
});

test("save() checks the stored record inside the same transaction", async () => {
  // Minimal IndexedDB double: one object store keyed by date.
  const data = new Map([["2026-11-30", {date:"2026-11-30", workout:{finishedAt:"2026-11-30T14:00:00Z"}, status:"pending"}]]);
  globalThis.indexedDB = {open() {
    const req = {};
    queueMicrotask(() => {
      req.result = {transaction() {
        const tx = {};
        const objectStore = {
          get(key) {const r = {}; queueMicrotask(() => {r.result = data.get(key); r.onsuccess?.(); queueMicrotask(() => tx.oncomplete?.());}); return r;},
          put(value) {data.set(value.date, value);},
        };
        tx.objectStore = () => objectStore;
        return tx;
      }};
      req.onsuccess?.();
    });
    return req;
  }};
  await save({workout:{date:"2026-11-30", finishedAt:null}, status:"draft"});
  assert.equal(data.get("2026-11-30").status, "pending");
});

test("a finished server copy replaces an unfinished local draft, never a finished local copy", () => {
  const done = {finishedAt:"2026-11-30T13:08:21Z"}, draft = {finishedAt:null};
  assert.equal(serverWins(draft, done), true);      // stale draft (e.g. Safari vs home-screen storage)
  assert.equal(serverWins(undefined, done), true);  // nothing on this phone
  assert.equal(serverWins(done, done), false);      // local finished copy stays (it may be unsynced)
  assert.equal(serverWins(draft, undefined), false);
  assert.equal(serverWins(draft, draft), false);
});
