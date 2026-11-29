export const START = "2026-11-30";
export const RACE = "2027-03-14";
const dayMs = 86400000;
const localDate = new Intl.DateTimeFormat("en-CA", {timeZone:"America/New_York", year:"numeric", month:"2-digit", day:"2-digit"});
export const today = () => localDate.format(new Date());
export function move(date, days) { return new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10); }
export function formatDate(date, options = {weekday:"long", month:"long", day:"numeric"}) {
  return new Intl.DateTimeFormat("en-US", {...options, timeZone:"UTC"}).format(new Date(date));
}
export const BAR = 45;
// Ramp-up sets before working sets. `bar` = empty barbell; `pct` = share of today's target weight.
const BARBELL_RAMP = [{bar:true,reps:8},{pct:.5,reps:5},{pct:.75,reps:3}];
const LIGHT_RAMP = [{pct:.5,reps:8}];
const lift = (id, name, count, min, max, rest, rir, extra = {}) =>
  ({id, name, count, min, max, rest, rir, unit:"lb", ramp:[], ...extra});
const squat = lift("squat","Barbell back squat",3,5,6,180,2,{legs:true, ramp:BARBELL_RAMP, note:"Controlled lowering", alternate:lift("leg-press","Leg press",3,8,8,180,2,{legs:true, ramp:LIGHT_RAMP})});
const incline = lift("incline","Incline dumbbell press",3,8,10,120,2,{ramp:LIGHT_RAMP, note:"Per dumbbell"});
const row = lift("row","Chest-supported dumbbell row",3,8,10,120,2,{note:"Per dumbbell"});
const bench = lift("bench","Dumbbell bench press",3,10,12,90,2,{ramp:LIGHT_RAMP, note:"Per dumbbell", alternate:lift("dips","Dips",3,10,12,90,2,{unit:"bodyweight"})});

// Warm-up: jog to the gym replaces the general cardio warm-up.
const WARMUP = [
  {id:"jog-in", name:"Jog to gym", dose:"4–5 min easy"},
  {id:"hip-flexor", name:"Half-kneeling hip flexor", dose:"30 s / side"},
  {id:"cossack", name:"Cossack squat", dose:"2 × 5 / side"},
  {id:"wgs", name:"World’s greatest stretch", dose:"4 / side"},
  {id:"sky", name:"Sky stretch", dose:"8 reps"},
  {id:"pull-apart", name:"Band pull-apart", dose:"1 min"},
  {id:"wrist", name:"Wrist prep", dose:"1 min"},
];
const POGO = {id:"pogo", name:"Pogo hops", dose:"2 × 15 · if knee & calves agree", optional:true};
// Cool-down: ~5 min of static stretching at the gym, then the jog home.
const COOLDOWN = [
  {id:"calf", name:"Wall calf stretch", dose:"30 s / side, straight + bent knee"},
  {id:"hamstring", name:"Hamstring stretch", dose:"45 s / side"},
  {id:"figure-4", name:"Figure-4 glute stretch", dose:"45 s / side"},
  {id:"couch", name:"Couch stretch", dose:"45 s / side"},
  {id:"pec", name:"Doorway pec stretch", dose:"30 s / side"},
  {id:"jog-out", name:"Jog home", dose:"4–5 min easy"},
];
export function warmupFor(date) {
  return [1,3].includes(new Date(date).getUTCDay()) ? [...WARMUP, POGO] : WARMUP;
}
export const cooldownFor = () => COOLDOWN;
export const KNEE = ["none","niggle","pain"];
const round5 = n => Math.round(n/5)*5;
// Suggested ramp weights for a target; null entries are redundant (≤ previous step) and hidden unless logged.
export function rampWeights(exercise) {
  const target = exercise.targetWeight;
  let last = -1;
  return exercise.ramp.map(step => {
    if (target === null) return step.bar ? BAR : step.pct === 0 ? 0 : undefined;
    const weight = step.bar ? BAR : round5(target * step.pct);
    if (weight <= last || weight >= target) return null;
    last = weight;
    return weight;
  });
}
const sessions = {
  1: {label:"Strength A", focus:"Squat, push & pull", exercises:[squat,incline,row,
    lift("calf-standing","Standing calf raise",3,8,10,90,2,{legs:true}),
    lift("pallof","Cable Pallof press",3,10,10,60,2,{perSide:true})]},
  3: {label:"Strength B", focus:"Hinge, overhead & pull", cardio:"Evening run club · 30–40 min easy", exercises:[
    lift("rdl","Barbell Romanian deadlift",3,6,8,180,2,{legs:true, ramp:BARBELL_RAMP, note:"Slow hinge", alternate:lift("trap-bar","Trap bar deadlift",3,6,8,180,2,{legs:true, ramp:BARBELL_RAMP})}),
    lift("ohp","Standing overhead press",3,6,8,150,2,{ramp:BARBELL_RAMP}),
    lift("pull-up","Pull-up",3,8,10,120,2,{unit:"bodyweight", alternate:lift("pulldown","Lat pulldown",3,8,10,120,2)}),
    lift("split-squat","Bulgarian split squat",2,8,8,90,2,{legs:true,perSide:true,note:"Per dumbbell"}),
    lift("knee-raise","Hanging knee raise",3,10,10,60,2,{unit:"bodyweight",alternate:lift("dead-bug","Dead bug",3,10,10,60,2,{unit:"bodyweight",perSide:true})})]},
  5: {label:"Strength C", focus:"Single-leg work & upper body", exercises:[
    lift("step-up","Dumbbell step-up",3,8,10,90,2,{legs:true,perSide:true,ramp:[{pct:0,reps:8}],note:"3 s lowering · per dumbbell"}),
    bench,
    lift("single-row","Single-arm dumbbell row",3,10,12,90,2,{perSide:true, alternate:lift("cable-row","Seated cable row",3,10,12,90,2)}),
    lift("calf-seated","Seated calf raise",3,10,12,90,2,{legs:true}),
    lift("copenhagen","Copenhagen plank",2,20,30,60,2,{unit:"seconds",perSide:true,legs:true}),
    lift("face-pull","Cable face pull",2,15,15,60,2,{optional:true})]},
};
export function prescription(date) {
  const week = Math.floor((Date.parse(date) - Date.parse(START)) / (7 * dayMs)) + 1;
  if (week < 1 || week > 15 || date > RACE) return {label:week < 1 ? "Training starts Monday" : "Block complete", focus:week < 1 ? "November 30, 2026" : "March 14, 2027", exercises:[]};
  const weekday = new Date(date).getUTCDay();
  const phase = week <= 2 ? "Ramp-up" : week <= 8 ? "Strength & hypertrophy" : week <= 13 ? "Half-marathon peak" : "Taper";
  const cardio = {
    0: date === RACE ? ["Race day","Half marathon · 13.1 mi"] : ["Rest day","Optional walk or light mobility"],
    2: ["Easy run or ride",week === 15 ? "Short, easy shakeout if planned" : "40 min easy"],
    4: week <= 2 ? ["Easy run","40 min easy"] : week >= 14 ? ["Taper run","Short, easy running with familiar race-pace work as planned"] : ["Quality run","40 min including warm-up and cool-down. Use your current training pace."],
    6: ["Saturday run",week <= 2 ? "7–8 mi easy if your recent long runs support it" : week <= 8 ? "8–11 mi easy, as scheduled" : week <= 13 ? "11–13 mi easy, as scheduled" : "Reduced mileage during the taper"],
  };
  let block = sessions[weekday];
  if (week === 15) {
    block = weekday === 1 ? {label:"Race-week upper body",focus:"Brief upper-body session and mobility", exercises:[incline,row]} : undefined;
    if (weekday === 3) cardio[3] = ["Easy run club","Keep it short and conversational"];
    if (weekday === 5) cardio[5] = ["Rest day","Optional light mobility"];
  }
  if (!block) {
    const [label,focus] = cardio[weekday] ?? ["Rest day","Optional light mobility"];
    return {label,focus,week,phase,exercises:[]};
  }
  const exercises = block.exercises.filter(ex => !(week === 14 && weekday === 5 && ex.legs)).map(ex => {
    const adjustments = week >= 14 ? {count:2,rir:3} : week <= 2 ? {rir:3} : {};
    return {...ex,...adjustments, alternate:ex.alternate ? {...ex.alternate,...adjustments} : undefined};
  });
  return {...block,week,phase,exercises};
}
export function nextLift(date) {
  for (let offset=1; offset<=8; offset++) {
    const next = move(date,offset);
    if (prescription(next).exercises.length) return next;
  }
  return date < START ? START : null;
}
export function targetFor(exercise, date, history) {
  const last = history.filter(session => session.date < date && session.finishedAt)
    .sort((a,b)=>b.date.localeCompare(a.date))
    .flatMap(session=>session.exercises).find(item=>item.id===exercise.id && item.sets.some(set=>set.done));
  const complete = last?.sets.filter(set=>set.done) || [];
  const lastLoad = complete.at(-1)?.weight ?? null;
  const lastReps = complete.length ? Math.min(...complete.map(set=>set.reps)) : exercise.min;
  const canProgress = last && complete.length === last.sets.length && last.rir >= exercise.rir &&
    complete.every(set => exercise.unit !== "lb" || set.weight === last.targetWeight);
  const taper = prescription(date).week >= 14;
  const increaseLoad = !taper && canProgress && exercise.unit==="lb" && lastLoad !== null && complete.every(set=>set.reps>=exercise.max);
  const nextReps = canProgress && !taper ? lastReps + 1 : lastReps;
  return {
    targetWeight:exercise.unit==="lb" ? increaseLoad ? lastLoad + 5 : lastLoad : null,
    targetReps:increaseLoad || taper ? exercise.min : Math.min(exercise.max, Math.max(exercise.min,nextReps)),
    rir:null, skipped:false, sets:Array.from({length:exercise.count},()=>({reps:null,weight:null,done:false})),
    warmups:(exercise.ramp||[]).map(()=>({reps:null,weight:null,done:false})),
  };
}
// Logged exercise with no last-set RIR yet: progression needs it, so the card stays open.
export const rirDue = ex => !ex.skipped && ex.sets.every(set => set.done) && ex.rir === null;
// Default weight for unlogged set n: the last weight actually used earlier in this exercise, else the target.
export const carriedWeight = (ex, n) => ex.sets.slice(0, n).filter(set => set.done).at(-1)?.weight ?? ex.targetWeight;
const checklist = items => items.map(({id})=>({id,done:false}));
// Fill in fields added after a session was first stored on the phone.
export function upgrade(session) {
  session.warmup ??= checklist(warmupFor(session.date));
  session.cooldown ??= checklist(cooldownFor(session.date));
  session.checkin ??= {knee:null, dizzy:null};
  for (const ex of session.exercises) ex.warmups ??= [];
  return session;
}
export function makeExercise(exercise, date, history) {
  return {...exercise,...targetFor(exercise,date,history)};
}
export function makeSession(date, history, id = crypto.randomUUID()) {
  const plan=prescription(date);
  return {id,date,label:plan.label,phase:plan.phase,week:plan.week,finishedAt:null,
    warmup:checklist(warmupFor(date)), cooldown:checklist(cooldownFor(date)), checkin:{knee:null, dizzy:null},
    exercises:plan.exercises.map(ex=>makeExercise(ex,date,history))};
}
