import {today,move,formatDate,prescription,nextLift,makeSession,makeExercise,upgrade,warmupFor,cooldownFor,rampWeights,carriedWeight,rirDue,KNEE,START,LOADS,loadOf,entryWeight,storedWeight,totalWeight} from "./plan.js";
import * as disk from "./store.js";
import {wakeController} from "./wake.js";

const byId=id=>document.getElementById(id);
let current=today();
const demo=["localhost","127.0.0.1"].includes(location.hostname)&&new URLSearchParams(location.search).has("demo");
const workouts=new Map(); // date -> {workout, status: draft|pending|synced} stored on this phone
const history=new Map();  // date -> finished workout from the server
let date=demo?START:current;
let pane="today";
let openKey=null;         // "warmup" | exercise index | "cooldown"
let active;
let network=navigator.onLine?"checking":"offline";
let message="";
let inFlight;
let diskFailed=false;
let rest=null;            // {end, total, beeped} for the running rest timer
let restTick;
let audio;                // AudioContext, created on first tap (iOS requires a gesture)
const pref=(key,fallback)=>{try{return localStorage.getItem(key)??fallback;}catch{return fallback;}};
let sound=pref("restSound","on")==="on";

const safe=value=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
const countDone=workout=>workout.exercises.reduce((n,item)=>n+item.sets.filter(set=>set.done).length,0);
const countSets=workout=>workout.exercises.filter(ex=>!ex.skipped).reduce((n,ex)=>n+ex.sets.length,0);
const recent=()=>[...new Map([...history,...Array.from(workouts).filter(([,entry])=>entry.workout.finishedAt).map(([key,entry])=>[key,entry.workout])]).values()];
const numberOrNull=value=>value===""?null:Number(value);
const range=ex=>ex.min===ex.max?ex.min:`${ex.min}–${ex.max}`;
const repsUnit=ex=>ex.unit==="seconds"?"sec":"reps";
const restText=seconds=>seconds<60?`${seconds}s`:seconds%60?`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,"0")}`:`${seconds/60} min`;
const phrase=ex=>`${ex.sets.length} × ${range(ex)}${ex.unit==="seconds"?" s":""}${ex.perSide?" / side":""}`;
// Weights are typed per side (barbell) or per dumbbell; the total is derived and shown beside it.
const weightUnit=ex=>LOADS[loadOf(ex)]?.label??"lb";
const totalText=(ex,stored)=>{const total=totalWeight(ex,stored);return total===null?"":`${total} lb total`;};
const targetText=ex=>ex.unit==="lb"?ex.targetWeight===null?"Set weight":`${entryWeight(ex,ex.targetWeight)} ${weightUnit(ex)} × ${ex.targetReps}`:ex.unit==="seconds"?`${ex.targetReps} s hold`:`BW × ${ex.targetReps}`;
const targetLine=ex=>[targetText(ex),ex.unit==="lb"?totalText(ex,ex.targetWeight):""].filter(Boolean).join(" · ");
const setText=(set,ex)=>ex.unit==="lb"?`${entryWeight(ex,set.weight)}×${set.reps}`:ex.unit==="seconds"?`${set.reps}s`:`${set.reps}`;
const clock=ms=>{const s=Math.max(0,Math.ceil(ms/1000));return `${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}`;};
const lists=()=>({warmup:warmupFor(active.date),cooldown:cooldownFor(active.date)});
const checked=list=>active[list].filter(item=>item.done).length;
const exerciseDone=ex=>ex.skipped||ex.sets.every(set=>set.done);
const plural=(n,word)=>`${n} ${word}${n===1?"":"s"}`;
const shortDate=day=>formatDate(day,{weekday:"short",month:"short",day:"numeric"});
const inProgress=()=>pane==="today"&&active&&!active.finishedAt&&active.exercises.length>0&&(countDone(active)>0||checked("warmup")>0);

// Screen stays on while a workout is in progress on Today (rest timer stays visible).
const wake=wakeController(()=>navigator.wakeLock.request("screen"),()=>inProgress()&&document.visibilityState==="visible");
const updateWake=()=>wake.update();

function unlockAudio() {
  if(!audio&&window.AudioContext) {
    try {if(navigator.audioSession) navigator.audioSession.type="ambient";} catch {}
    audio=new AudioContext();
  }
  if(audio?.state==="suspended") void audio.resume();
}
function beep() {
  if(!sound||!audio) return;
  const t=audio.currentTime;
  for(const [offset,freq] of [[0,880],[.2,880],[.4,1320]]) {
    const osc=audio.createOscillator(), gain=audio.createGain();
    osc.type="square";osc.frequency.value=freq;
    gain.gain.setValueAtTime(.0001,t+offset);
    gain.gain.exponentialRampToValueAtTime(.2,t+offset+.01);
    gain.gain.exponentialRampToValueAtTime(.0001,t+offset+.15);
    osc.connect(gain).connect(audio.destination);
    osc.start(t+offset);osc.stop(t+offset+.16);
  }
}

function announce(text) { byId("announcement").textContent=text; }

// First card that still needs work.
function nextOpen() {
  if(!checked("warmup") && !countDone(active)) return "warmup";
  const i=active.exercises.findIndex(ex=>!exerciseDone(ex)||rirDue(ex));
  if(i>=0) return i;
  return checked("cooldown")<active.cooldown.length?"cooldown":null;
}

function go(day) {
  date=day;
  message="";
  const local=workouts.get(date)?.workout, remote=history.get(date);
  active=upgrade(disk.serverWins(local,remote)?adopt(remote):local||remote||makeSession(date,recent()));
  if(demo && date===START && !workouts.has(date) && !history.has(date)) {
    active.exercises[0].targetWeight=95;
  }
  openKey=nextOpen();
  render();
  window.scrollTo(0,0);
}

function syncLabel() {
  const pending=[...workouts.values()].some(disk.needsSync);
  const text=diskFailed?"Not saved":
    network==="auth"?"Sign in to sync":network==="conflict"?"Sync conflict":
    network==="offline"||network==="error"?pending?"Not synced":"Offline":
    network==="checking"||network==="syncing"?"Syncing…":
    pending?"Not synced":"Synced";
  const element=byId("sync");
  byId("sync-text").textContent=text;
  element.dataset.status=diskFailed?"error":network;
}

// A finished copy from the server beats an unfinished local draft for the same day
// (e.g. the draft came from Safari while the workout was finished in the home-screen app,
// which iOS gives separate storage). Store it locally so the stale draft is gone for good.
function adopt(remote) {
  void saveLocal(remote,"synced");
  return remote;
}

function saveLocal(workout,requested) {
  const entry={workout:structuredClone(workout),status:disk.statusFor(workout,requested,workouts.get(workout.date)?.status)};
  workouts.set(workout.date,entry);
  return disk.save(entry).then(()=>{if(diskFailed){diskFailed=false;syncLabel();}return true;},()=>{
    diskFailed=true;
    syncLabel();
    announce("Couldn’t save on this phone. Keep this screen open and retry.");
    return false;
  });
}

async function sendPending() {
  if(inFlight) return inFlight;
  if(!navigator.onLine){network="offline";syncLabel();return;}
  network="syncing";syncLabel();
  inFlight=(async()=>{
    let problem="";
    let conflict=false;
    try {
      for(const entry of [...workouts.values()].filter(disk.needsSync)) {
        const response=await fetch("/api/workouts",{method:"POST",redirect:"manual",headers:{"Content-Type":"application/json"},body:JSON.stringify(entry.workout)});
        if([0,401,403].includes(response.status)){network="auth";return;}
        if(response.status===409) {conflict=true;problem=(await response.json()).error;continue;}
        if(!response.ok) throw new Error((await response.json()).error);
        await saveLocal(entry.workout,"synced");
      }
      const response=await fetch("/api/workouts",{cache:"no-store",redirect:"manual"});
      if([0,401,403].includes(response.status)){network="auth";return;}
      if(!response.ok) throw new Error("History is temporarily unavailable.");
      const data=await response.json();
      for(const workout of data.workouts) {
        history.set(workout.date,upgrade(workout));
        const local=workouts.get(workout.date)?.workout;
        if(local&&disk.serverWins(local,workout)&&workout.date!==date) adopt(workout);
      }
      network=conflict?"conflict":"online";
      if(problem) message=problem;
      const typing=document.activeElement instanceof HTMLInputElement;
      if(pane==="history") renderHistory();
      if(pane==="today"&&active && !typing) {
        const remote=history.get(date);
        if(disk.serverWins(active,remote)) {active=adopt(remote);render();}
        else if(workouts.has(date)) {/* keep the local copy */}
        else if(!active.finishedAt && countDone(active)===0 && !checked("warmup") && !demo) {
          active=makeSession(date,recent(),active.id);render();
        }
      }
    } catch(error) {
      network=navigator.onLine?"error":"offline";
      if(error.message && error.name!=="TypeError") message=error.message;
    } finally {syncLabel();inFlight=null;}
  })();
  return inFlight;
}

function sheet(title,content,bind) {
  const dialog=byId("dialog");
  byId("dialog-body").innerHTML=`<h2 id="dialog-title">${safe(title)}</h2>${content}`;
  if(!dialog.open) dialog.showModal();
  const close=()=>dialog.close();
  byId("close-dialog")?.addEventListener("click",close);
  bind?.(close);
}
const cancel='<button id="close-dialog" class="button secondary" type="button">Cancel</button>';

function editTargets(index) {
  const ex=active.exercises[index];
  const options=Array.from({length:ex.max-ex.min+1},(_,i)=>i+ex.min);
  sheet(ex.name,`<form id="target-form">
      ${ex.unit==="lb"?`<label for="target-load">Weight (${safe(LOADS[loadOf(ex)]?.long??"lb")}${LOADS[loadOf(ex)]?", lb":""})</label><input id="target-load" type="number" min="0" max="2000" step="any" inputmode="decimal" value="${entryWeight(ex,ex.targetWeight)??""}" required>`:""}
      <label for="target-reps">${ex.unit==="seconds"?"Seconds":"Reps"}${ex.perSide?" per side":""}</label>
      <select id="target-reps">${options.map(value=>`<option ${value===ex.targetReps?"selected":""}>${value}</option>`).join("")}</select>
      <div class="dialog-actions">${cancel}<button class="button primary" type="submit">Save</button></div>
    </form>`,close=>{
    byId("target-form").onsubmit=event=>{
      event.preventDefault();
      const load=byId("target-load");
      if(load) {
        const weight=storedWeight(ex,Number(load.value));
        if(!(Number(load.value)>=0)||!allowed(weight,0,2000,false)) {announce("Enter a weight between 0 and 2,000 lb.");load.focus();return;}
        ex.targetWeight=weight;
      }
      ex.targetReps=Number(byId("target-reps").value);
      close();
      void saveLocal(active);
      renderToday();
      byId(`target-${index}`)?.focus();
      announce("Target updated.");
    };
  });
}

// ---------- Today ----------

function card(key,ordinal,title,sub,status,complete,body) {
  const isOpen=openKey===key;
  return `<article class="card${isOpen?" open":""}${complete?" complete":""}">
    <button class="card-heading" type="button" data-open="${key}" aria-expanded="${isOpen}" aria-controls="card-${key}">
      <span class="ordinal" aria-hidden="true">${complete?"✓":ordinal}</span>
      <span class="card-name"><strong>${safe(title)}</strong><small>${safe(sub)}</small></span>
      <span class="card-status">${status}</span><span class="chevron" aria-hidden="true"></span>
    </button>
    ${isOpen?`<div id="card-${key}" class="card-body">${body()}</div>`:""}
  </article>`;
}

function checklistCard(list,ordinal,title) {
  const items=lists()[list];
  const required=items.filter(item=>!item.optional).length;
  const done=items.filter((item,i)=>!item.optional&&active[list][i].done).length;
  const complete=done===required;
  const sub=list==="warmup"?"Jog in · mobility":"Stretch · jog home";
  return card(list,ordinal,title,sub,`${done}/${required}`,complete,()=>`
    <ul class="checklist">${items.map((item,i)=>{
      const on=active[list][i].done;
      return `<li><button type="button" class="check-row${on?" on":""}" data-check="${list}-${i}" aria-pressed="${on}">
        <span class="row-text"><strong>${safe(item.name)}</strong><small>${safe(item.dose)}</small></span>
        <span class="tick" aria-hidden="true">✓</span></button></li>`;}).join("")}</ul>
    ${done<required?`<button type="button" class="text-button" data-all="${list}">Check all</button>`:""}`);
}

function setRow(ex,set,i,n,kind,suggested) {
  // Working sets suggest the last weight used, so a changed load carries to the next set.
  const warm=kind==="warmups";
  const label=warm?`W${n+1}`:String(n+1);
  const key=`${kind}-${i}-${n}`;
  const name=`${warm?"Warm-up set":"Set"} ${n+1}`;
  const hintStored=warm?suggested:carriedWeight(ex,n);
  const weightHint=entryWeight(ex,hintStored)??"";
  const total=totalWeight(ex,set.weight??hintStored);
  const repsHint=warm?ex.ramp?.[n]?.reps??"":ex.targetReps;
  return `<div class="set-row${set.done?" logged":""}${warm?" warm":""}" role="group" aria-label="${name}">
    <span class="set-num">${label}</span>
    ${ex.unit==="lb"?`<span class="load"><input data-key="${key}" data-field="weight" inputmode="decimal" type="number" min="0" max="2000" step="any" aria-label="${name} weight, pounds ${safe(LOADS[loadOf(ex)]?.long??"")}" value="${entryWeight(ex,set.weight)??""}" placeholder="${weightHint}">${totalWeight(ex,0)!==null?`<small class="total" data-total="${key}" aria-hidden="true">${total??""}</small>`:""}</span>`:`<span class="bodyweight">${ex.unit==="seconds"?"Timed":"BW"}</span>`}
    <input data-key="${key}" data-field="reps" inputmode="numeric" type="number" min="1" max="3600" aria-label="${name} ${repsUnit(ex)}" value="${set.reps??""}" placeholder="${repsHint}">
    <button class="check" type="button" data-log="${key}" aria-label="${set.done?"Undo":"Log"} ${name.toLowerCase()}" aria-pressed="${set.done}"><span aria-hidden="true">✓</span></button>
  </div>`;
}

function exerciseBody(ex,i) {
  const planned=prescription(date).exercises[i];
  const swap=planned.id===ex.id?planned.alternate:planned;
  const touched=ex.sets.some(set=>set.done)||ex.warmups.some(set=>set.done);
  const hints=rampWeights(ex);
  const warmRows=ex.warmups.map((set,n)=>set.done||hints[n]!==null?setRow(ex,set,i,n,"warmups",hints[n]):"").join("");
  // Read the note from the plan so wording changes reach sessions already stored on the phone.
  const spec=[planned,planned.alternate].find(item=>item?.id===ex.id)??ex;
  const tip=[`Rest ${restText(ex.rest)}`,spec.rir===null?"":`${spec.rir} RIR`,totalText(ex,ex.targetWeight),spec.note].filter(Boolean).join(" · ");
  return `<div class="target-bar"><span><small>Target</small> <strong>${safe(targetText(ex))}</strong></span>
      <button class="pill" id="target-${i}" data-target="${i}" type="button">Edit</button></div>
    <p class="tip">${safe(tip)}</p>
    ${ex.skipped?"":`<div class="set-head"><span></span><span>${ex.unit==="lb"?safe(weightUnit(ex)):""}</span><span>${ex.unit==="seconds"?"Sec":"Reps"}</span><span></span></div>
      ${warmRows}${ex.sets.map((set,n)=>setRow(ex,set,i,n,"sets")).join("")}
      ${ex.unit==="seconds"?"":`<div class="rir${rirDue(ex)?" due":""}" role="group" aria-label="Reps in reserve on last set"><span>${rirDue(ex)?"RIR?":"Last-set RIR"}</span>
        ${[0,1,2,3,4,5].map(v=>`<button type="button" data-rir="${i}-${v}" aria-pressed="${ex.rir===v}">${v}${v===5?"+":""}</button>`).join("")}</div>`}`}
    <div class="card-tools">
      ${swap&&!touched&&!ex.skipped?`<button type="button" class="text-button" data-swap="${i}">Swap to ${safe(swap.name)}</button>`:""}
      ${!touched?`<button type="button" class="text-button" data-skip="${i}">${ex.skipped?"Restore":"Skip"}</button>`:""}
    </div>`;
}

function exerciseCard(ex,i) {
  const done=ex.sets.filter(set=>set.done).length;
  const sub=`${phrase(ex)}${ex.optional?" · optional":""}`;
  return card(i,String(i+1),ex.name,sub,ex.skipped?"Skipped":`${done}/${ex.sets.length}`,exerciseDone(ex)&&!ex.skipped&&!rirDue(ex),()=>exerciseBody(ex,i));
}

function renderToday() {
  const plan=prescription(date);
  const session=active;
  const done=countDone(session);
  const total=countSets(session);
  const ended=!!session.finishedAt;
  const lifting=session.exercises.length>0;
  const next=lifting?null:nextLift(date);
  const stale=[...workouts.values()].map(entry=>entry.workout)
    .filter(w=>w.date!==date&&w.date<current&&!w.finishedAt&&countDone(w)>0).sort((a,b)=>b.date.localeCompare(a.date))[0];
  byId("today-view").innerHTML=`${stale?`<button class="banner" id="stale" type="button"><span class="key">Unfinished</span><span>${safe(shortDate(stale.date))} · ${plural(countDone(stale),"set")} · open to finish</span></button>`:""}
  <div class="datebar">
    <button type="button" class="date-arrow prev" id="prev-day" aria-label="Previous day"></button>
    <div><strong>${safe(shortDate(date))}</strong>
      ${date===current?`<span class="date-context">Today</span>`:`<button type="button" class="date-context link" id="go-today">Back to today</button>`}</div>
    <button type="button" class="date-arrow next" id="next-day" aria-label="Next day"></button>
  </div>
  <section class="hero">
    ${plan.week?`<p class="phase">Week ${plan.week} · ${safe(plan.phase)}</p>`:""}
    <h1>${safe(plan.label)}</h1>
    <p class="focus">${safe(plan.focus)}</p>
    ${plan.cardio?`<p class="also">+ ${safe(plan.cardio)}</p>`:""}
    ${lifting?`<div class="hero-progress"><progress value="${done}" max="${Math.max(total,1)}" aria-label="Working sets completed"></progress><span>${done}/${total} sets</span></div>`:""}
  </section>
  ${lifting&&!ended?checklistCard("warmup","W","Warm-up")+session.exercises.map(exerciseCard).join("")+checklistCard("cooldown","C","Cool-down"):""}
  ${ended?`<section class="empty"><h2>Saved · ${plural(done,"set")}</h2><button class="button secondary" id="view-log" type="button">View in History</button></section>`:""}
  ${next?`<button class="next-lift" id="next-lift" type="button"><small>Next lift</small><strong>${safe(prescription(next).label)} · ${safe(shortDate(next))}</strong><span class="chevron" aria-hidden="true"></span></button>`:""}`;
  renderDock();
  byId("prev-day").onclick=()=>go(move(date,-1));
  byId("next-day").onclick=()=>go(move(date,1));
  byId("go-today")?.addEventListener("click",()=>go(current));
  byId("stale")?.addEventListener("click",()=>go(stale.date));
  byId("next-lift")?.addEventListener("click",()=>go(next));
  byId("view-log")?.addEventListener("click",()=>show("history"));
}

let dockKey="";
function renderDock() {
  const lifting=pane==="today"&&active.exercises.length&&!active.finishedAt;
  const done=lifting?countDone(active):0;
  // Rebuild only when the dock's structure changes: a running rest timer keeps its
  // element (and bar position) across the re-renders every logged tap triggers.
  const key=!lifting?"":rest?`rest:${!!done}`:`count:${done}/${countSets(active)}`;
  if(key===dockKey&&key) return updateRest();
  dockKey=key;
  if(!lifting){byId("actions").innerHTML="";return;}
  byId("actions").innerHTML=`<div class="action-inner">
    ${rest?`<button class="rest" id="rest" type="button" aria-label="Rest timer, tap to dismiss"><span class="rest-bar" id="rest-bar"></span><span id="rest-text"></span></button>`:`<span class="dock-count">${done}/${countSets(active)} sets</span>`}
    <button class="button finish" id="finish" type="button" ${done?"":"disabled"}>Finish</button></div>`;
  byId("finish").onclick=finish;
  byId("rest")?.addEventListener("click",stopRest);
  updateRest();
}

function startRest(seconds) {
  rest={end:Date.now()+seconds*1000,total:seconds*1000,beeped:false};
  clearInterval(restTick);
  restTick=setInterval(updateRest,250);
  renderDock();
}
function stopRest() {
  rest=null;
  clearInterval(restTick);
  renderDock();
}
function updateRest() {
  if(!rest) return;
  const left=rest.end-Date.now();
  const text=byId("rest-text"), bar=byId("rest-bar");
  if(!text) return;
  text.textContent=left>0?`Rest ${clock(left)}`:"Rest done";
  if(left<=0&&!rest.beeped) {rest.beeped=true;beep();}
  // Whole seconds, so the bar and the digits change together; clip (not scale) so the hatch never squeezes.
  const fraction=Math.max(0,Math.ceil(left/1000)*1000/rest.total);
  bar.style.clipPath=`inset(0 ${((1-fraction)*100).toFixed(2)}% 0 0)`;
  byId("rest").classList.toggle("over",left<=0);
  if(left<=-60000) stopRest();
}

// ---------- History ----------

function renderHistory() {
  const list=recent().sort((a,b)=>b.date.localeCompare(a.date));
  const expanded=new Set([...byId("history-view").querySelectorAll("details[open]")].map(item=>item.dataset.date));
  byId("history-view").innerHTML=`<h1 class="history-title">History</h1>
  ${list.length?list.map(workout=>{
    const pending=workouts.has(workout.date)&&disk.needsSync(workouts.get(workout.date));
    const warm=workout.warmup?.filter(x=>x.done).length??0, cool=workout.cooldown?.filter(x=>x.done).length??0;
    const logged=workout.exercises.filter(ex=>ex.sets.some(s=>s.done));
    const missed=workout.exercises.filter(ex=>!ex.skipped&&!ex.sets.some(s=>s.done)).map(ex=>ex.name);
    const skipped=workout.exercises.filter(ex=>ex.skipped).map(ex=>ex.name);
    const sets=countDone(workout);
    return `<details class="history-card" data-date="${workout.date}" ${expanded.has(workout.date)?"open":""}>
    <summary><span><strong>${safe(workout.label)}</strong><small>${safe(shortDate(workout.date))} · Wk ${workout.week}${pending?" · not synced":""}</small></span><span>${sets} ${sets===1?"set":"sets"}</span></summary>
    <div class="history-detail">
      <p class="small-note">Warm-up ${warm}/${workout.warmup?.length??0} · Cool-down ${cool}/${workout.cooldown?.length??0}${workout.checkin?.knee?` · Knee ${safe(workout.checkin.knee)}`:""}${workout.checkin?.dizzy?" · Lightheaded":""}</p>
      ${logged.map(ex=>`<section><h2>${safe(ex.name)}${ex.unit==="lb"&&LOADS[loadOf(ex)]?` <small>${safe(weightUnit(ex))}</small>`:""}</h2>
        <p class="sets">${(ex.warmups||[]).filter(s=>s.done).map(s=>`<span class="chip warm">${safe(setText(s,ex))}</span>`).join("")}${ex.sets.map(s=>s.done?`<span class="chip">${safe(setText(s,ex))}</span>`:`<span class="chip miss">—</span>`).join("")}</p>
        <p>Target ${safe(targetLine(ex))}${ex.rir!==null?` · RIR ${ex.rir}`:""}</p>
      </section>`).join("")}
      ${skipped.length?`<p class="small-note">Skipped: ${safe(skipped.join(", "))}</p>`:""}
      ${missed.length?`<p class="small-note">Not logged: ${safe(missed.join(", "))}</p>`:""}</div></details>`;}).join(""):`<section class="empty"><h2>No finished workouts yet</h2><button class="button secondary" id="history-today" type="button">Go to Today</button></section>`}`;
  byId("history-today")?.addEventListener("click",()=>show("today"));
}

function render() {
  byId("today-view").hidden=pane!=="today";
  byId("history-view").hidden=pane!=="history";
  for(const tab of ["today","history"]) {
    if(pane===tab) byId(tab+"-tab").setAttribute("aria-current","page");
    else byId(tab+"-tab").removeAttribute("aria-current");
  }
  if(pane==="today") renderToday();
  else {renderDock();renderHistory();}
  syncLabel();
  void updateWake();
}

function show(view) {
  current=today();
  pane=view;
  if(view==="today") go(demo?START:current);
  else {render();window.scrollTo(0,0);void sendPending();}
  byId("main").focus({preventScroll:true});
}

function checkinFields() {
  const c=active.checkin;
  const seg=(field,value,label)=>`<button type="button" data-checkin="${field}:${value}" aria-pressed="${c[field]===value}">${label}</button>`;
  return `<div class="seg n3" role="group" aria-label="Knee"><span>Knee</span>${KNEE.map(v=>seg("knee",v,v)).join("")}</div>
    <div class="seg n2" role="group" aria-label="Lightheaded"><span>Lightheaded</span>${seg("dizzy",false,"no")}${seg("dizzy",true,"yes")}</div>
    ${c.dizzy?'<p class="alert">Stop heavy sets when it happens. If it recurs, get it checked before lifting heavy again.</p>':""}`;
}

function finish() {
  const done=countDone(active);
  const remaining=countSets(active)-done;
  if(!done) return;
  const coolLeft=active.cooldown.length-checked("cooldown");
  const notes=[remaining?`${remaining} unchecked ${remaining===1?"set":"sets"} won’t be saved.`:"",coolLeft?`Cool-down ${checked("cooldown")}/${active.cooldown.length}.`:""].filter(Boolean).join(" ");
  sheet("Finish workout",`${notes?`<p>${notes}</p>`:""}<div id="checkin">${checkinFields()}</div>
    <div class="dialog-actions">${cancel}<button id="confirm-finish" class="button primary" type="button">Save</button></div>`,close=>{
    let saving=false;
    byId("checkin").onclick=event=>{
      const button=event.target.closest("[data-checkin]");
      if(!button||saving||active.finishedAt) return;
      const [field,raw]=button.dataset.checkin.split(":");
      const value=raw==="true"?true:raw==="false"?false:raw;
      active.checkin[field]=active.checkin[field]===value?null:value;
      void saveLocal(active);
      byId("checkin").innerHTML=checkinFields();
      byId("checkin").querySelector(`[data-checkin="${button.dataset.checkin}"]`)?.focus();
    };
    byId("confirm-finish").onclick=async()=>{
      saving=true;
      byId("dialog-body").querySelectorAll("button").forEach(b=>b.disabled=true);
      active.finishedAt=new Date().toISOString();
      const stored=await saveLocal(active,"pending");
      close();
      if(!stored) {
        active.finishedAt=null;
        workouts.set(active.date,{workout:active,status:"draft"});
        announce("The workout wasn’t saved. Try finishing again.");
        render();
        return;
      }
      stopRest();
      pane="history";
      render();
      window.scrollTo(0,0);
      byId("main").focus({preventScroll:true});
      announce("Workout saved.");
      if(inFlight) await inFlight;
      void sendPending();
    };
  });
}

// ---------- Events ----------

const allowed=(value,min,max,whole)=>Number.isFinite(value)&&value>=min&&value<=max&&(!whole||Number.isInteger(value));
const parseKey=key=>{const [kind,i,n]=key.split("-");return {kind,i:Number(i),n:Number(n)};};

function rerenderFocus(selector) {
  renderToday();
  document.querySelector(selector)?.focus({preventScroll:true});
}
function advance(from) {
  const next=nextOpen();
  if(next===null || next===from) return false;
  openKey=next;
  renderToday();
  const heading=document.querySelector(`[data-open="${next}"]`);
  heading?.focus({preventScroll:true});
  heading?.scrollIntoView({behavior:"smooth",block:"start"});
  return true;
}

byId("today-view").addEventListener("input",event=>{
  const input=event.target;
  if(!input.dataset.key) return;
  const {kind,i,n}=parseKey(input.dataset.key);
  const ex=active.exercises[i];
  const set=ex[kind][n];
  const field=input.dataset.field, typed=numberOrNull(input.value);
  const value=field==="weight"?storedWeight(ex,typed):typed;
  const total=document.querySelector(`[data-total="${input.dataset.key}"]`);
  if(total&&field==="weight") total.textContent=totalWeight(ex,typed===null?null:value)??"";
  // A logged set can be corrected in place, but never left blank or invalid.
  if(set.done&&!(field==="weight"?typed>=0&&allowed(value,0,2000,false):allowed(value,1,3600,true))) return;
  set[field]=value;
  void saveLocal(active);
  if(set.done&&kind==="sets"&&field==="weight") refreshCarried(ex,i);
});
// Leaving a logged field with an invalid value shows the stored one again.
byId("today-view").addEventListener("change",event=>{
  const input=event.target;
  if(!input.dataset.key) return;
  const {kind,i,n}=parseKey(input.dataset.key);
  const set=active.exercises[i]?.[kind]?.[n];
  if(!set?.done) return;
  const field=input.dataset.field;
  input.value=(field==="weight"?entryWeight(active.exercises[i],set.weight):set[field])??"";
  const total=document.querySelector(`[data-total="${input.dataset.key}"]`);
  if(total&&field==="weight") total.textContent=totalWeight(active.exercises[i],set.weight)??"";
});
// Later unlogged sets suggest the last weight used, so a corrected weight carries forward.
function refreshCarried(ex,i) {
  ex.sets.forEach((set,m)=>{
    if(set.done) return;
    const field=document.querySelector(`[data-key="sets-${i}-${m}"][data-field="weight"]`);
    if(field) field.placeholder=entryWeight(ex,carriedWeight(ex,m))??"";
    const total=document.querySelector(`[data-total="sets-${i}-${m}"]`);
    if(total&&set.weight===null) total.textContent=totalWeight(ex,carriedWeight(ex,m))??"";
  });
}

async function logSet(key,button) {
  const {kind,i,n}=parseKey(key);
  const workout=active;
  const ex=workout.exercises[i];
  const set=ex[kind][n];
  const warm=kind==="warmups";
  const previous={...set};
  const previousTarget=ex.targetWeight;
  let feedback;
  if(set.done) {
    set.done=false;
    feedback="Set unchecked.";
  } else {
    const reps=set.reps??(warm?ex.ramp?.[n]?.reps:ex.targetReps);
    const weight=set.weight??(warm?rampWeights(ex)[n]:carriedWeight(ex,n));
    const field=name=>document.querySelector(`[data-key="${key}"][data-field="${name}"]`);
    if(ex.unit==="lb"&&!(allowed(weight,0,2000,false)&&entryWeight(ex,weight)>=0)) {
      announce("Enter a weight between 0 and 2,000 lb.");
      field("weight")?.focus();
      return;
    }
    if(!allowed(reps,1,3600,true)) {
      announce("Enter a whole number of reps.");
      field("reps")?.focus();
      return;
    }
    Object.assign(set,{done:true,reps,weight:ex.unit==="lb"?weight:null});
    if(!warm&&ex.unit==="lb"&&ex.targetWeight===null) ex.targetWeight=weight;
    feedback=warm?"Warm-up set logged.":`Set ${n+1} logged. ${ex.sets.filter(item=>item.done).length} of ${ex.sets.length}.`;
  }
  button.disabled=true;
  if(!await saveLocal(workout)) {
    Object.assign(set,previous);
    ex.targetWeight=previousTarget;
    workouts.set(workout.date,{workout:structuredClone(workout),status:"draft"});
    button.disabled=false;
    return;
  }
  if(active!==workout || pane!=="today" || workout.finishedAt) return;
  announce(feedback);
  void updateWake();
  if(set.done&&!warm) {
    if(countDone(workout)<countSets(workout)) startRest(ex.rest); else stopRest();
    if(rirDue(ex)) {announce(`${feedback} Log reps in reserve.`);rerenderFocus(`[data-rir="${i}-${ex.rir??2}"]`);return;}
    if(exerciseDone(ex)&&advance(i)) return;
  }
  rerenderFocus(`[data-log="${key}"]`);
}

byId("today-view").addEventListener("click",async event=>{
  const button=event.target.closest("button");
  if(!button || active.finishedAt) return;
  const data=button.dataset;
  if(data.open!==undefined) {
    const key=/^\d+$/.test(data.open)?Number(data.open):data.open;
    openKey=openKey===key?null:key;
    rerenderFocus(`[data-open="${data.open}"]`);
  } else if(data.target!==undefined) editTargets(Number(data.target));
  else if(data.log!==undefined) await logSet(data.log,button);
  else if(data.check!==undefined) {
    const [list,i]=data.check.split("-");
    const item=active[list][Number(i)];
    item.done=!item.done;
    void saveLocal(active);
    void updateWake();
    // Advance only when nothing is left, so optional items (pogo hops) aren't skipped past.
    const complete=active[list].every(x=>x.done);
    if(item.done&&complete&&list==="warmup"&&advance(list)) return;
    rerenderFocus(`[data-check="${data.check}"]`);
  } else if(data.all!==undefined) {
    const list=data.all;
    lists()[list].forEach((x,k)=>{if(!x.optional) active[list][k].done=true;});
    void saveLocal(active);
    void updateWake();
    announce(list==="warmup"?"Warm-up checked.":"Cool-down checked.");
    if(list==="warmup"&&advance(list)) return;
    renderToday();
  } else if(data.rir!==undefined) {
    const [i,v]=data.rir.split("-").map(Number);
    const ex=active.exercises[i];
    const wasDue=rirDue(ex);
    ex.rir=ex.rir===v?null:v;
    void saveLocal(active);
    if(wasDue&&ex.rir!==null&&advance(i)) return;
    rerenderFocus(`[data-rir="${data.rir}"]`);
  } else if(data.skip!==undefined) {
    const i=Number(data.skip);
    const ex=active.exercises[i];
    ex.skipped=!ex.skipped;
    void saveLocal(active);
    announce(ex.skipped?"Exercise skipped.":"Exercise restored.");
    if(ex.skipped&&advance(i)) return;
    rerenderFocus(`[data-skip="${i}"]`);
  } else if(data.swap!==undefined) {
    const i=Number(data.swap);
    const ex=active.exercises[i];
    const initial=prescription(date).exercises[i];
    const replacement=ex.id===initial.id?initial.alternate:initial;
    active.exercises[i]=makeExercise(replacement,date,recent());
    void saveLocal(active);
    announce(`Changed to ${replacement.name}.`);
    rerenderFocus(`[data-open="${i}"]`);
  }
});

byId("today-tab").onclick=()=>show("today");
byId("history-tab").onclick=()=>show("history");
byId("sync").onclick=()=>{
  if(network==="auth"){location.assign("/?reauth=1");return;}
  const unsynced=[...workouts.values()].some(entry=>entry.status!=="synced"&&entry.workout.finishedAt);
  const status=message||(network==="offline"?"Offline. Finished workouts sync when you reconnect.":unsynced?"Some finished workouts are only on this phone.":"Everything is synced.");
  sheet("Status",`<p>${safe(status)}</p>
    <div class="seg n2" role="group" aria-label="Rest timer sound"><span>Rest sound</span><button type="button" id="sound-on" aria-pressed="${sound}">on</button><button type="button" id="sound-off" aria-pressed="${!sound}">off</button></div>
    <div class="dialog-actions">
      ${!demo&&!unsynced?'<button id="logout" class="button secondary" type="button">Sign out</button>':""}
      <button id="close-dialog" class="button secondary" type="button">Close</button>
      <button id="retry" class="button primary" type="button">Sync now</button></div>`,close=>{
    byId("retry").onclick=()=>{close();void sendPending();};
    const setSound=on=>{
      sound=on;
      try{localStorage.setItem("restSound",on?"on":"off");}catch{}
      byId("sound-on").setAttribute("aria-pressed",on);byId("sound-off").setAttribute("aria-pressed",!on);
      if(on){unlockAudio();beep();}
    };
    byId("sound-on").onclick=()=>setSound(true);
    byId("sound-off").onclick=()=>setSound(false);
    byId("logout")?.addEventListener("click",async()=>{
      try {
        await disk.clear();
        await Promise.all((await caches.keys()).filter(key=>key.startsWith("workout-shell-")).map(key=>caches.delete(key)));
        location.assign("/cdn-cgi/access/logout");
      } catch {announce("Couldn’t clear this device. Try again.");}
    });
  });
};
window.addEventListener("online",()=>{void sendPending();});
document.addEventListener("pointerdown",unlockAudio,{passive:true});
// Hide the bottom dock while the iOS keyboard is up so it doesn't cover the set being edited.
document.addEventListener("focusin",event=>{if(event.target.matches?.("input")) document.body.classList.add("typing");});
document.addEventListener("focusout",event=>{if(event.target.matches?.("input")) document.body.classList.remove("typing");});
window.addEventListener("offline",()=>{network="offline";syncLabel();});
function onResume() {
  const newDate=today();
  const followToday=date===current;
  if(newDate!==current) {
    current=newDate;
    if(followToday && pane==="today" && !demo) go(current);
  }
  updateRest();
  void updateWake();
  void sendPending();
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden) onResume();});
window.addEventListener("focus",onResume);

async function start() {
  if(new URLSearchParams(location.search).has("reauth")) window.history.replaceState(null,"","/");
  try {for(const entry of await disk.all()) {upgrade(entry.workout);workouts.set(entry.workout.date,entry);}}
  catch {diskFailed=true;}
  go(date);
  if("serviceWorker" in navigator) {
    try { await navigator.serviceWorker.register("/sw.js"); }
    catch { message="Offline mode couldn’t be enabled. Keep this tab open until you reconnect."; }
  }
  if(navigator.storage?.persist) void navigator.storage.persist().catch(()=>{});
  void sendPending();
}
void start();
