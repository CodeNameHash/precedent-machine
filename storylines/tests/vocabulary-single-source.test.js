'use strict';
// Vocabulary single source. The Postgres enums in the applied migrations are
// the authority for the legacy event vocabulary; lib/extract/constants.js is
// its one JavaScript mirror. Copies elsewhere must derive from it, or their
// known drift is pinned here until the owner approves aligning them
// (docs/governance/TASK-POOL.md, "Pending owner confirmation").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const MIGRATION_DIRECTORIES = ['migrations', 'supabase/migrations'];

function sqlFiles(directory, files = []) {
  const absolute = path.join(ROOT, directory);
  if (!fs.existsSync(absolute)) return files;
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const relative = directory + '/' + entry.name;
    if (entry.isDirectory()) { if (!/_down$/.test(entry.name)) sqlFiles(relative, files); }
    else if (entry.name.endsWith('.sql') && !/_down\.sql$|\.down\.sql$/.test(entry.name)) files.push(relative);
  }
  return files;
}

function enumsFromMigrations() {
  const enums = new Map();
  const files = MIGRATION_DIRECTORIES.flatMap(directory => sqlFiles(directory)).sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/--[^\n]*/g, '');
    for (const match of sql.matchAll(/create\s+type\s+(?:public\.)?(\w+)\s+as\s+enum\s*\(([\s\S]*?)\)\s*;/gi)) {
      enums.set(match[1], [...match[2].matchAll(/'([^']+)'/g)].map(value => value[1]));
    }
    for (const match of sql.matchAll(/alter\s+type\s+(?:public\.)?(\w+)\s+add\s+value\s+(?:if\s+not\s+exists\s+)?'([^']+)'/gi)) {
      assert(enums.has(match[1]), `${file} alters unknown enum ${match[1]}`);
      if (!enums.get(match[1]).includes(match[2])) enums.get(match[1]).push(match[2]);
    }
  }
  return enums;
}

const enums = enumsFromMigrations();
const extract = require('../lib/extract/constants');
const sorted = values => [...values].sort();

test('lib/extract/constants.js mirrors each migration enum exactly', () => {
  for (const [name, exported] of [['event_type', 'EVENT_TYPES'], ['actor_role', 'ACTOR_ROLES'],
    ['relationship_type', 'RELATIONSHIP_TYPES'], ['arrangement_type', 'ARRANGEMENT_TYPES']]) {
    assert(enums.has(name), `enum ${name} not found in migrations`);
    assert.equal(new Set(extract[exported]).size, extract[exported].length, `${exported} has duplicates`);
    assert.deepEqual(sorted(extract[exported]), sorted(enums.get(name)), `${exported} differs from enum ${name}`);
  }
});

test('the UI actor-role list is the extract list, not a copy', () => {
  assert.equal(require('../lib/ui/constants').ACTOR_ROLES, extract.ACTOR_ROLES);
});

// Known drift awaiting owner approval: aligning these lists changes the
// review-chronology prompt and the correction form's options.
const PENDING_EVENT_TYPE_GAP = ['comments_shared', 'document_agreed', 'draft_shared', 'exclusivity_extended'];

test('UI event-type copies are enum subsets missing only the pinned pending values', () => {
  const database = enums.get('event_type');
  const copies = {
    'lib/ui/constants.js EVENT_TYPES': require('../lib/ui/constants').EVENT_TYPES,
    'components/CorrectEvent.js EVENT_TYPE_OPTIONS': (() => {
      const source = fs.readFileSync(path.join(ROOT, 'components/CorrectEvent.js'), 'utf8');
      const body = /export const EVENT_TYPE_OPTIONS = \[([\s\S]*?)\];/.exec(source);
      assert(body, 'EVENT_TYPE_OPTIONS literal not found');
      return [...body[1].matchAll(/'([^']+)'/g)].map(value => value[1]);
    })()
  };
  for (const [name, values] of Object.entries(copies)) {
    assert.deepEqual(values.filter(value => !database.includes(value)), [], `${name} has values outside the enum`);
    assert.deepEqual(sorted(database.filter(value => !values.includes(value))), PENDING_EVENT_TYPE_GAP,
      `${name} drift changed: align it with lib/extract/constants.js or update the pending record`);
  }
});
