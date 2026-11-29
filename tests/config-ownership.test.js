'use strict';
// Configuration ownership. `.env.local.template` is the single list of the
// environment variables the application reads; credential variables may be
// read only by their owner modules. See docs/governance/adr/0003-*.md.
//
// A read is `process.env.NAME`, `env.NAME` or `env['NAME']` in lib/, pages/ or
// components/ (many modules take an injected `env` defaulting to process.env).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const READ = /\benv(?:\.([A-Z][A-Z0-9_]{2,})\b|\[\s*['"]([A-Z][A-Z0-9_]{2,})['"]\s*\])/g;
// Set by the platform or the shell, not by an operator.
const PLATFORM = new Set(['NODE_ENV', 'VERCEL', 'VERCEL_ENV', 'VERCEL_URL', 'PATH']);

// Credential and connection variables, and the only files that may read them.
const CREDENTIAL_OWNERS = {
  SUPABASE_URL: ['lib/pg.js', 'lib/server/env.js'],
  SUPABASE_SERVICE_ROLE_KEY: ['lib/server/env.js'],
  SUPABASE_ANON_KEY: ['lib/server/env.js'],
  SUPABASE_DB_URL: ['lib/pg.js'],
  SUPABASE_DB_PASSWORD: ['lib/pg.js'],
  PM_SUPABASE_URL: ['lib/pm.js'],
  PM_SUPABASE_ANON_KEY: ['lib/pm.js'],
  PM_SUPABASE_SERVICE_ROLE_KEY: ['lib/pm.js'],
  ANTHROPIC_API_KEY: ['lib/extract/llm.js'],
  OPENAI_API_KEY: ['lib/server/ordinary-analysis-semantic-runtime.js'],
  CRON_SECRET: ['pages/api/cron/retry-pm-misses.js'],
  STORYLINES_REVIEWER_CREDENTIALS_JSON: ['lib/server/phase1b-review-route.js'],
  STORYLINES_REVIEW_SUPABASE_URL: ['lib/server/phase1b-review-store.js'],
  STORYLINES_REVIEW_SUPABASE_SERVICE_ROLE_KEY: ['lib/server/phase1b-review-store.js'],
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: ['lib/server/ordinary-analysis-job-store.js'],
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: ['lib/server/ordinary-analysis-job-store.js']
};
const CREDENTIAL_NAME = /KEY|SECRET|PASSWORD|CREDENTIAL|TOKEN|SUPABASE_URL|DB_URL/;

function sourceFiles(directory, files = []) {
  for (const entry of fs.readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
    const relative = directory + '/' + entry.name;
    if (entry.isDirectory()) sourceFiles(relative, files);
    else if (/\.(c|m)?jsx?$|\.tsx?$/.test(entry.name)) files.push(relative);
  }
  return files;
}

const reads = new Map();
for (const file of ['lib', 'pages', 'components'].flatMap(directory => sourceFiles(directory))) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  for (const match of text.matchAll(READ)) {
    const name = match[1] || match[2];
    if (!reads.has(name)) reads.set(name, new Set());
    reads.get(name).add(file);
  }
}
const template = new Set([...fs.readFileSync(path.join(ROOT, '.env.local.template'), 'utf8')
  .matchAll(/^#?\s*([A-Z][A-Z0-9_]{2,})=/gm)].map(match => match[1]));

test('every environment variable the application reads is listed in .env.local.template', () => {
  const missing = [...reads.keys()].filter(name => !PLATFORM.has(name) && !template.has(name)).sort();
  assert.deepEqual(missing, []);
});

test('every variable in .env.local.template is still read by application code or a script', () => {
  const scriptText = fs.readdirSync(path.join(ROOT, 'scripts'))
    .filter(name => /\.(c|m)?js$/.test(name)).map(name => fs.readFileSync(path.join(ROOT, 'scripts', name), 'utf8')).join('\n');
  const stale = [...template].filter(name => !reads.has(name) && !scriptText.includes(name)).sort();
  assert.deepEqual(stale, []);
});

test('credential variables are read only by their owner modules', () => {
  const unowned = [...reads.keys()].filter(name => CREDENTIAL_NAME.test(name) && !CREDENTIAL_OWNERS[name]).sort();
  assert.deepEqual(unowned, [], 'credential-like variable without a recorded owner');
  for (const [name, owners] of Object.entries(CREDENTIAL_OWNERS)) {
    assert.deepEqual([...(reads.get(name) || [])].sort(), [...owners].sort(), `${name} owners changed`);
  }
});

test('no NEXT_PUBLIC_ variable is read: nothing is exposed to the browser bundle by name', () => {
  assert.deepEqual([...reads.keys()].filter(name => name.startsWith('NEXT_PUBLIC_')), []);
});
