#!/usr/bin/env node
// Debug tool for the TOC-vs-body disambiguation rule (spec: WP2-ingest.md
// "Multiple occurrences"). Shows every heading matching a section pattern and
// the body-run score the locator assigns to each occurrence.
// Usage: node scripts/find-section-longest-run.js <normalized.txt> <section_name>

const fs = require('node:fs');
const { parseHeadings } = require('../lib/normalize');
const { matchedSectionName, SECTION_NAMES } = require('../lib/locate-sections');

const [file, sectionName] = process.argv.slice(2);
if (!file || !SECTION_NAMES.includes(sectionName)) {
  console.error(`Usage: find-section-longest-run.js <normalized.txt> <${SECTION_NAMES.join('|')}>`);
  process.exit(1);
}

const text = fs.readFileSync(file, 'utf8');
const headings = parseHeadings(text);
const rows = [];
for (let i = 0; i < headings.length; i += 1) {
  if (matchedSectionName(headings[i].text) !== sectionName) continue;
  const next = headings[i + 1];
  const run = (next ? next.start : text.length) - headings[i].end;
  rows.push({ index: i, start: headings[i].start, level: headings[i].level, run, text: headings[i].text });
}
rows.sort((a, b) => b.run - a.run);
console.log(JSON.stringify(rows, null, 2));
if (rows.length) console.log(`\nWinner (longest run): "${rows[0].text}" at char ${rows[0].start}`);
