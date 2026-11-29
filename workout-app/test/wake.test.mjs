import test from "node:test";
import assert from "node:assert/strict";
import {wakeController} from "../public/wake.js";

function fakeLock() {
  const listeners = [];
  return {released:false, addEventListener:(type, fn) => listeners.push(fn),
    async release() {this.released = true; listeners.forEach(fn => fn());}};
}

test("a lock that resolves after the workout is left is released immediately", async () => {
  let want = true, resolve;
  const lock = fakeLock();
  const wake = wakeController(() => new Promise(r => {resolve = r;}), () => want);
  const pending = wake.update();
  await new Promise(r => setTimeout(r, 0));   // request is now in flight
  assert.equal(typeof resolve, "function");
  want = false;              // user switches to History before it resolves
  resolve(lock);
  await pending;
  assert.equal(lock.released, true);
  assert.equal(wake.held, false);
});

test("overlapping updates request only one lock", async () => {
  let calls = 0;
  const wake = wakeController(async () => {calls++; return fakeLock();}, () => true);
  await Promise.all([wake.update(), wake.update(), wake.update()]);
  assert.equal(calls, 1);
  assert.equal(wake.held, true);
});

test("releases when no longer wanted, and a stale release event doesn't clear a newer lock", async () => {
  let want = true;
  const locks = [];
  const wake = wakeController(async () => {const l = fakeLock(); locks.push(l); return l;}, () => want);
  await wake.update();
  want = false; await wake.update();
  assert.equal(locks[0].released, true);
  want = true; await wake.update();
  assert.equal(wake.held, true);
  await locks[0].release();  // late duplicate event from the old lock
  assert.equal(wake.held, true);
});

test("unsupported or denied requests are swallowed", async () => {
  const wake = wakeController(() => {throw new Error("NotAllowedError");}, () => true);
  await wake.update();
  assert.equal(wake.held, false);
});
