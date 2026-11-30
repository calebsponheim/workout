let database;
function open() {
  if (!database) database=new Promise((resolve,reject)=>{
    const request=indexedDB.open("workout-log",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("workouts",{keyPath:"date"});
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  return database;
}

async function operation(mode,action) {
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("workouts",mode);
    const request=action(tx.objectStore("workouts"));
    tx.oncomplete=()=>resolve(request.result);
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error);
  });
}

export const all=()=>operation("readonly",store=>store.getAll());
// Read-check-write in one transaction: an unfinished snapshot (e.g. from a stale second
// tab) never replaces a finished record, so a finished workout can't be lost locally.
export const save=entry=>operation("readwrite",store=>{
  const existing=store.get(entry.workout.date);
  existing.onsuccess=()=>{if(shouldReplace(existing.result,entry)) store.put({...entry,date:entry.workout.date});};
  return existing;
});
export const shouldReplace=(existing,incoming)=>!(existing?.workout?.finishedAt&&!incoming.workout.finishedAt);
export const clear=()=>operation("readwrite",store=>store.clear());

// Local entry status. A finished workout is never demoted to draft by a later save;
// only an explicit "synced" (server accepted it) marks it done.
export function statusFor(workout, requested, previous) {
  if (requested === "synced") return "synced";
  if (!workout.finishedAt) return "draft";
  return previous === "synced" && requested !== "pending" ? "synced" : "pending";
}
// Anything finished that the server hasn't accepted needs to be sent.
// A finished server copy replaces any unfinished local copy of the same day.
export const serverWins = (local, remote) => !!remote?.finishedAt && !local?.finishedAt;
export const needsSync = entry => !!entry.workout.finishedAt && entry.status !== "synced";
