'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { contentId } = require('../lib/storylines/phase0-analysis');
const { createRegisteredCombinedReadingRegistration }
  = require('../lib/server/registered-combined-reading-binding');
const { createRegisteredCombinedReadingRuntime, selectionOf }
  = require('../lib/server/registered-combined-reading-runtime');

const id = (kind, value) => `${kind}:${value.repeat(64)}`;
const revision = '1'.repeat(64);
const eventId = id('occurrence', '2');
const groupId = id('combined-timeline-group', '3');
const sourceId = id('source-unit', '4');
const transactionId = '5'.repeat(64);
const runId = id('analysis-run', '6');
const snapshotId = id('analysis-snapshot', '7');
const sourceBundleId = id('local-source-bundle', '8');
const factId = id('combined-fact-account', '9');
const eventAccountId = id('combined-event-account', 'a');
const sourceIndexId = id('combined-lawyer-reading-source-index', 'b');
const layoutId = id('combined-lawyer-reading-layout', 'c');
const documentId = 'd'.repeat(64);
const canonical = 'e'.repeat(64);
const rangeHash = 'f'.repeat(64);

function fixture({exclusivity=false,subjects=null,concept=null,detailBytes=0}={}) {
  const sourceAccount = { schema: 'storylines-ordinary-chronological-account/1.0.0',
    transaction_id: transactionId, analysis_snapshot_id: snapshotId,
    read_scope: { analysis_run_id: runId }, dated_occurrences: [],
    uncertain_occurrences: [] };
  const sourceAccountId = contentId('ordinary-chronological-account', sourceAccount);
  const previewBody = { schema: 'storylines-combined-lawyer-reading-preview/1.0.0',
    source_account_id: sourceAccountId, fact_account_id: factId,
    event_account_id: eventAccountId, source_index_id: sourceIndexId,
    layout_id: layoutId, revision,
    draft: { schema: 'lawyer-reading-draft/1', events: [{ id: eventId,
      date: { label: 'Sep 1, 2025' }, source_units: [0], card_sources: { title: [0] },
      card: subjects?{kind:'board',title:'Exact meeting',subject:null,attendees:[],determinations:[],assessment:null}
        :{ kind: 'event', title: 'Exact event', points: [] },
      detail: { discussion: [], advice: [], decisions: [], terms: [], follow_up: [] },
      related: [], timeline_visibility: 'TIMELINE' }], coverage: [], limitations: [] },
    viewSelections: { timeline_groups: [{ group_id: groupId }] },
    sourceUnits: [{ index: 0, text: 'Exact source.' }] };
  const previewId = contentId('combined-lawyer-reading-preview', previewBody);
  const preview = { sourceMode: 'shared', issues: [], revision,
    previewId, sourceAccountId, factAccountId: factId, eventAccountId,
    sourceIndexId, layoutId, draft: previewBody.draft,
    viewSelections: previewBody.viewSelections, sourceUnits: previewBody.sourceUnits };
  const sourceBinding = { analysis_snapshot_id: snapshotId,
    read_scope: { analysis_run_id: runId }, document_id: documentId,
    canonical_sha256: canonical, background_range: { range_key: 'BACKGROUND',
      document_id: documentId, start_byte: 1, end_byte: 10,
      text_sha256: rangeHash, source_unit_ids: [sourceId] } };
  const basis = { source_account: sourceAccount,
    fact_account: { account_id: factId, source_account_id: sourceAccountId,
      source_binding: sourceBinding },
    source_index: { source_index_id: sourceIndexId,
      source_units: [{ index: 0, source_unit_id: sourceId }] } };
  const bundle = { bundle_id: sourceBundleId, transaction_id: transactionId,
    package_document: { canonical_sha256: canonical },
    source_units: [{ source_unit_id: sourceId, text: 'Exact source.' }],
    ordered_section: { document_id: documentId, ranges: [{ range_key: 'BACKGROUND',
      document_id: documentId, start_byte: 1, end_byte: 10,
      text_sha256: rangeHash, source_unit_ids: [sourceId] }] } };
  const detailBinding = { source_account_id: sourceAccountId,
    fact_account_id: factId, event_account_id: eventAccountId,
    source_index_id: sourceIndexId, layout_id: layoutId, reading_revision: revision };
  const detailBody = { schema: 'combined-event-detail/1', binding: detailBinding,
    event: { event_id: eventId,...(subjects?{subjects}:{}),...(concept?{concept_id:concept}:{}) },
    display_claims: detailBytes?[{text:'x'.repeat(detailBytes)}]:[],...(exclusivity?{process:{exclusivity:[{kind:'REQUESTED'}]}}:{}) };
  const detail = { ...detailBody, detail_id: contentId('combined-event-detail', detailBody) };
  const registration = createRegisteredCombinedReadingRegistration({
    schema: 'storylines-registered-combined-reading/1.0.0',
    selection_kind: 'COMBINED_READING', registration_key: 'fixture-v1',
    transaction_id: transactionId, analysis_run_id: runId,
    analysis_snapshot_id: snapshotId, source_bundle_id: sourceBundleId,
    reading_revision: revision, preview_id: previewId,
    source_account_id: sourceAccountId, fact_account_id: factId,
    event_account_id: eventAccountId, source_index_id: sourceIndexId,
    layout_id: layoutId });
  const runtime = createRegisteredCombinedReadingRuntime({ registrations: [registration],
    loadPreview: async () => preview, loadBasis: async () => basis,
    loadSourceBundle: async () => bundle,
    bindDetails: () => ({ reading_revision: revision, event_ids: [eventId],
      getEventDetail: () => detail,
      getSourceParagraph: index => ({index,reading_revision:revision,source_unit_id:sourceId,
        events:[],records:[],issues:[],issue_availability:'SELECTED_RECORD_CHECKS_ONLY_REFERENCE_ISSUE_LIST_NOT_INCLUDED'}) }) });
  return { runtime, registration, selection: selectionOf(registration), preview,
    detail };
}

test('checked source concept distinguishes Board action from a meeting without changing cards',async()=>{
  for(const [concept,expected] of [['governance.decision',false],['meeting.occurrence',true]]){
    const f=fixture({subjects:[],concept}),before=structuredClone(f.preview);
    const page=await f.runtime.readPage(f.selection);
    assert.equal(page.preview.presentation.events[eventId].board_is_meeting,expected);
    const detail=await f.runtime.demand(f.selection,{mode:'events',revision,preview_id:f.registration.preview_id,event_id:[eventId]});
    assert.equal(detail.events[0].presentation.board_is_meeting,expected);
    assert.deepEqual(f.preview,before);
  }
});

test('verified Board subjects are additive presentation context without changing saved identity or links',async()=>{
  const f=fixture({subjects:[
    {status:'STATED',value:'Response to Party 1 proposal',references:[{source_indices:[0]}]},
    {status:'STATED',value:'Response to Party 1 proposal',references:[{source_indices:[0]}]},
    {status:'UNKNOWN',value:'Held subject',references:[{source_indices:[0]}]},
    {status:'STATED',value:'No source',references:[]}
  ]});
  const before=structuredClone(f.preview),expected={board_subjects:[{text:'Response to Party 1 proposal',source_units:[0]}]};
  const page=await f.runtime.readPage(f.selection);
  assert.deepEqual(page.preview.presentation.events[eventId],expected);
  assert.equal(page.preview.draft.events[0].card.subject,null);
  assert.deepEqual(f.preview,before);assert.equal(page.preview.revision,revision);assert.equal(page.preview.previewId,f.registration.preview_id);
  const result=await f.runtime.demand(f.selection,{mode:'events',revision,preview_id:f.registration.preview_id,event_id:[eventId]});
  assert.deepEqual(result.events[0].presentation,{...expected,proposal_value_history:null,topic_history:null});assert.deepEqual(result.events[0].related,[]);
  assert.deepEqual(f.preview,before);assert.equal(result.events[0].preparedDetail.detail_id,f.detail.detail_id);
});

test('Board presentation refuses subjects changed after the detail was checked',async()=>{
  const f=fixture({subjects:[{status:'STATED',value:'Checked subject',references:[{source_indices:[0]}]}]});
  f.detail.event.subjects[0].value='Unverified replacement';
  await assert.rejects(()=>f.runtime.readPage(f.selection),/EVENT_DETAIL_MISMATCH/);
});

test('Background demand uses the registered source and prepared basis at the exact saved revision',async()=>{
  const value=fixture();
  const result=await value.runtime.demand(value.selection,{mode:'background',revision,
    preview_id:value.registration.preview_id,index:'0'});
  assert.equal(result.registration_id,value.registration.registration_id);
  assert.equal(result.paragraph.reading_revision,revision);
  assert.equal(result.paragraph.source_unit_id,sourceId);
  assert.equal(result.paragraph.index,0);
  await assert.rejects(value.runtime.demand(value.selection,{mode:'background',revision,
    preview_id:value.registration.preview_id,index:'1'}),/SOURCE_UNKNOWN/);
});

test('page and demand use one registered binding and exact prepared detail', async () => {
  const value = fixture();
  const page = await value.runtime.readPage(value.selection);
  assert.equal(page.binding.registration_id, value.registration.registration_id);
  assert.equal(page.preview.sourceUnits.length, 0);
  assert.equal(page.preview.draft.events[0].detail.discussion.length, 0);
  const result = await value.runtime.demand(value.selection, { mode: 'events',
    revision, preview_id: value.registration.preview_id, event_id: eventId });
  assert.equal(result.registration_id, page.binding.registration_id);
  assert.equal(result.binding_id, page.binding.binding_id);
  assert.deepEqual(result.events[0].preparedDetail, value.detail);
});

test('completed page presentation is immutable and reused after exact selection checks',async()=>{
  const value=fixture(),first=await value.runtime.readPage(value.selection);
  assert.equal(first,await value.runtime.readPage(value.selection));
  assert(Object.isFrozen(first.preview));assert(Object.isFrozen(first.preview.draft.events));
  await assert.rejects(value.runtime.readPage({...value.selection,reading_revision:'0'.repeat(64)}),/SELECTION_MISMATCH/);
});
test('Process view discovers typed owners from the pinned account without event_ids in the request',async()=>{
  const value=fixture({exclusivity:true}),query={mode:'view',view:'process',revision,preview_id:value.registration.preview_id};
  const result=await value.runtime.demand(value.selection,query);
  assert.deepEqual(result.event_ids,[eventId]);
  assert.equal(result.registration_id,value.registration.registration_id);
  const loaded=await value.runtime.demand(value.selection,{mode:'events',revision,preview_id:value.registration.preview_id,event_id:result.event_ids[0]});
  assert.deepEqual(loaded.events[0].preparedDetail,value.detail);
  assert.equal(result.detail_scope,'PROCESS_VIEW');
  assert.deepEqual(result.events,loaded.events.map(require('../lib/server/lawyer-process-view-summary').processViewSummary));
  assert.equal(loaded.events[0].detail_scope,undefined,'full sidebar detail remains separate from a view summary');
  assert.equal((await value.runtime.demand(value.selection,query)).events,result.events,'verified view payload is reused');
  assert.equal(loaded.binding_id,result.binding_id);
  await assert.rejects(value.runtime.demand(value.selection,{...query,revision:'0'.repeat(64)}),/REVISION_CHANGED/);
  await assert.rejects(value.runtime.demand(value.selection,{...query,event_id:eventId}),/QUERY_INVALID/);
});

test('a view larger than the response limit retains bounded membership for the batch reader',async()=>{
  const value=fixture({exclusivity:true,detailBytes:2000000});
  const result=await value.runtime.demand(value.selection,{mode:'view',view:'process',revision,preview_id:value.registration.preview_id});
  assert.deepEqual(result.event_ids,[eventId]);assert.equal(Object.hasOwn(result,'events'),false);
  assert(Buffer.byteLength(JSON.stringify(result))<2000000);
});

test('sources and comment targets remain inside the registered revision', async () => {
  const value = fixture();
  const result = await value.runtime.demand(value.selection, { mode: 'sources',
    revision, preview_id: value.registration.preview_id, index: '0' });
  assert.deepEqual(result.source_units, [{ index: 0, text: 'Exact source.' }]);
  const event = await value.runtime.resolveCommentTarget(value.selection, eventId);
  const group = await value.runtime.resolveCommentTarget(value.selection, groupId);
  assert.equal(event.binding.binding_id, result.binding_id);
  assert.equal(group.event_binding.event_id, groupId);
  await assert.rejects(value.runtime.resolveCommentTarget(value.selection,
    id('occurrence', '0')), /_EVENT_NOT_BOUND$/);
});

test('demand refuses a rebound revision or preview before returning content', async () => {
  const value = fixture();
  await assert.rejects(value.runtime.demand(value.selection, { mode: 'sources',
    revision: '0'.repeat(64), preview_id: value.registration.preview_id,
    index: '0' }), /REVISION_CHANGED/);
  await assert.rejects(value.runtime.demand(value.selection, { mode: 'sources',
    revision, preview_id: id('combined-lawyer-reading-preview', '0'),
    index: '0' }), /REVISION_CHANGED/);
});

test('the trusted Metsera registration is exact and immutable', () => {
  const { METSERA_COMBINED_READING_V4 } = require('../lib/server/registered-combined-reading-runtime');
  assert.equal(METSERA_COMBINED_READING_V4.registration_id,
    'registered-combined-reading:4de4ff118e8891524d8042dff848787f50272c432b1fe0d8b20766c643cd84a5');
  assert.equal(METSERA_COMBINED_READING_V4.transaction_id,
    '1cf52f329e480f8186f696e36c3f569ac4716c725bb3d45d830f03a9089d6d7a');
  assert.equal(METSERA_COMBINED_READING_V4.reading_revision,
    '0537747565db1d0ebec03fb0e71ce7e96aad02d0a7ebdcf1564305a48fc9473f');
  assert.equal(Object.isFrozen(METSERA_COMBINED_READING_V4), true);
});

test('the default server runtime is reused within one process', () => {
  const { registeredCombinedReadingRuntime }
    = require('../lib/server/registered-combined-reading-runtime');
  assert.strictEqual(registeredCombinedReadingRuntime(),
    registeredCombinedReadingRuntime());
});

test('event demand never reloads prepared detail from the current working directory', async () => {
  const module = require('../lib/server/lawyer-reading-prepared-detail');
  const previous = module.loadPreparedSharedEventDetails;
  let calls = 0;
  module.loadPreparedSharedEventDetails = async () => {
    calls += 1;
    throw new Error('UNREGISTERED_DIRECTORY_READ');
  };
  try {
    const value = fixture();
    const result = await value.runtime.demand(value.selection, { mode: 'events',
      revision, preview_id: value.registration.preview_id, event_id: eventId });
    assert.deepEqual(result.events[0].preparedDetail, value.detail);
    assert.equal(calls, 0);
  } finally { module.loadPreparedSharedEventDetails = previous; }
});
