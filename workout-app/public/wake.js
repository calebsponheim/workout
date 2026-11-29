// Holds at most one screen wake lock while wanted() is true.
// Updates run one at a time, and wanted() is re-checked after each async request,
// so a request that resolves after the user left the workout is released at once.
export function wakeController(request, wanted) {
  let sentinel = null;
  let chain = Promise.resolve();
  async function step() {
    try {
      if (wanted() && !sentinel) {
        const lock = await request();
        if (!wanted()) {await lock.release(); return;}
        sentinel = lock;
        lock.addEventListener?.("release", () => {if (sentinel === lock) sentinel = null;});
      } else if (!wanted() && sentinel) {
        const lock = sentinel;
        sentinel = null;
        await lock.release();
      }
    } catch {/* unsupported, denied, or page hidden: nothing to hold */}
  }
  return {
    update() {chain = chain.then(step); return chain;},
    get held() {return sentinel !== null;},
  };
}
