// Display mode: "el" (electroluminescent, dark) or "eink" (reflective, light).
// Loaded as a blocking classic script so the theme is set before first paint.
(()=>{
  const KEY="display";
  const COLORS={el:"#000000",eink:"#d6d9da"};
  const root=document.documentElement;
  const media=matchMedia("(prefers-color-scheme: dark)");
  const system=()=>media.matches?"el":"eink";
  let saved=null;
  try{saved=localStorage.getItem(KEY);}catch{}
  if(saved!=="el"&&saved!=="eink") saved=null;

  function apply(mode){
    root.dataset.display=mode;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content",COLORS[mode]);
    const label=document.getElementById("theme-text");
    if(label) label.textContent=mode==="el"?"el":"e-ink";
    document.getElementById("theme")?.setAttribute("aria-label",`Display: ${mode==="el"?"dark":"light"}. Switch to ${mode==="el"?"light":"dark"}.`);
  }
  apply(saved||system());
  media.addEventListener("change",()=>{if(!saved) apply(system());});

  document.addEventListener("DOMContentLoaded",()=>{
    apply(root.dataset.display);
    document.getElementById("theme").addEventListener("click",()=>{
      saved=root.dataset.display==="el"?"eink":"el";
      try{localStorage.setItem(KEY,saved);}catch{}
      // E-ink style full-refresh flash (on <html>, so the fixed dock doesn't jump).
      if(!matchMedia("(prefers-reduced-motion: reduce)").matches){
        root.classList.remove("refresh");
        void root.offsetWidth;
        root.classList.add("refresh");
      }
      apply(saved);
    });
  });
})();
