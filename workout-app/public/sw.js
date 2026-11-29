const NAME="workout-shell-v11";
const FILES=["/","/styles.css","/app.js","/plan.js","/store.js","/wake.js","/theme.js","/fonts/DepartureMono-Regular.woff2","/manifest.webmanifest","/icon-180.png","/icon-192.png","/icon-512.png"];
self.addEventListener("install",event=>event.waitUntil((async()=>{
  const cache=await caches.open(NAME);
  const items=await Promise.all(FILES.map(async path=>{
    const response=await fetch(path,{cache:"reload",redirect:"error"});
    if(!response.ok) throw new Error("Sign in to enable offline workouts.");
    return [path,response];
  }));
  await Promise.all(items.map(([path,response])=>cache.put(path,response)));
  await self.skipWaiting();
})()));
self.addEventListener("activate",event=>event.waitUntil((async()=>{
  await Promise.all((await caches.keys()).filter(key=>key.startsWith("workout-shell-")&&key!==NAME).map(key=>caches.delete(key)));
  await self.clients.claim();
})()));
self.addEventListener("fetch",event=>{
  const req=event.request;
  const url=new URL(req.url);
  if(url.origin!==location.origin || req.method!=="GET" || url.searchParams.has("reauth")) return;
  if(req.mode==="navigate" && url.pathname==="/") {
    event.respondWith((async()=>{
      const cached=await caches.match("/");
      return cached||fetch(req);
    })());
  } else if(FILES.includes(url.pathname)) {
    event.respondWith((async()=>await caches.match(url.pathname)||fetch(req))());
  }
});
