// Package the same authenticated Worker and public assets for a multipart API upload.
import { build } from "esbuild";
import { readdir, readFile, mkdir } from "node:fs/promises";

const origin = new URL("../", import.meta.url);
const publicDir = new URL("public/", origin);
const types = {html:"text/html; charset=utf-8", css:"text/css; charset=utf-8", js:"text/javascript; charset=utf-8", png:"image/png", webmanifest:"application/manifest+json", woff2:"font/woff2"};
const assets = {};
for (const entry of await readdir(publicDir,{recursive:true,withFileTypes:true})) {
  if (!entry.isFile()) continue;
  const file = new URL(entry.parentPath + "/" + entry.name, "file://").pathname.slice(publicDir.pathname.length);
  const type = types[file.split(".").at(-1)];
  if (!type) throw new Error("No content type for " + file);
  const bytes = await readFile(new URL(file,publicDir));
  assets["/"+file] = [type,bytes.toString("base64")];
}
const contents = `
import app from "./src/index.js";
const fileTable = ${JSON.stringify(assets)};
const ASSETS = {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const file = fileTable[path === "/" ? "/index.html" : path];
    if (!file) return new Response(null,{status:404});
    const body = request.method === "HEAD" ? null : Uint8Array.from(atob(file[1]),value=>value.charCodeAt(0));
    return new Response(body,{headers:{"Content-Type":file[0]}});
  }
};
export default { fetch(request,env) {
  return app.fetch(request,{DB:env.DB,ACCESS_ISSUER:env.ACCESS_ISSUER,ACCESS_AUD:env.ACCESS_AUD,ASSETS});
}};
`;
await mkdir(new URL("dist/",origin),{recursive:true});
await build({stdin:{contents,resolveDir:origin.pathname,sourcefile:"upload.mjs"},bundle:true,minify:true,format:"esm",outfile:"dist/worker.js"});
