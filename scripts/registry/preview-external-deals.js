'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { parseArgs } = require('node:util');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { companyIdentity } = require('../../storylines/lib/storylines/company-identity');
const { WINDOW_DAYS } = require('../../storylines/lib/resolve-deal');

const DEFAULT_CATALOG = path.join(__dirname, '../../storylines/server-data/acquisition-intake.json');
const HELP = `node scripts/registry/preview-external-deals.js --input export.csv [--columns columns.json] [--catalog catalogue.json]

Stream a UTF-8 CSV (Python 3), or read a JSON array into memory. Output is JSON Lines.
Rows flag duplicate external IDs and conflicting supplied facts. The final summary
reports their counts and the SHA-256 of the exact input bytes read.
Treat the preview as complete only when the command succeeds and prints that summary.

Default columns are target, acquirer, announced_on. Map literal headers using e.g.
{"target":"Target Name","acquirer":"Buyer","announced_on":"Announcement","external_id":"Vendor ID",
 "facts":{"one_day_premium":"1-day premium","target_counsel":"Target law firms"}}
Use an ISO date (YYYY-MM-DD). For a mixed feed, set deal_type and eligible_types
together, e.g. "deal_type":"Category","eligible_types":["Acquisition","Merger"].
An optional transaction_id column, when mapped,
must agree with the reference reading. All input columns retain their source values.

The default reference is the committed Sale Process acquisition intake. Supply any
{"deals":[{"key":"...","target":"...","acquirer":"...","announced_on":"YYYY-MM-DD"}]}
catalogue, optionally with transaction_id or source_document_id. An intake key
is local to that catalogue. A matching result always requires human review.`;

function digest(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function partyKey(value) {
  if (typeof value !== 'string') return null;
  // Drop trailing legal forms before applying the existing named-party aliases.
  // Preserve distinguishing business names and non-Latin characters.
  const name = value.trim().replace(/(?:[,\s]+(?:incorporated|inc|corp(?:oration)?|company|ltd|limited|llc|plc)\.?)+$/i, '').trim();
  const party = companyIdentity(name);
  if (!party || party.anonymous) return null;
  return party.name.normalize('NFC').toLowerCase().replace(/[.,]/gu, '').replace(/[-\s]+/gu, ' ').trim() || null;
}

function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? +date / 86400000 : null;
}

function catalogue(records) {
  if (!Array.isArray(records)) throw Error('Catalogue must contain a deals array');
  const keys = new Set(), transactionIds = new Set(), byTarget = new Map();
  for (const row of records) {
    const target = partyKey(row.target), buyer = partyKey(row.acquirer), date = day(row.announced_on);
    if (!target || !buyer || date === null || typeof row.key !== 'string' || !row.key.trim()) {
      throw Error('Invalid catalogue deal identity: ' + JSON.stringify(row.key));
    }
    if (keys.has(row.key) || (row.transaction_id && transactionIds.has(row.transaction_id))) {
      throw Error('Duplicate catalogue key or transaction ID: ' + row.key);
    }
    keys.add(row.key);
    if (row.transaction_id) transactionIds.add(row.transaction_id);
    if (!byTarget.has(target)) byTarget.set(target, []);
    byTarget.get(target).push({ row, buyer, date });
  }
  return byTarget;
}

function columns(config = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('Expected a JSON column map');
  const {facts = {}, eligible_types, ...identity} = config;
  if (identity.deal_type !== undefined || eligible_types !== undefined) {
    if (typeof identity.deal_type !== 'string' || !Array.isArray(eligible_types) || !eligible_types.length
      || eligible_types.some(type => typeof type !== 'string' || !type.trim())) {
      throw Error('A mapped deal_type requires a nonempty eligible_types list');
    }
  }
  const allowed = new Set(['target','acquirer','announced_on','transaction_id','external_id','deal_type']);
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)
    || Object.keys(identity).some(key => !allowed.has(key))
    || [...Object.values(identity), ...Object.values(facts)].some(name => typeof name !== 'string' || !name.trim())) {
    throw Error('Invalid column mapping (see --help)');
  }
  return { target:'target', acquirer:'acquirer', announced_on:'announced_on', ...identity, eligible_types, facts };
}

function match(row, config, references) {
  if (config.deal_type && !config.eligible_types.includes(row[config.deal_type])) return {status:'TYPE_OUT_OF_SCOPE', candidates:[]};
  const target = partyKey(row[config.target]), buyer = partyKey(row[config.acquirer]), date = day(row[config.announced_on]);
  if (!target || !buyer || date === null) return { status:'INSUFFICIENT_IDENTITY', candidates:[] };
  const nearby = (references.get(target) || []).filter(candidate =>
    candidate.buyer === buyer && Math.abs(candidate.date - date) <= WINDOW_DAYS);
  const suppliedId = config.transaction_id && row[config.transaction_id];
  const compatible = suppliedId ? nearby.filter(c => c.row.transaction_id === suppliedId) : nearby;
  const candidates = (compatible.length ? compatible : nearby).map(({row: ref}) => ({
    key:ref.key, target:ref.target, acquirer:ref.acquirer, announced_on:ref.announced_on,
    transaction_id:ref.transaction_id || null, source_document_id:ref.source_document_id || null
  }));
  if (suppliedId && !compatible.length) return {status:'ID_CONFLICT', candidates};
  if (!compatible.length) return {status:'UNMATCHED', candidates};
  return {status:compatible.length === 1 ? 'POSSIBLE_MATCH' : 'AMBIGUOUS', candidates};
}

async function* readRows(filename, hash, config) {
  if (path.extname(filename).toLowerCase() === '.json') {
    // Keep JSON numbers in their original decimal representation, including
    // long identifiers and trailing zeroes in vendor-reported percentages.
    const bytes = fs.readFileSync(filename);
    hash.update(bytes);
    const rows = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes), (_, v, ctx) =>
      typeof v === 'number' ? JSON.rawJSON(ctx.source) : v);
    if (!Array.isArray(rows)) throw Error('JSON export must be an array of records');
    yield* rows;
    return;
  }
  if (path.extname(filename).toLowerCase() !== '.csv') throw Error('Expected a .csv or .json export');
  const {facts, eligible_types, ...identityColumns} = config;
  const headers = new Set([...Object.values(identityColumns), ...Object.values(facts)]);
  const child = spawn('python3', [path.join(__dirname, 'csv-to-json-lines.py'), ...headers], {stdio:['pipe','pipe','inherit']});
  // Feed the same bytes to the digest and the CSV decoder. The source hash is
  // emitted after successful decoding, so a partial stream has no summary.
  const hashing = new Transform({
    transform(chunk, encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    }
  });
  const completion = Promise.allSettled([
    once(child, 'close'),
    pipeline(fs.createReadStream(filename), hashing, child.stdin)
  ]);
  try {
    for await (const line of readline.createInterface({input:child.stdout, crlfDelay:Infinity})) yield JSON.parse(line);
    const [exit, input] = await completion;
    if (exit.status === 'rejected') throw exit.reason;
    if (exit.value[0] !== 0) throw Error('CSV decoding failed');
    if (input.status === 'rejected') throw input.reason;
  } finally {
    child.kill();
  }
}

async function emit(record) {
  if (!process.stdout.write(JSON.stringify(record) + '\n')) await once(process.stdout, 'drain');
}

async function main(args = process.argv.slice(2), write = emit) {
  const {values} = parseArgs({args, options:{input:{type:'string'},columns:{type:'string'},catalog:{type:'string'},help:{type:'boolean'}}});
  if (values.help) { console.log(HELP); return; }
  if (!values.input) throw Error(HELP);
  const config = columns(values.columns ? JSON.parse(fs.readFileSync(values.columns,'utf8')) : {});
  const referencePath = values.catalog || DEFAULT_CATALOG;
  const referenceBytes = fs.readFileSync(referencePath);
  const references = catalogue(JSON.parse(referenceBytes).deals);
  const sourceHash = crypto.createHash('sha256');
  await write({type:'source', filename:path.basename(values.input),
    catalogue:path.basename(referencePath), catalogue_sha256:digest(referenceBytes), date_window_days:WINDOW_DAYS, columns:config});
  const counts = {}, ids = new Map(), seenFacts = new Map();
  let duplicateCount = 0, conflictCount = 0;
  let number = 0;
  for await (const row of readRows(values.input, sourceHash, config)) {
    number++;
    if (!row || Array.isArray(row) || typeof row !== 'object') throw Error('Expected object in record ' + number);
    const result = match(row, config, references);
    const facts = Object.fromEntries(Object.entries(config.facts).filter(([,column]) => Object.hasOwn(row,column))
      .map(([name,column]) => [name, {column,value:row[column]}]));
    const external = config.external_id && row[config.external_id];
    let duplicateOf = null;
    if (external !== undefined && external !== null && external !== '') {
      const id = digest(JSON.stringify(external));
      duplicateOf = ids.get(id) || null;
      if (duplicateOf) duplicateCount++;
      else ids.set(id, number);
    }
    const conflicts = [];
    if (result.status === 'POSSIBLE_MATCH') {
      const key = result.candidates[0].key;
      for (const [field, {value}] of Object.entries(facts)) {
        if (value === '' || value === null) continue;
        const bucket = JSON.stringify([key, field]), prior = seenFacts.get(bucket);
        const valueHash = digest(JSON.stringify(value));
        if (!prior) seenFacts.set(bucket, {number, valueHash});
        else if (prior.valueHash !== valueHash) conflicts.push({field, first_record:prior.number});
      }
    }
    counts[result.status] = (counts[result.status] || 0) + 1;
    conflictCount += conflicts.length;
    await write({type:'row',record:number,...result,facts,source_row:row, duplicate_id_of:duplicateOf, conflicts});
  }
  await write({type:'summary',records:number,counts,duplicate_ids:duplicateCount,
    fact_conflicts:conflictCount,sha256:sourceHash.digest('hex')});
}

if (require.main === module) main().catch(error => {console.error(error.message); process.exitCode=1;});
module.exports = {catalogue, columns, main, match};
