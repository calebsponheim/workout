import {makeSession} from "../public/plan.js";

// A finished Strength A workout with one logged squat set.
export function finishedWorkout(date = "2026-11-30", patch = {}) {
  const w = makeSession(date, []);
  w.exercises[0].targetWeight = 95;
  w.exercises[0].sets[0] = {done:true, reps:5, weight:95};
  w.finishedAt = "2026-11-30T14:00:00.000Z";
  return Object.assign(w, patch);
}

// Minimal in-memory stand-in for the two D1 statements the Worker uses.
export function fakeDB() {
  const rows = new Map(); // workout_date -> {workout_id, payload}
  return {
    rows,
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...a) {args = a; return stmt;},
        async run() {
          const [date, id, , payload] = args;
          const clash = rows.has(date) || [...rows.values()].some(r => r.workout_id === id);
          if (!clash) rows.set(date, {workout_id:id, payload});
          return {meta:{changes:clash ? 0 : 1}};
        },
        async first() {
          if (/^SELECT payload FROM workouts WHERE workout_date=\?$/.test(sql.trim())) return rows.get(args[0]) ?? null;
          throw new Error("unexpected query: " + sql);
        },
        async all() {return {results:[...rows.values()].map(r => ({payload:r.payload}))};},
      };
      return stmt;
    },
  };
}
