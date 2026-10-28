'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { MANIFEST_SCHEMA } = require('../scripts/experiments/inphi-final-assembly-preflight.cjs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const { consolidateInphiMeasurements, saveInphiFinalAssemblyMeasurement, MANIFEST_RELATIVE,
  OUTPUT_RELATIVE, OUTPUT_FILE }
  = require('../scripts/experiments/inphi-final-assembly-measurement.cjs');

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const measure = (root, manifest) => consolidateInphiMeasurements({ root, manifest,
  manifest_bytes: Buffer.from(JSON.stringify(manifest)) });

function write(root, relative, value) {
  const file = path.join(root, relative), bytes = Buffer.from(JSON.stringify(value));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return sha(bytes);
}

function inventory(directory, prefix = '') {
  const rows = {};
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name), name = prefix + entry.name;
    if (entry.isDirectory()) Object.assign(rows, inventory(file, name + '/'));
    else rows[name] = sha(fs.readFileSync(file));
  }
  return rows;
}

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'inphi-measurement-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const batches = [];
  const requestPins = {};
  for (let number = 0; number < 12; number++) {
    const index = String(number).padStart(3, '0'), directory = `.extract-runs/batch-${index}`;
    const request_id = `request:${index}`, generation_id = `generation:${index}`;
    const files = {};
    const put = (name, value) => { files[name] = write(root, path.join(directory, name), value); };
    put('request.json', { request_id, event_ids: [`event:${index}`] });
    requestPins[`requests/${index}.json`] = files['request.json'];
    put('frozen.json', { request_id, generation_id, authorised_calls: 1,
      request_sha256: files['request.json'], settings: { request_retries: 0, stream_retries: 0 },
      fact_acceptance: false });
    put('generation.prompt.txt', 'prompt');
    put('generation.reservation.json', { request_id, request_sha256: files['request.json'], generation_id });
    put('generation.transport.json', { exitCode: number === 2 ? 1 : 0, exitSignal: null,
      elapsed_ms: 90 + number });
    const output = { request_id, proposed_claims: [{ event_id: `event:${index}`,
      summary: [{ text: 'Measured claim.', references: [{ id: 'one' }, { id: 'two' }] }],
      limitations: ['One recorded limitation.'] }] };
    put('generation.result.json', { request_sha256: files['request.json'], generation_id, output,
      elapsed_ms: 100 + number, usage: { input_tokens: 10, cached_input_tokens: 2,
        cache_write_input_tokens: 1, output_tokens: 5, reasoning_output_tokens: 3 } });
    put('generation.final.txt', 'final');
    put('generation.parsed.json', {output});
    put('source-review.json', { schema:'independent-generated-reading-source-review/1',request_id,
      request_file_sha256:files['request.json'],prepared_request_file_sha256:files['request.json'],
      result_file_sha256: files['generation.result.json'],frozen_file_sha256:files['frozen.json'],
      state: 'SOURCE_SUPPORT_REVIEWED_NOT_ACCEPTED', fact_acceptance: false,
      reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_review_state: 'NOT_REVIEWED', publication: false, original_result_modified: false,
      event_reviews: [{ event_id: `event:${index}`,
        verdict: 'NO_MATERIAL_UNSUPPORTED_MEANING_FOUND' }],
      findings: [] });
    batches.push({ index, directory, files });
  }
  const preparationValue={batches:12,fact_account:{account_id:'facts'},event_account:{event_account_id:'events'}};
  const preparation={file:'.extract-runs/base/preparation.json',sha256:write(root,'.extract-runs/base/preparation.json',preparationValue)};
  const receiptValue={files:{'preparation.json':preparation.sha256,...requestPins}};
  const receipt={file:'.extract-runs/base/receipt.json',sha256:write(root,'.extract-runs/base/receipt.json',receiptValue)};
  const reviewBody={schema:'combined-meeting-kind-review/1',fact_account_id:'facts',event_account_id:'events',
    classifications:[{event_id:'event:meeting',record_ref:{record_id:'record:meeting'},classification:'NON_BOARD_MEETING',
      evidence:[{evidence_span_id:'evidence:meeting',source_unit_id:'source:meeting',quotation:'Management met.'}],
      rationale:'The source describes a management meeting.'}],reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
  const meetingReview={...reviewBody,review_id:contentId('combined-meeting-kind-review',reviewBody)};
  const meeting_kind_review={file:'.extract-runs/meeting-kind/review.json',
    sha256:write(root,'.extract-runs/meeting-kind/review.json',meetingReview)};
  return { root, manifest: { schema: MANIFEST_SCHEMA, preparation, receipt, meeting_kind_review, batches } };
}

function savableFixture(t) {
  const result = fixture(t);
  write(result.root, MANIFEST_RELATIVE, result.manifest);
  return result;
}

test('twelve pinned batches consolidate calls, elapsed time, usage and review counts without acceptance', t => {
  const { root, manifest } = fixture(t), before = inventory(path.join(root, '.extract-runs'));
  const measured = measure(root, manifest);
  assert.equal(measured.batches.length, 12);
  assert.equal(measured.totals.calls, 12);
  assert.deepEqual(measured.totals.attempts, { status: 'REPORTED', value: 12 });
  assert.deepEqual(measured.totals.retry_configuration,
    { status: 'REPORTED', request: 0, stream: 0, total: 0 });
  assert.deepEqual(measured.totals.retries,
    { status: 'REPORTED', request: 0, stream: 0, total: 0,
      basis: 'ZERO_CONFIGURED_ALLOWANCE' });
  assert.deepEqual(measured.totals.elapsed_ms, { status: 'REPORTED', value: 1266 });
  assert.deepEqual(measured.totals.transport_elapsed_ms, { status: 'REPORTED', value: 1146 });
  assert.deepEqual(measured.totals.tokens.input_tokens, { status: 'REPORTED', value: 120 });
  assert.deepEqual(measured.totals.tokens.output_tokens, { status: 'REPORTED', value: 60 });
  assert.deepEqual(measured.totals.content_counts, { claims: 12, limitations: 12, references: 24 });
  assert.deepEqual(measured.totals.source_review_counts,
    { events: 12, claims_with_reviewed_event: 12, findings: 0 });
  assert.equal(measured.totals.failure_evidence_count, 1);
  assert.equal(measured.batches[2].failure_evidence.length, 1);
  assert.equal(measured.input_pins.batches.length,12);
  assert.equal(measured.input_pins.meeting_kind_review.sha256,manifest.meeting_kind_review.sha256);
  assert.equal(measured.input_pins.meeting_kind_review.classification_count,1);
  assert(measured.input_pins.batches.every(row=>Object.keys(row.files).length===9));
  assert.equal(measured.totals.semantic_acceptance, 'NOT_ESTABLISHED');
  assert.equal(measured.totals.fact_acceptance, false);
  assert.deepEqual(measured.totals.lawyer_time, { status: 'NOT_MEASURED', minutes: null });
  assert.equal(measured.provider_calls_during_measurement, 0);
  assert.equal(measured.writes, 0);
  assert.deepEqual(measured.preservation.meeting_kind_review,
    {state:'PINNED_BYTES_UNCHANGED',sha256:manifest.meeting_kind_review.sha256});
  assert.deepEqual(inventory(path.join(root, '.extract-runs')), before);
});

test('unreported price remains unknown rather than becoming zero dollars', t => {
  const { root, manifest } = fixture(t);
  const measured = measure(root, manifest);
  assert.deepEqual(measured.totals.cost,
    { status: 'UNKNOWN_UNREPORTED', usd: null, reported_batches: 0 });
  assert(measured.batches.every(row => row.cost.status === 'UNKNOWN_UNREPORTED'
    && row.cost.usd === null));
});

test('a missing pinned file is refused', t => {
  const { root, manifest } = fixture(t), row = manifest.batches[4];
  fs.unlinkSync(path.join(root, row.directory, 'generation.result.json'));
  assert.throws(() => measure(root, manifest), /PINNED_FILE_MISSING/);
});

test('a changed pinned file is refused even when it remains valid JSON', t => {
  const { root, manifest } = fixture(t), row = manifest.batches[7];
  fs.writeFileSync(path.join(root, row.directory, 'source-review.json'), '{}');
  assert.throws(() => measure(root, manifest), /PIN_CHANGED/);
});

test('a missing or changed meeting-kind review pin is refused',t=>{
  const missing=fixture(t);delete missing.manifest.meeting_kind_review;
  assert.throws(()=>measure(missing.root,missing.manifest),/MANIFEST_INVALID/);
  const changed=fixture(t);fs.writeFileSync(path.join(changed.root,changed.manifest.meeting_kind_review.file),'{}');
  assert.throws(()=>measure(changed.root,changed.manifest),/PIN_CHANGED/);
});

test('a resealed foreign meeting-kind review is refused against the pinned preparation accounts',t=>{
  const {root,manifest}=fixture(t),file=path.join(root,manifest.meeting_kind_review.file);
  const review=JSON.parse(fs.readFileSync(file)),{review_id,...body}=review;
  body.event_account_id='events:foreign';
  manifest.meeting_kind_review.sha256=write(root,manifest.meeting_kind_review.file,
    {...body,review_id:contentId('combined-meeting-kind-review',body)});
  assert.throws(()=>measure(root,manifest),/MEETING_KIND_REVIEW_INVALID/);
});

test('the meeting-kind review pin changes the measurement identity',t=>{
  const {root,manifest}=fixture(t),first=measure(root,manifest),file=path.join(root,manifest.meeting_kind_review.file);
  const review=JSON.parse(fs.readFileSync(file)),{review_id,...body}=review;
  body.classifications[0].rationale='The exact source still describes a management meeting.';
  manifest.meeting_kind_review.sha256=write(root,manifest.meeting_kind_review.file,
    {...body,review_id:contentId('combined-meeting-kind-review',body)});
  const second=measure(root,manifest);
  assert.notEqual(second.measurement_id,first.measurement_id);
  assert.notEqual(second.input_pins.meeting_kind_review.sha256,first.input_pins.meeting_kind_review.sha256);
});

test('a pinned review cannot turn measurement into semantic or human acceptance', t => {
  const { root, manifest } = fixture(t), row = manifest.batches[5];
  const file = path.join(root, row.directory, 'source-review.json');
  const review = JSON.parse(fs.readFileSync(file));
  review.fact_acceptance = true;
  row.files['source-review.json'] = write(root, path.join(row.directory, 'source-review.json'), review);
  assert.throws(() => measure(root, manifest), /ACCEPTANCE_LABEL_INVALID/);
});

test('missing retry, elapsed or token reports remain unknown in totals', t => {
  const { root, manifest } = fixture(t), row = manifest.batches[0];
  const replace = (name, mutate) => {
    const file = path.join(root, row.directory, name), value = JSON.parse(fs.readFileSync(file));
    mutate(value); row.files[name] = write(root, path.join(row.directory, name), value);
  };
  replace('frozen.json', value => { delete value.settings; });
  replace('generation.result.json', value => { delete value.elapsed_ms; delete value.usage.output_tokens; });
  replace('generation.transport.json', value => { delete value.elapsed_ms; });
  replace('source-review.json', value => {
    value.result_file_sha256 = row.files['generation.result.json'];
    value.frozen_file_sha256 = row.files['frozen.json'];
  });
  const measured = measure(root, manifest);
  assert.equal(measured.totals.retries.status, 'UNKNOWN_UNREPORTED');
  assert.equal(measured.totals.retry_configuration.status, 'UNKNOWN_UNREPORTED');
  assert.deepEqual(measured.totals.elapsed_ms, { status: 'UNKNOWN_UNREPORTED', value: null });
  assert.deepEqual(measured.totals.tokens.output_tokens,
    { status: 'UNKNOWN_UNREPORTED', value: null });
});

test('configured retry allowance is not reported as observed retries', t => {
  const { root, manifest } = fixture(t), row = manifest.batches[0];
  const file = path.join(root, row.directory, 'frozen.json');
  const frozen = JSON.parse(fs.readFileSync(file));
  frozen.settings = { request_retries: 2, stream_retries: 1 };
  row.files['frozen.json'] = write(root, path.join(row.directory, 'frozen.json'), frozen);
  const reviewFile=path.join(root,row.directory,'source-review.json'),review=JSON.parse(fs.readFileSync(reviewFile));
  review.frozen_file_sha256=row.files['frozen.json'];row.files['source-review.json']=write(root,path.join(row.directory,'source-review.json'),review);
  const measured = measure(root, manifest);
  assert.deepEqual(measured.batches[0].retry_configuration,
    { status: 'REPORTED', request: 2, stream: 1, total: 3 });
  assert.deepEqual(measured.batches[0].retries,
    { status: 'UNKNOWN_UNREPORTED', request: null, stream: null, total: null, basis: null });
  assert.equal(measured.totals.retries.status, 'UNKNOWN_UNREPORTED');
});

test('request identity and bytes bind request, reservation, frozen record and result', t => {
  const { root, manifest } = fixture(t), row = manifest.batches[3];
  const reservation = JSON.parse(fs.readFileSync(path.join(root, row.directory, 'generation.reservation.json')));
  reservation.request_id = 'request:wrong';
  row.files['generation.reservation.json'] = write(root,
    path.join(row.directory, 'generation.reservation.json'), reservation);
  assert.throws(() => measure(root, manifest), /BINDING_INVALID/);

  reservation.request_id = 'request:003';
  row.files['generation.reservation.json'] = write(root,
    path.join(row.directory, 'generation.reservation.json'), reservation);
  const result = JSON.parse(fs.readFileSync(path.join(root, row.directory, 'generation.result.json')));
  result.request_sha256 = 'a'.repeat(64);
  row.files['generation.result.json'] = write(root, path.join(row.directory, 'generation.result.json'), result);
  const review = JSON.parse(fs.readFileSync(path.join(root, row.directory, 'source-review.json')));
  review.result_file_sha256 = row.files['generation.result.json'];
  row.files['source-review.json'] = write(root, path.join(row.directory, 'source-review.json'), review);
  assert.throws(() => measure(root, manifest), /BINDING_INVALID/);
});

test('all pinned generation failure artefacts appear in failure evidence', t => {
  const { root, manifest } = fixture(t), row = manifest.batches[6];
  row.files['generation.failure.json'] = write(root, path.join(row.directory, 'generation.failure.json'),
    { generation_id: 'generation:006', error: 'saved failure' });
  row.files['generation.failed-transport.json'] = write(root,
    path.join(row.directory, 'generation.failed-transport.json'), { exitCode: 1, stderr: 'saved transport' });
  const measured = measure(root, manifest);
  assert.deepEqual(measured.batches[6].failure_evidence.slice(-2), [
    { kind: 'PINNED_GENERATION_FAILURE_ARTIFACT', detail_sha256: row.files['generation.failure.json'] },
    { kind: 'PINNED_FAILED_TRANSPORT_ARTIFACT', detail_sha256: row.files['generation.failed-transport.json'] }
  ]);
  assert.equal(measured.totals.failure_evidence_count, 3);
});

test('rejects duplicate or incomplete independent review events and any finding', t => {
  const {root,manifest}=fixture(t),row=manifest.batches[0],file=path.join(root,row.directory,'source-review.json');
  const review=JSON.parse(fs.readFileSync(file));review.event_reviews.push({...review.event_reviews[0]});
  row.files['source-review.json']=write(root,path.join(row.directory,'source-review.json'),review);
  assert.throws(()=>measure(root,manifest),/REVIEW_INVALID/);
  review.event_reviews.pop();review.findings=[{code:'UNSUPPORTED'}];
  row.files['source-review.json']=write(root,path.join(row.directory,'source-review.json'),review);
  assert.throws(()=>measure(root,manifest),/REVIEW_INVALID/);
});

test('requires exact manifest bytes and every one of the nine generation pins', t => {
  const {root,manifest}=fixture(t),bytes=Buffer.from(JSON.stringify(manifest));
  const changed=structuredClone(manifest);changed.receipt.sha256='f'.repeat(64);
  assert.throws(()=>consolidateInphiMeasurements({root,manifest:changed,manifest_bytes:bytes}),/MANIFEST_BINDING_INVALID/);
  delete manifest.batches[0].files['generation.final.txt'];
  assert.throws(()=>measure(root,manifest),/PIN_MISSING/);
});

test('immutable saver uses the fixed manifest and atomically publishes one measurement file',t=>{
  const {root}=savableFixture(t),saved=saveInphiFinalAssemblyMeasurement({root});
  const directory=path.join(root,OUTPUT_RELATIVE),file=path.join(directory,OUTPUT_FILE);
  assert.equal(saved.provider_calls,0);
  assert.equal(saved.directory,OUTPUT_RELATIVE);
  assert.equal(saved.file,`${OUTPUT_RELATIVE}/${OUTPUT_FILE}`);
  assert.equal(saved.sha256,sha(fs.readFileSync(file)));
  assert.equal(JSON.parse(fs.readFileSync(file)).measurement_id,saved.measurement_id);
  assert.equal(fs.lstatSync(directory).isSymbolicLink(),false);
  assert.equal(fs.lstatSync(file).isSymbolicLink(),false);
  assert.equal(fs.readdirSync(path.join(root,'.extract-runs')).some(name=>name.startsWith(`.${path.basename(OUTPUT_RELATIVE)}.tmp-`)),false);
  assert.throws(()=>saveInphiFinalAssemblyMeasurement({root}),/OUTPUT_EXISTS/);
});

test('immutable saver refuses path overrides, output symlinks and manifest symlinks',t=>{
  const first=savableFixture(t);
  assert.throws(()=>saveInphiFinalAssemblyMeasurement({root:first.root,output_directory:'.extract-runs/elsewhere'}),/FIXED_PATH_REQUIRED/);
  fs.symlinkSync(path.join(first.root,'.extract-runs/base'),path.join(first.root,OUTPUT_RELATIVE));
  assert.throws(()=>saveInphiFinalAssemblyMeasurement({root:first.root}),/OUTPUT_EXISTS/);

  const second=savableFixture(t),manifest=path.join(second.root,MANIFEST_RELATIVE),target=`${manifest}.target`;
  fs.renameSync(manifest,target);fs.symlinkSync(target,manifest);
  assert.throws(()=>saveInphiFinalAssemblyMeasurement({root:second.root}),/PINNED_FILE_INVALID/);
  assert.equal(fs.existsSync(path.join(second.root,`${OUTPUT_RELATIVE}.publish.lock`)),false);
  assert.equal(fs.readdirSync(path.join(second.root,'.extract-runs')).some(name=>name.startsWith(`.${path.basename(OUTPUT_RELATIVE)}.tmp-`)),false);
});

test('immutable saver never removes a publish lock owned by another process',t=>{
  const {root}=savableFixture(t),lock=path.join(root,`${OUTPUT_RELATIVE}.publish.lock`);
  fs.writeFileSync(lock,'owner',{flag:'wx'});
  assert.throws(()=>saveInphiFinalAssemblyMeasurement({root}),error=>error?.code==='EEXIST');
  assert.equal(fs.readFileSync(lock,'utf8'),'owner');
});

test('immutable saver does not delete a lock path replaced after acquisition',t=>{
  const {root}=savableFixture(t),lock=path.join(root,`${OUTPUT_RELATIVE}.publish.lock`);
  const originalMkdtemp=fs.mkdtempSync;let replaced=false;
  fs.mkdtempSync=function(prefix,...args){
    if(!replaced&&prefix.includes(`.${path.basename(OUTPUT_RELATIVE)}.tmp-`)){
      fs.unlinkSync(lock);fs.writeFileSync(lock,'replacement',{flag:'wx'});replaced=true;
    }
    return originalMkdtemp.call(this,prefix,...args);
  };
  try{
    const saved=saveInphiFinalAssemblyMeasurement({root});
    assert.equal(saved.provider_calls,0);
  }finally{fs.mkdtempSync=originalMkdtemp;}
  assert.equal(replaced,true);
  assert.equal(fs.readFileSync(lock,'utf8'),'replacement');
});
