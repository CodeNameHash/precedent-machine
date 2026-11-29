#!/usr/bin/env node
// span locator: prints char offsets of a literal substring in a cached filing.
'use strict';
const { filingText, sanitizeQuote } = require('./lib-plan');
const [slug, fv, needle, ctx] = process.argv.slice(2);
const t = filingText(slug, fv);
let i = -1; let n = 0;
while ((i = t.indexOf(needle, i + 1)) !== -1) {
  n += 1;
  const end = i + needle.length;
  console.log(`--- hit ${n}: [${i}, ${end}]  len=${needle.length}`);
  console.log(JSON.stringify(sanitizeQuote(t.slice(i, end))));
  if (ctx) console.log('CTX:', JSON.stringify(t.slice(Math.max(0, i - Number(ctx)), end + Number(ctx))));
}
if (!n) console.log('NOT FOUND');
