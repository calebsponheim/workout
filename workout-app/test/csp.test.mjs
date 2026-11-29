import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

// The Worker sends CSP style-src 'self' / script-src 'self': inline style or
// script attributes in rendered markup are silently blocked in the browser.
for (const file of ["../public/app.js", "../public/index.html"]) {
  test(`${file.split("/").at(-1)} has no inline style/script attributes`, () => {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(src, /\sstyle=["']/);
    assert.doesNotMatch(src, /\son[a-z]+=["']/);
    assert.doesNotMatch(src, /<script(?![^>]*\ssrc=)[^>]*>/);
  });
}
