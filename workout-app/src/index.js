import { prescription, warmupFor, cooldownFor, KNEE } from "../public/plan.js";

const MAX_PAYLOAD=48_000;
const decoder=new TextDecoder();
let accessKeys;

function decode(value) {
  return Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/")),char=>char.charCodeAt(0));
}

async function signedIn(request, env) {
  const url=new URL(request.url);
  if((env.LOCAL_PREVIEW==="1" || env.LOCAL_PREVIEW===1) && ["localhost","127.0.0.1"].includes(url.hostname)) return true;
  const token=request.headers.get("Cf-Access-Jwt-Assertion");
  if(!token || !env.ACCESS_ISSUER || !env.ACCESS_AUD) return false;
  try {
    const parts=token.split(".");
    if(parts.length!==3) return false;
    const [header,payload,signature]=parts;
    const meta=JSON.parse(decoder.decode(decode(header)));
    const claims=JSON.parse(decoder.decode(decode(payload)));
    const seconds=Math.floor(Date.now()/1000);
    if(meta.alg!=="RS256" || claims.iss!==env.ACCESS_ISSUER || !Array.isArray(claims.aud) || !claims.aud.includes(env.ACCESS_AUD)
        || !claims.sub || !claims.email || !Number.isInteger(claims.exp) || claims.exp<=seconds || claims.nbf>seconds) return false;
    if(accessKeys?.issuer!==env.ACCESS_ISSUER || accessKeys.expires<=Date.now() || !accessKeys.keys.some(key=>key.kid===meta.kid)) {
      const response=await fetch(env.ACCESS_ISSUER+"/cdn-cgi/access/certs");
      if(!response.ok) return false;
      const data=await response.json();
      accessKeys={issuer:env.ACCESS_ISSUER,keys:data.keys,expires:Date.now()+600_000};
    }
    const jwk=accessKeys.keys.find(key=>key.kid===meta.kid);
    if(!jwk) return false;
    const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
    return crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,decode(signature),new TextEncoder().encode(header+"."+payload));
  } catch {
    return false;
  }
}

function json(data,status=200) {
  return Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
}
const numberIn=(x,min,max)=>typeof x==="number" && Number.isFinite(x) && x>=min && x<=max;
const integerIn=(x,min,max)=>Number.isInteger(x) && numberIn(x,min,max);

// Rebuild a checklist from the plan, keeping only the client's done flags.
function checklist(items,entries=[]) {
  if(!Array.isArray(entries)) return null;
  const done=new Set(entries.filter(item=>item?.done===true).map(item=>item.id));
  return items.map(({id})=>({id,done:done.has(id)}));
}

function normalize(workout) {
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
    const ramp=entry.warmups??[];
    if(!Array.isArray(ramp) || ramp.length>standard.ramp.length) return null;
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
  const check=workout.checkin??{};
  if(typeof check!=="object" || !(check.knee==null || KNEE.includes(check.knee)) || !(check.dizzy==null || typeof check.dizzy==="boolean")) return null;
  const checkin={knee:check.knee??null,dizzy:check.dizzy??null};
  return {id:workout.id,date:workout.date,label:config.label,phase:config.phase,week:config.week,finishedAt:new Date(workout.finishedAt).toISOString(),warmup,cooldown,checkin,exercises};
}

async function readBody(request) {
  if(!request.body) return null;
  const reader=request.body.getReader();
  const bodyDecoder=new TextDecoder();
  let size=0,body="";
  while(true) {
    const next=await reader.read();
    if(next.done) break;
    size+=next.value.byteLength;
    if(size>MAX_PAYLOAD) {
      await reader.cancel();
      return null;
    }
    body+=bodyDecoder.decode(next.value,{stream:true});
  }
  body+=bodyDecoder.decode();
  try {return JSON.parse(body);} catch {return null;}
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    const api=url.pathname.startsWith("/api/");
    if(!await signedIn(request,env)) {
      return api?json({error:"Sign in again to sync."},401):new Response("Sign in through Cloudflare Access to open the workout log.",{status:401,headers:{"Cache-Control":"no-store"}});
    }
    try {
      if(url.pathname==="/api/workouts" && request.method==="GET") {
        const {results}=await env.DB.prepare("SELECT payload FROM workouts ORDER BY workout_date DESC LIMIT 150").all();
        return json({workouts:results.map(row=>JSON.parse(row.payload))});
      }
      if(url.pathname==="/api/workouts" && request.method==="POST") {
        if(request.headers.get("Origin")!==url.origin ||
          !/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type")||"")) return json({error:"Open the workout app to sync."},403);
        const workout=normalize(await readBody(request));
        if(!workout) return json({error:"This workout contains an invalid set or target."},400);
        const payload=JSON.stringify(workout);
        const {meta}=await env.DB.prepare("INSERT INTO workouts (workout_date,workout_id,finished_at,payload) VALUES (?,?,?,?) ON CONFLICT DO NOTHING")
          .bind(workout.date,workout.id,workout.finishedAt,payload).run();
        if(!meta.changes) {
          const existing=await env.DB.prepare("SELECT payload FROM workouts WHERE workout_date=? AND workout_id=?").bind(workout.date,workout.id).first();
          if(existing?.payload!==payload) return json({error:"A workout for this date is already in History. This copy is still on this phone."},409);
        }
        return json({ok:true});
      }
      if(api) return json({error:"Unknown request."},404);
      if(request.method!=="GET" && request.method!=="HEAD") return new Response(null,{status:405});
      const asset=await env.ASSETS.fetch(request);
      const headers=new Headers(asset.headers);
      headers.set("X-Content-Type-Options","nosniff");
      headers.set("Referrer-Policy","no-referrer");
      headers.set("X-Robots-Tag","noindex, nofollow");
      headers.set("Cache-Control","private, no-cache");
      headers.set("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      return new Response(asset.body,{status:asset.status,headers});
    } catch (error) {
      console.error(JSON.stringify({event:"workout_request_failed",path:url.pathname,type:error?.name}));
      return json({error:"The server couldn’t save this workout. Try again when connected."},500);
    }
  },
};
