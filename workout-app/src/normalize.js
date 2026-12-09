import { prescription, warmupFor, cooldownFor, KNEE } from "../public/plan.js";

const numberIn=(x,min,max)=>typeof x==="number" && Number.isFinite(x) && x>=min && x<=max;
const MAX_RAMP=6; // ramp-up slots accepted per exercise, including ones left by an older, longer plan
const integerIn=(x,min,max)=>Number.isInteger(x) && numberIn(x,min,max);

// Rebuild a checklist from the plan, keeping only the client's done flags.
function checklist(items,entries=[]) {
  if(!Array.isArray(entries)) return null;
  const done=new Set(entries.filter(item=>item?.done===true).map(item=>item.id));
  return items.map(({id})=>({id,done:done.has(id)}));
}

// Validate a finished workout against the plan and return its canonical stored form (or null).
export function normalize(workout) {
  if(typeof workout?.date!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(workout.date) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(workout.id) ||
      !Number.isFinite(Date.parse(workout.finishedAt))) return null;
  const config=prescription(workout.date);
  if(!config.exercises.length || !Array.isArray(workout.exercises) || workout.exercises.length!==config.exercises.length) return null;
  let logged=0;
  const exercises=workout.exercises.map((entry,i)=>{
    const planned=config.exercises[i];
    const variants=[planned,planned.alternate].filter(Boolean);
    const standard=variants.find(exercise=>exercise.id===entry?.id);
    if(!standard || !Array.isArray(entry.sets) || entry.sets.length!==standard.count ||
      !integerIn(entry.targetReps,standard.min,standard.max) ||
      !(entry.targetWeight===null || numberIn(entry.targetWeight,0,2000)) ||
      !(entry.rir===null || integerIn(entry.rir,0,10)) || typeof entry.skipped!=="boolean") return null;
    const sets=entry.sets.map(set=>{
      if(set?.done===false) return {done:false,reps:null,weight:null};
      if(set?.done!==true || entry.skipped || !integerIn(set.reps,1,3600) ||
         (standard.unit==="lb" && !numberIn(set.weight,0,2000))) return null;
      logged++;
      return {done:true,reps:set.reps,weight:standard.unit==="lb"?set.weight:null};
    });
    if(sets.includes(null)) return null;
    // A session started under an older plan can carry more ramp slots than the plan has now
    // (overhead press went 3 → 1). Keep logged ones; drop unused slots past the plan's length.
    let ramp=entry.warmups??[];
    if(!Array.isArray(ramp) || ramp.length>MAX_RAMP) return null;
    while(ramp.length>standard.ramp.length && ramp.at(-1)?.done!==true) ramp=ramp.slice(0,-1);
    const warmups=ramp.map(set=>{
      if(set?.done!==true) return {reps:integerIn(set?.reps,1,50)?set.reps:null,weight:null,done:false};
      if(!integerIn(set.reps,1,50) || (standard.unit==="lb" && !numberIn(set.weight,0,2000))) return null;
      return {reps:set.reps,weight:standard.unit==="lb"?set.weight:null,done:true};
    });
    if(warmups.includes(null)) return null;
    const {alternate,ramp:_ramp,...exercise}=standard;
    return {...exercise,sets,warmups,rir:entry.rir,skipped:entry.skipped,targetReps:entry.targetReps,targetWeight:entry.targetWeight};
  });
  if(!logged || exercises.includes(null)) return null;
  const warmup=checklist(warmupFor(workout.date),workout.warmup);
  const cooldown=checklist(cooldownFor(workout.date),workout.cooldown);
  if(!warmup || !cooldown) return null;
  // Older clients omit checkin; anything sent must be a plain object with valid fields.
  const check=workout.checkin===undefined?{}:workout.checkin;
  if(!check || typeof check!=="object" || Array.isArray(check) ||
     !(check.knee==null || KNEE.includes(check.knee)) || !(check.dizzy==null || typeof check.dizzy==="boolean")) return null;
  const checkin={knee:check.knee??null,dizzy:check.dizzy??null};
  return {id:workout.id,date:workout.date,label:config.label,phase:config.phase,week:config.week,finishedAt:new Date(workout.finishedAt).toISOString(),warmup,cooldown,checkin,exercises};
}

// The athlete-entered content of a stored workout, restricted to the fields `reference`
// has. Plan-derived text (names, notes) is excluded because it changes between versions.
function entered(w, reference) {
  const optional = key => key in reference ? {[key]:w[key]} : {};
  return {finishedAt:w.finishedAt, ...optional("checkin"), ...optional("warmup"), ...optional("cooldown"),
    exercises:w.exercises.map((e, i) => ({id:e.id, skipped:e.skipped, rir:e.rir, targetWeight:e.targetWeight, targetReps:e.targetReps, sets:e.sets,
      ...("warmups" in (reference.exercises[i] ?? {}) ? {warmups:e.warmups} : {})}))};
}

// True when `incoming` (normalized) is a retry of `stored`: same id and the same entered
// data, even if `stored` was written by an older normalize with fewer fields.
export function isRetryOf(stored, incoming) {
  if (stored?.id !== incoming.id || !Array.isArray(stored.exercises) || stored.exercises.length !== incoming.exercises.length) return false;
  return JSON.stringify(entered(stored, stored)) === JSON.stringify(entered(incoming, stored));
}
