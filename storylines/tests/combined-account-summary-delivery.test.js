'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const summary=require('../lib/server/combined-reading-account-summary');
const {saveCombinedReadingLocalPreview:save,loadCombinedReadingLocalPreview:load}=require('../lib/server/combined-reading-local-preview');
const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
const {createRegisteredCombinedReadingRegistration}=require('../lib/server/registered-combined-reading-binding');
const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
const {SHARED_PREVIEW_LATEST_RELATIVE_PATH:LATEST}=require('../lib/server/lawyer-reading-preview');
const baseline=path.resolve(__dirname,'../.extract-runs/combined-account-summary-baseline-20260914');
const product=path.resolve(__dirname,'../.extract-runs/combined-product-metsera-20260913');
const queue=path.resolve(__dirname,'../.extract-runs/reviewed-grouping-reading-queue-20260914-v2');
const outlineDirectory=path.resolve(__dirname,'../.extract-runs/extraction-full-background-20260913');
const present=fs.existsSync(path.join(baseline,'reading.json'));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
let cached;
function fixture(){
  if(cached)return cached;
  const reading=read(path.join(baseline,'reading.json')),basis=read(path.join(baseline,'basis.json'));
  const source_units=read(path.join(outlineDirectory,'inputs.json')).source_units,coverage=read(path.join(baseline,'coverage.json'));
  assert.deepEqual(source_units.map(({index,source_unit_id,text})=>({index,source_unit_id,text})),read(path.join(baseline,'source-units.json')));
  basis.canonical_bytes=loadLocalSourceBundle({directory:product}).readCanonicalBytes();
  basis.original_generations=Array.from({length:13},(_,index)=>{
    const directory=path.join(queue,'batch-'+String(index).padStart(2,'0'));
    return {request:read(path.join(directory,'request.json')),output:read(path.join(directory,'generation.result.json')).output};
  });
  const source_outline={output:read(path.join(outlineDirectory,'source-outline.result.json')).output,
    ...Object.fromEntries([['request_sha256','request.json'],['native_final_sha256','final.txt'],['parsed_sha256','parsed.json'],['result_sha256','result.json']]
      .map(([key,suffix])=>[key,sha(path.join(outlineDirectory,'source-outline.'+suffix))]))};
  const request=summary.buildCombinedReadingAccountSummaryRequest({reading,basis,source_units,source_outline});
  const proposed=new Map(basis.original_generations.flatMap(run=>run.output.proposed_claims).map(event=>[event.event_id,event]));
  const output={schema:summary.OUTPUT_SCHEMA,request_id:request.request_id,events:request.events.map(event=>{
    const previous=proposed.get(event.event_id);
    return {event_id:event.event_id,title:previous.title,summary:previous.summary,coverage:event.members.map(member=>{
      const id=member.record_ref.record_id;
      const indexes=previous.summary.flatMap((row,index)=>row.references.some(ref=>ref.record_ref.record_id===id)?[index]:[]);
      const ids=event.original_detail_claim_ids.filter(idValue=>event.claims.find(row=>row.claim_id===idValue).references.some(ref=>ref.record_ref.record_id===id));
      const identity=event.identity_record_ids.includes(id);
      const indices=[...new Set(member.evidence_span_ids.map(spanId=>{
        const span=request.evidence_bank.find(row=>row.evidence_span_id===spanId);
        return source_units.findIndex(unit=>unit.source_unit_id===span.source_unit_id);
      }))];
      return {category:identity?'IDENTITY':'OTHER',record_refs:[member.record_ref],source_indices:indices,
        disposition:indexes.length?'SUMMARY':ids.length?'DETAIL_ONLY':identity?'DISPLAYED_IDENTITY':'UNRESOLVED_MATERIAL',
        summary_indexes:indexes,detail_claim_ids:ids,
        explanation:'Synthetic unchanged-output delivery test. This is reference coverage only, not a source-meaning finding.'};
    })};
  })};
  const result=summary.applyCombinedReadingAccountSummary({reading,basis,source_units,request,output});
  const snapshot=createFilePhase1AStore({directory:path.join(product,'analysis'),readOnly:true}).getSnapshot(basis.fact_account.source_binding.analysis_snapshot_id);
  cached={assembled:{reading:result.reading,basis:result.basis,source_units,coverage},
    background_source:{snapshot,canonical_bytes:basis.canonical_bytes}};
  return cached;
}
function temporary(t){const directory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'summary-delivery-')));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return directory;}
test('summary history survives immutable preview, detail and search without replacing latest',{skip:!present},async t=>{
  const input=fixture(),directory=temporary(t),saved=save({directory,...input});
  const loaded=await load({directory,revision:saved.revision});
  assert.equal(fs.existsSync(path.join(directory,LATEST)),false);
  assert.equal(loaded.preview.sourceUnits.length,95);
  assert.equal(loaded.preview.draft.events.length,119);
  assert.deepEqual(loaded.reading.account_summary_applications,input.assembled.reading.account_summary_applications);
  assert.deepEqual(loaded.basis.account_summary_records,input.assembled.basis.account_summary_records);
  assert.equal(loaded.search_index.event_account_id,loaded.reading.event_account_id);
  assert.equal(loaded.search_index.grouping_search_eligibility.coverage_audit_id,
    input.assembled.basis.reviewed_grouping_binding.coverage_audit_id);
  const held=new Set(input.assembled.coverage.records.filter(row=>row.state==='UNRESOLVED_HELD').map(row=>row.record_ref.record_id));
  assert.equal(held.size,5);
  for(const row of loaded.search_index.records)if(held.has(row.record_ref.record_id))assert.equal(row.coded_search_eligible,false);
  assert.equal(loaded.basis.canonical_bytes,undefined);
  assert.equal(loaded.receipt.account_summary_applications_sha256.length,64);
  for(const event of input.assembled.basis.account_summary_records[0].request.events){
    const detail=loaded.prepared_detail.getEventDetail(event.event_id);
    assert.equal(detail.event.event_id,event.event_id);
    const placements=loaded.basis.layout.events.find(row=>row.event_id===event.event_id).claims;
    assert(event.original_detail_claim_ids.every(id=>placements.some(row=>row.claim_id===id)));
  }
});
test('historical summary preview rejects changed grouping coverage before writing',{skip:!present},t=>{
  const directory=temporary(t),input=structuredClone(fixture());
  input.background_source.canonical_bytes=Buffer.from(input.background_source.canonical_bytes);
  input.assembled.coverage.records.find(row=>row.state==='UNRESOLVED_HELD').state='OWNED';
  assert.throws(()=>save({directory,...input}),/GROUPING_SEARCH_COVERAGE_CHANGED/);
  assert.deepEqual(fs.readdirSync(directory),[]);
});
test('missing or resealed incorrect summary history is refused before save',{skip:!present},t=>{
  const directory=temporary(t);
  for(const mutate of [input=>delete input.assembled.basis.account_summary_records,
    input=>{const application=input.assembled.basis.account_summary_applications[0];application.output_sha256='a'.repeat(64);
      delete application.application_id;application.application_id=contentId('combined-reading-account-summary-application',application);},
    input=>{input.assembled.basis.account_summary_records[0].output.events[0].title.text+=' changed';}]){
    const input=structuredClone(fixture());input.background_source.canonical_bytes=Buffer.from(input.background_source.canonical_bytes);
    mutate(input);assert.throws(()=>save({directory,...input}),/SUMMARY_LINEAGE_CHANGED/);
  }
  assert.deepEqual(fs.readdirSync(directory),[]);
});
test('edited reading opens through the normal registered page and detail interface',{skip:!present},async t=>{
  const directory=temporary(t),saved=save({directory,...fixture()}),loaded=await load({directory,revision:saved.revision});
  const basis=loaded.basis,preview=loaded.preview,bundle=loadLocalSourceBundle({directory:product});
  const registration=createRegisteredCombinedReadingRegistration({
    schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',registration_key:'summary-delivery-test',
    transaction_id:basis.source_account.transaction_id,analysis_run_id:basis.source_account.read_scope.analysis_run_id,
    analysis_snapshot_id:basis.source_account.analysis_snapshot_id,source_bundle_id:bundle.bundle.bundle_id,
    reading_revision:preview.revision,preview_id:preview.previewId,source_account_id:preview.sourceAccountId,
    fact_account_id:preview.factAccountId,event_account_id:preview.eventAccountId,source_index_id:preview.sourceIndexId,layout_id:preview.layoutId});
  const runtime=createRegisteredCombinedReadingRuntime({registrations:[registration],loadPreview:async()=>preview,
    loadBasis:async()=>basis,loadSourceBundle:async()=>bundle});
  const selection=selectionOf(registration),page=await runtime.readPage(selection),eventId=preview.draft.events[0].id;
  assert.equal(page.preview.draft.events.length,119);
  assert.deepEqual(page.preview.sourceUnits,[]);
  assert.equal(page.preview.demand.source_count,95);
  assert(page.preview.draft.events.every(event=>Object.values(event.detail).every(rows=>rows.length===0)));
  assert.deepEqual(page.preview.draft.events.map(event=>event.card),preview.draft.events.map(event=>event.card));
  assert(Buffer.byteLength(JSON.stringify(page.preview))<500000,'All cards should load without the full extraction or source text.');
  const result=await runtime.demand(selection,{mode:'events',revision:preview.revision,preview_id:preview.previewId,event_id:eventId});
  assert.equal(result.events[0].preparedDetail.reading_notes_origin,'EARLIER_GENERATION');
  assert.equal(result.events[0].preparedDetail.event.event_id,eventId);
  const target=await runtime.resolveCommentTarget(selection,eventId);
  assert.equal(target.binding.reading_revision,preview.revision);
});
test('source-checked adviser identities survive edited-account saving without changing summary history',{
  skip:!present||!fs.existsSync(path.join(baseline,'adviser-identity-links-v1.json'))},async t=>{
  const directory=temporary(t),input=structuredClone(fixture());
  input.background_source.canonical_bytes=Buffer.from(input.background_source.canonical_bytes);
  input.assembled.basis.adviser_identity_links=read(path.join(baseline,'adviser-identity-links-v1.json'));
  const saved=save({directory,...input}),loaded=await load({directory,revision:saved.revision});
  assert.deepEqual(loaded.basis.adviser_identity_links,input.assembled.basis.adviser_identity_links);
  assert.deepEqual(loaded.basis.account_summary_records,input.assembled.basis.account_summary_records);
  assert.deepEqual(loaded.basis.fact_account,input.assembled.basis.fact_account);
  const rows=loaded.reading.viewSelections.advisers;
  const counsel=rows.find(row=>row.adviser==='Paul, Weiss, Rifkind, Wharton & Garrison LLP'&&row.client==='Metsera');
  assert.equal(counsel.attendance_items.length,15);
  assert(rows.some(row=>row.adviser==='Wachtell, Lipton, Rosen & Katz'&&row.client==='Pfizer'));
  assert(rows.every(row=>row.kind!=='ATTENDANCE_ONLY'));
  assert.equal(fs.existsSync(path.join(directory,LATEST)),false);
});
