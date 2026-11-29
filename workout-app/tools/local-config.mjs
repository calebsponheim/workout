import {readFile,writeFile} from "node:fs/promises";
const root=new URL("../",import.meta.url);
const config=JSON.parse(await readFile(new URL("wrangler.jsonc",root),"utf8"));
delete config.routes;
await writeFile(new URL("wrangler.local.json",root),JSON.stringify(config,null,2)+"\n");
