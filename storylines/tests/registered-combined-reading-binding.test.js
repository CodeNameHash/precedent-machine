'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { REGISTRATION_SCHEMA, BINDING_SCHEMA,
  createRegisteredCombinedReadingRegistration, createRegisteredCombinedReadingResolver }
  = require('../lib/server/registered-combined-reading-binding');

const id = (kind, character) => `${kind}:${character.repeat(64)}`;
const TRANSACTION_ID = '1'.repeat(64);
const RUN_ID = id('analysis-run', '2');
const SNAPSHOT_ID = id('analysis-snapshot', '3');
const SOURCE_BUNDLE_ID = id('local-source-bundle', '4');
const REVISION = '5'.repeat(64);
const PREVIEW_ID = id('combined-lawyer-reading-preview', '6');
const FACT_ID = id('combined-fact-account', '7');
const EVENT_ACCOUNT_ID = id('combined-event-account', '8');
const SOURCE_INDEX_ID = id('combined-lawyer-reading-source-index', '9');
const LAYOUT_ID = id('combined-lawyer-reading-layout', 'a');
const EVENT_ID = id('occurrence', 'b');
const GROUP_ID = id('combined-timeline-group', '1');
const SOURCE_UNIT_ID = id('source-unit', 'c');
const DOCUMENT_ID = 'd'.repeat(64);
const CANONICAL_SHA = 'e'.repeat(64);
const RANGE_SHA = 'f'.repeat(64);

function sourceAccount(runId = RUN_ID, snapshotId = SNAPSHOT_ID) {
  return { schema: 'storylines-ordinary-chronological-account/1.0.0',
    transaction_id: TRANSACTION_ID, analysis_snapshot_id: snapshotId,
    read_scope: { analysis_run_id: runId }, dated_occurrences: [],
    uncertain_occurrences: [] };
}

function registrationBody(sourceId) {
  return { schema: REGISTRATION_SCHEMA, selection_kind: 'COMBINED_READING',
    registration_key: 'metsera-combined-reading-v4', transaction_id: TRANSACTION_ID,
    analysis_run_id: RUN_ID, analysis_snapshot_id: SNAPSHOT_ID,
    source_bundle_id: SOURCE_BUNDLE_ID, reading_revision: REVISION,
    preview_id: PREVIEW_ID, source_account_id: sourceId, fact_account_id: FACT_ID,
    event_account_id: EVENT_ACCOUNT_ID, source_index_id: SOURCE_INDEX_ID,
    layout_id: LAYOUT_ID };
}

function setup() {
  const source = sourceAccount();
  const sourceId = contentId('ordinary-chronological-account', source);
  const sourceBinding = { analysis_snapshot_id: SNAPSHOT_ID,
    read_scope: { analysis_run_id: RUN_ID }, document_id: DOCUMENT_ID,
    canonical_sha256: CANONICAL_SHA, background_range: { range_key: 'BACKGROUND',
      document_id: DOCUMENT_ID, start_byte: 100, end_byte: 200,
      text_sha256: RANGE_SHA, source_unit_ids: [SOURCE_UNIT_ID] } };
  const fact = { account_id: FACT_ID, source_account_id: sourceId,
    source_binding: sourceBinding };
  const sourceIndex = { source_index_id: SOURCE_INDEX_ID,
    source_units: [{ index: 0, source_unit_id: SOURCE_UNIT_ID }] };
  const preview = { sourceMode: 'shared', issues: [], revision: REVISION,
    previewId: PREVIEW_ID, sourceAccountId: sourceId, factAccountId: FACT_ID,
    eventAccountId: EVENT_ACCOUNT_ID, sourceIndexId: SOURCE_INDEX_ID,
    layoutId: LAYOUT_ID, draft: { events: [{ id: EVENT_ID }] },
    viewSelections: { timeline_groups: [{ group_id: GROUP_ID }] },
    sourceUnits: [{ index: 0, text: 'Exact source passage.' }] };
  const basis = { source_account: source, fact_account: fact,
    source_index: sourceIndex };
  const bundle = { bundle_id: SOURCE_BUNDLE_ID, transaction_id: TRANSACTION_ID,
    package_document: { canonical_sha256: CANONICAL_SHA },
    source_units: [{ source_unit_id: SOURCE_UNIT_ID, text: 'Exact source passage.' }],
    ordered_section: { document_id: DOCUMENT_ID, ranges: [{ range_key: 'BACKGROUND',
      document_id: DOCUMENT_ID, start_byte: 100, end_byte: 200,
      text_sha256: RANGE_SHA, source_unit_ids: [SOURCE_UNIT_ID] }] } };
  const detailBinding = { source_account_id: sourceId, fact_account_id: FACT_ID,
    event_account_id: EVENT_ACCOUNT_ID, source_index_id: SOURCE_INDEX_ID,
    layout_id: LAYOUT_ID, reading_revision: REVISION };
  const detailBody = { schema: 'combined-event-detail/1', binding: detailBinding,
    event: { event_id: EVENT_ID }, display_claims: [] };
  const detail = { ...detailBody,
    detail_id: contentId('combined-event-detail', detailBody) };
  const prepared = { reading_revision: REVISION, event_ids: [EVENT_ID],
    getEventDetail: eventId => {
      if (eventId !== EVENT_ID) throw new Error('EVENT_UNAVAILABLE');
      return structuredClone(detail);
    } };
  const registration = createRegisteredCombinedReadingRegistration(
    registrationBody(sourceId));
  const values = { preview, basis, bundle, prepared, detail };
  const calls = [];
  const resolver = createRegisteredCombinedReadingResolver({ registrations: [registration],
    loadPreview: async input => { calls.push(['preview', input]); return values.preview; },
    loadBasis: async input => { calls.push(['basis', input]); return values.basis; },
    loadSourceBundle: async input => { calls.push(['bundle', input]); return values.bundle; },
    bindDetails: input => { calls.push(['details', input]); return values.prepared; }
  });
  const input = { selection_kind: 'COMBINED_READING',
    registration_key: registration.registration_key, transaction_id: TRANSACTION_ID,
    reading_revision: REVISION };
  return { resolver, registration, input, values, calls };
}

function deeplyFrozen(value) {
  if (!value || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true);
  Object.values(value).forEach(deeplyFrozen);
}

test('an exact registration resolves one immutable combined reading binding', async () => {
  const fixture = setup();
  const binding = await fixture.resolver.resolve(fixture.input);
  assert.deepEqual(binding, { schema: BINDING_SCHEMA,
    selection_kind: 'COMBINED_READING',
    registration_id: fixture.registration.registration_id,
    registration_key: fixture.registration.registration_key,
    transaction_id: TRANSACTION_ID, analysis_run_id: RUN_ID,
    analysis_snapshot_id: SNAPSHOT_ID, source_bundle_id: SOURCE_BUNDLE_ID,
    reading_revision: REVISION, preview_id: PREVIEW_ID,
    source_account_id: fixture.registration.source_account_id,
    fact_account_id: FACT_ID, event_account_id: EVENT_ACCOUNT_ID,
    source_index_id: SOURCE_INDEX_ID, layout_id: LAYOUT_ID,
    event_ids: [EVENT_ID], binding_id: binding.binding_id });
  const body = structuredClone(binding);
  delete body.binding_id;
  assert.equal(binding.binding_id,
    contentId('registered-combined-reading-binding', body));
  assert.deepEqual(fixture.calls.slice(0, 3), [
    ['preview', { source: 'shared', revision: REVISION,registration_id:fixture.registration.registration_id }],
    ['basis', { reading_revision: REVISION, preview_id: PREVIEW_ID,registration_id:fixture.registration.registration_id }],
    ['bundle', { source_bundle_id: SOURCE_BUNDLE_ID,
      transaction_id: TRANSACTION_ID,registration_id:fixture.registration.registration_id }]
  ]);
  assert.strictEqual(fixture.calls[3][1].preview, fixture.values.preview);
  assert.strictEqual(fixture.calls[3][1].basis, fixture.values.basis);
  deeplyFrozen(binding);
});

test('event, detail, source and comment keys all use the same registration', async () => {
  const fixture = setup();
  const preview = await fixture.resolver.resolvePreview(fixture.input);
  assert.deepEqual(preview.preview, fixture.values.preview);
  const event = await fixture.resolver.resolveEvent({ ...fixture.input,
    event_id: EVENT_ID });
  assert.deepEqual(event.event_binding, { reading_revision: REVISION,
    event_id: EVENT_ID });
  const groupComment = await fixture.resolver.resolveCommentTarget({ ...fixture.input,
    event_id: GROUP_ID });
  assert.deepEqual(groupComment.event_binding, { reading_revision: REVISION,
    event_id: GROUP_ID });
  const detail = await fixture.resolver.resolveEventDetail({ ...fixture.input,
    event_id: EVENT_ID });
  assert.deepEqual(detail.event_detail, fixture.values.detail);
  const source = await fixture.resolver.resolveSource({ ...fixture.input,
    source_index: 0 });
  assert.deepEqual(source.source, { index: 0, source_unit_id: SOURCE_UNIT_ID,
    text: 'Exact source passage.' });
  assert.equal(new Set([preview.binding.binding_id, event.binding.binding_id,
    groupComment.binding.binding_id, detail.binding.binding_id,
    source.binding.binding_id]).size, 1);
  assert.equal(fixture.calls.map(call => call[0]).join(','),
    'preview,basis,bundle,details');
  deeplyFrozen(event);
  deeplyFrozen(detail);
  deeplyFrozen(source);
});

test('ordinary job, release, title and mutable-latest selectors are refused', async () => {
  for (const extra of [{ job_id: id('ordinary-analysis-job', '1') },
    { storyline_release_id: id('storyline-release', '1') },
    { title: 'Metsera' }, { latest: true }]) {
    const fixture = setup();
    await assert.rejects(fixture.resolver.resolve({ ...fixture.input, ...extra }),
      /_SELECTION_INVALID$/);
    assert.equal(fixture.calls.length, 0);
  }
  const fixture = setup();
  await assert.rejects(fixture.resolver.resolve({ ...fixture.input,
    selection_kind: 'ORDINARY_ANALYSIS' }), /_SELECTION_INVALID$/);
  assert.equal(fixture.calls.length, 0);
});

test('unknown key, wrong transaction and wrong revision stop before file reads', async () => {
  const cases = [{ registration_key: 'other' }, { transaction_id: 'a'.repeat(64) },
    { reading_revision: 'a'.repeat(64) }];
  for (const change of cases) {
    const fixture = setup();
    await assert.rejects(fixture.resolver.resolve({ ...fixture.input, ...change }),
      /_SELECTION_MISMATCH$/);
    assert.equal(fixture.calls.length, 0);
  }
});

test('preview and prepared account differences are rejected', async () => {
  const previewChanges = { revision: 'a'.repeat(64),
    previewId: id('combined-lawyer-reading-preview', '1'),
    sourceAccountId: id('ordinary-chronological-account', '1'),
    factAccountId: id('combined-fact-account', '1'),
    eventAccountId: id('combined-event-account', '1'),
    sourceIndexId: id('combined-lawyer-reading-source-index', '1'),
    layoutId: id('combined-lawyer-reading-layout', '1') };
  for (const [key, value] of Object.entries(previewChanges)) {
    const fixture = setup();
    fixture.values.preview[key] = value;
    await assert.rejects(fixture.resolver.resolve(fixture.input),
      /_PREVIEW_MISMATCH$/, key);
  }
  const fixture = setup();
  fixture.values.prepared.event_ids = [id('occurrence', '1')];
  await assert.rejects(fixture.resolver.resolve(fixture.input),
    /_DETAIL_SET_MISMATCH$/);
});

test('basis transaction, run, snapshot and account differences are rejected', async () => {
  const mutations = [
    values => { values.basis.source_account.transaction_id = 'a'.repeat(64); },
    values => { values.basis.source_account.analysis_snapshot_id = id('analysis-snapshot', 'a'); },
    values => { values.basis.source_account.read_scope = { analysis_run_id: id('analysis-run', 'a') }; },
    values => { values.basis.fact_account.source_binding.analysis_snapshot_id = id('analysis-snapshot', 'a'); },
    values => { values.basis.fact_account.source_binding.read_scope = { analysis_run_id: id('analysis-run', 'a') }; },
    values => { values.basis.fact_account.account_id = id('combined-fact-account', 'a'); },
    values => { values.basis.source_index.source_index_id = id('combined-lawyer-reading-source-index', 'a'); }
  ];
  for (const mutate of mutations) {
    const fixture = setup();
    mutate(fixture.values);
    await assert.rejects(fixture.resolver.resolve(fixture.input), /_BASIS_MISMATCH$/);
  }
});

test('the current 3b0b snapshot cannot replace the registered v4 c766 snapshot', async () => {
  const fixture = setup();
  fixture.values.basis.source_account.analysis_snapshot_id =
    'analysis-snapshot:3b0bfb6fd125bbb9153a0b4c1ff14c0ea25e684a2bb3569a9953365d80331d13';
  await assert.rejects(fixture.resolver.resolve(fixture.input), /_BASIS_MISMATCH$/);
  assert.equal(fixture.calls.map(call => call[0]).join(','), 'preview,basis');
});

test('the registered source bundle must match the transaction and Background binding', async () => {
  const mutations = [
    values => { values.bundle.bundle_id = id('local-source-bundle', '1'); },
    values => { values.bundle.transaction_id = 'a'.repeat(64); },
    values => { values.bundle.package_document.canonical_sha256 = 'a'.repeat(64); },
    values => { values.bundle.ordered_section.document_id = 'a'.repeat(64); },
    values => { values.bundle.ordered_section.ranges[0].start_byte = 101; },
    values => { values.bundle.ordered_section.ranges[0].source_unit_ids = [id('source-unit', '1')]; }
  ];
  for (const mutate of mutations) {
    const fixture = setup();
    mutate(fixture.values);
    await assert.rejects(fixture.resolver.resolve(fixture.input),
      /_SOURCE_BUNDLE_MISMATCH$/);
  }
});

test('served source text must equal the registered source bundle', async () => {
  const changedPreview = setup();
  changedPreview.values.preview.sourceUnits[0].text = 'Invented source passage.';
  await assert.rejects(changedPreview.resolver.resolveSource({ ...changedPreview.input,
    source_index: 0 }), /_SOURCE_SET_MISMATCH$/);

  const changedBundle = setup();
  changedBundle.values.bundle.source_units[0].text = 'Different source passage.';
  await assert.rejects(changedBundle.resolver.resolveSource({ ...changedBundle.input,
    source_index: 0 }), /_SOURCE_SET_MISMATCH$/);

  const changedIndex = setup();
  changedIndex.values.basis.source_index.source_units[0].index = 1;
  await assert.rejects(changedIndex.resolver.resolveSource({ ...changedIndex.input,
    source_index: 0 }), /_SOURCE_SET_MISMATCH$/);
});

test('unregistered events, sources and details from another reading are rejected', async () => {
  const fixture = setup();
  let detailCalls = 0;
  fixture.values.prepared.getEventDetail = () => { detailCalls += 1; return fixture.values.detail; };
  await assert.rejects(fixture.resolver.resolveEvent({ ...fixture.input,
    event_id: id('occurrence', '1') }), /_EVENT_NOT_BOUND$/);
  await assert.rejects(fixture.resolver.resolveEventDetail({ ...fixture.input,
    event_id: id('occurrence', '1') }), /_EVENT_NOT_BOUND$/);
  assert.equal(detailCalls, 0);
  await assert.rejects(fixture.resolver.resolveSource({ ...fixture.input,
    source_index: 1 }), /_SOURCE_NOT_BOUND$/);

  const changed = setup();
  changed.values.detail.binding.reading_revision = 'a'.repeat(64);
  const body = structuredClone(changed.values.detail);
  delete body.detail_id;
  changed.values.detail.detail_id = contentId('combined-event-detail', body);
  changed.values.prepared.getEventDetail = () => changed.values.detail;
  await assert.rejects(changed.resolver.resolveEventDetail({ ...changed.input,
    event_id: EVENT_ID }), /_EVENT_DETAIL_MISMATCH$/);
});

test('repeated event reads reuse the validated immutable detail and reject a different selection first', async () => {
  const fixture=setup();let calls=0;
  fixture.values.prepared.getEventDetail=()=>{calls++;return fixture.values.detail;};
  const input={...fixture.input,event_id:EVENT_ID};
  const [first,second]=await Promise.all([fixture.resolver.resolveEventDetail(input),fixture.resolver.resolveEventDetail(input)]);
  assert.equal(calls,1);assert.equal(first,second);deeplyFrozen(first);
  fixture.values.detail.event.event_id='mutated-loader-data';
  assert.equal((await fixture.resolver.resolveEventDetail(input)).event_detail.event.event_id,EVENT_ID);
  await assert.rejects(fixture.resolver.resolveEventDetail({...input,reading_revision:'a'.repeat(64)}),/_SELECTION_MISMATCH$/);
  assert.equal(calls,1);
});

test('invalid event detail is never retained and a corrected preparation can retry', async () => {
  const fixture=setup(),correct=structuredClone(fixture.values.detail);let calls=0;
  fixture.values.prepared.getEventDetail=()=>{calls++;return calls===1?{...correct,detail_id:'changed'}:correct;};
  const input={...fixture.input,event_id:EVENT_ID};
  await assert.rejects(fixture.resolver.resolveEventDetail(input),/_EVENT_DETAIL_MISMATCH$/);
  assert.equal((await fixture.resolver.resolveEventDetail(input)).event_detail.detail_id,correct.detail_id);
  assert.equal(calls,2);
});

test('registration identity and catalogue conflicts fail during construction', () => {
  const fixture = setup();
  assert.throws(() => createRegisteredCombinedReadingResolver({ registrations: [
    { ...fixture.registration, transaction_id: 'a'.repeat(64) }],
  loadPreview() {}, loadBasis() {}, loadSourceBundle() {} }),
  /_REGISTRATION_ID_MISMATCH$/);
  assert.throws(() => createRegisteredCombinedReadingResolver({ registrations: [
    fixture.registration, fixture.registration], loadPreview() {}, loadBasis() {},
  loadSourceBundle() {} }), /_REGISTRATION_CONFLICT$/);
  assert.throws(() => createRegisteredCombinedReadingResolver({}),
    /_DEPENDENCY_REQUIRED$/);
});

test('incoming navigation cannot be changed without invalidating the checked detail',async()=>{
  const fixture=setup();
  fixture.values.detail.inbound_relationships=[{source_event_id:'changed-source',target_event_id:EVENT_ID}];
  fixture.values.prepared.getEventDetail=()=>fixture.values.detail;
  await assert.rejects(fixture.resolver.resolveEventDetail({...fixture.input,event_id:EVENT_ID}),/_EVENT_DETAIL_MISMATCH$/);
});

const savedRoot = path.resolve(__dirname, '..');
test('SecureWorks legacy Background opens all 121 passages and rejects changed section identity',
  {skip:!fs.existsSync(path.join(savedRoot,'.extract-runs/secureworks-reading-baseline-20261017/reading.json'))},async()=>{
    const directory=path.join(savedRoot,'.extract-runs/secureworks-reading-baseline-20261017');
    const reading=JSON.parse(fs.readFileSync(path.join(directory,'reading.json'))),basis=JSON.parse(fs.readFileSync(path.join(directory,'basis.json')));
    const units=JSON.parse(fs.readFileSync(path.join(directory,'source-units.json')));
    const bundle=JSON.parse(fs.readFileSync(path.join(savedRoot,'.extract-runs/combined-product-secureworks-20261017/local-source-bundle.json')));
    const keys=['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id'];
    const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...Object.fromEntries(keys.map(key=>[key,reading[key]])),
      revision:reading.revision,draft:reading.draft,viewSelections:reading.viewSelections,sourceUnits:units.map(({index,text})=>({index,text}))};
    const preview={sourceMode:'shared',issues:[],revision:reading.revision,previewId:contentId('combined-lawyer-reading-preview',body),
      sourceAccountId:reading.source_account_id,factAccountId:reading.fact_account_id,eventAccountId:reading.event_account_id,
      sourceIndexId:reading.source_index_id,layoutId:reading.layout_id,draft:reading.draft,viewSelections:reading.viewSelections,sourceUnits:body.sourceUnits};
    const registration=createRegisteredCombinedReadingRegistration({schema:REGISTRATION_SCHEMA,selection_kind:'COMBINED_READING',registration_key:'secureworks-test',
      transaction_id:bundle.transaction_id,analysis_run_id:basis.source_account.read_scope.analysis_run_id,
      analysis_snapshot_id:basis.source_account.analysis_snapshot_id,source_bundle_id:bundle.bundle_id,
      reading_revision:reading.revision,preview_id:preview.previewId,...Object.fromEntries(keys.map(key=>[key,reading[key]]))});
    const selection={selection_kind:'COMBINED_READING',registration_key:registration.registration_key,transaction_id:bundle.transaction_id,reading_revision:reading.revision};
    const make=value=>createRegisteredCombinedReadingResolver({registrations:[registration],loadPreview:async()=>preview,
      loadBasis:async()=>basis,loadSourceBundle:async()=>value});
    const resolver=make(bundle);
    const sources=await Promise.all(units.map((unit,index)=>resolver.resolveSource({...selection,source_index:index})));
    assert.equal(sources.length,121);assert.equal(sources[120].source.text,units[120].text);
    for(const mutate of [b=>{b.ordered_section.section_manifest_id='invented';},
      b=>{b.ordered_section.source_unit_ids.reverse();},b=>{b.ordered_section.end_byte--;},
      b=>{b.source_units[0].text='Invented source';}]){
      const changed=structuredClone(bundle);mutate(changed);
      await assert.rejects(make(changed).resolveSource({...selection,source_index:120}),/SOURCE_BUNDLE_MISMATCH/);
    }
  });
const savedDirectory = path.join(savedRoot, '.extract-runs/combined-product-metsera-20260913');
const savedRevisions = {
  v4: '0537747565db1d0ebec03fb0e71ce7e96aad02d0a7ebdcf1564305a48fc9473f',
  e739: 'e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12'
};

async function savedFixture(revision) {
  const { loadLawyerReadingPreview, inspectSharedPreview } = require('../lib/server/lawyer-reading-preview');
  const { loadLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
  const base = path.join(savedDirectory, 'lawyer-reading-previews', revision);
  const original = JSON.parse(fs.readFileSync(base + '.json', 'utf8'));
  const preview = await loadLawyerReadingPreview({ source: 'shared', directory: savedRoot, revision });
  assert.deepEqual(preview.issues, []);
  const basis = JSON.parse(fs.readFileSync(base + '.basis.json', 'utf8'));
  const loaded = loadLocalSourceBundle({ directory: savedDirectory });
  const bundle = structuredClone(loaded.bundle);
  function resolverFor() {
    const body = { ...original, sourceUnits: preview.sourceUnits };
    delete body.preview_id;
    preview.previewId = contentId('combined-lawyer-reading-preview', body);
    assert.deepEqual(inspectSharedPreview({ ...body, preview_id: preview.previewId }), []);
    const registration = createRegisteredCombinedReadingRegistration({
      schema: REGISTRATION_SCHEMA, selection_kind: 'COMBINED_READING',
      registration_key: 'saved-reading-regression', transaction_id: basis.source_account.transaction_id,
      analysis_run_id: basis.source_account.read_scope.analysis_run_id,
      analysis_snapshot_id: basis.source_account.analysis_snapshot_id, source_bundle_id: bundle.bundle_id,
      reading_revision: revision, preview_id: preview.previewId,
      source_account_id: preview.sourceAccountId, fact_account_id: preview.factAccountId,
      event_account_id: preview.eventAccountId, source_index_id: preview.sourceIndexId,
      layout_id: preview.layoutId
    });
    return {
      resolver: createRegisteredCombinedReadingResolver({ registrations: [registration],
        loadPreview: async () => preview, loadBasis: async () => basis,
        loadSourceBundle: async () => ({ ...loaded, bundle }) }),
      input: { selection_kind: registration.selection_kind, registration_key: registration.registration_key,
        transaction_id: registration.transaction_id, reading_revision: revision }
    };
  }
  return { preview, basis, bundle, originalBundle: loaded.bundle, resolverFor };
}

for (const [name, revision] of Object.entries(savedRevisions)) {
  const base = path.join(savedDirectory, 'lawyer-reading-previews', revision);
  const available = [base + '.json', base + '.basis.json',
    path.join(savedDirectory, 'local-source-bundle.json')].every(filename => fs.existsSync(filename));
  const options = { skip: available ? false : 'Private saved reading, basis and source bundle are not present.' };

  test(`${name}: default detail binding opens all 95 Background passages within the full 229-unit bundle`, options, async () => {
    const fixture = await savedFixture(revision);
    assert.equal(fixture.bundle.source_units.length, 229);
    assert.equal(fixture.preview.sourceUnits.length, 95);
    const { resolver, input } = fixture.resolverFor();
    const binding = await resolver.resolve(input);
    assert.equal(binding.event_ids.length, 117);
    const originals = new Map(fixture.originalBundle.source_units.map(unit => [unit.source_unit_id, unit]));
    for (const indexed of fixture.basis.source_index.source_units) {
      const result = await resolver.resolveSource({ ...input, source_index: indexed.index });
      assert.deepEqual(result.source, { index: indexed.index, source_unit_id: indexed.source_unit_id,
        text: originals.get(indexed.source_unit_id).text });
    }
    const detail = await resolver.resolveEventDetail({ ...input, event_id: binding.event_ids[0] });
    assert.equal(detail.event_detail.event.event_id, binding.event_ids[0]);
  });

  test(`${name}: default detail binding rejects invented source text even after the preview is resealed`, options, async () => {
    const fixture = await savedFixture(revision);
    fixture.preview.sourceUnits[0].text += ' Added assertion not present in the source.';
    const { resolver, input } = fixture.resolverFor();
    await assert.rejects(resolver.resolveSource({ ...input, source_index: 0 }), /_SOURCE_SET_MISMATCH$/);
  });

  test(`${name}: default detail binding rejects source text attached to swapped Background identities`, options, async () => {
    const fixture = await savedFixture(revision);
    const ids = fixture.basis.source_index.source_units.slice(0, 2).map(unit => unit.source_unit_id);
    const units = ids.map(id => fixture.bundle.source_units.find(unit => unit.source_unit_id === id));
    [units[0].source_unit_id, units[1].source_unit_id] = [units[1].source_unit_id, units[0].source_unit_id];
    const { resolver, input } = fixture.resolverFor();
    await assert.rejects(resolver.resolveSource({ ...input, source_index: 0 }), /_SOURCE_SET_MISMATCH$/);
  });

  test(`${name}: default detail binding rejects reordered displayed source text and source-index identities`, options, async () => {
    for (const target of ['text', 'identity']) {
      const fixture = await savedFixture(revision);
      const rows = target === 'text' ? fixture.preview.sourceUnits : fixture.basis.source_index.source_units;
      const field = target === 'text' ? 'text' : 'source_unit_id';
      [rows[0][field], rows[1][field]] = [rows[1][field], rows[0][field]];
      const { resolver, input } = fixture.resolverFor();
      await assert.rejects(resolver.resolveSource({ ...input, source_index: 0 }), /_DETAIL_BINDING_INVALID$/);
    }
  });

  test(`${name}: bundle array ordering does not change the passage bound to an original source ID`, options, async () => {
    const fixture = await savedFixture(revision);
    fixture.bundle.source_units.reverse();
    const { resolver, input } = fixture.resolverFor();
    const result = await resolver.resolveSource({ ...input, source_index: 0 });
    assert.equal(result.source.source_unit_id, fixture.basis.source_index.source_units[0].source_unit_id);
    assert.equal(result.source.text, fixture.preview.sourceUnits[0].text);
  });
}
