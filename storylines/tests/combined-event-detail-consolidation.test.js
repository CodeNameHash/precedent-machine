'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {fixture,id,seal}=require('./helpers/combined-event-detail-fixture');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft:createReading}=require('../lib/server/combined-lawyer-reading-draft');
const sha=x=>createHash('sha256').update(x).digest('hex');
function sample(){
  const texts=Array.from({length:7},(_,i)=>`Source ${i+1}: a meeting considered a proposal, with regulatory uncertainty.`);
  const bytes=Buffer.from(texts.join('\n'));let offset=0;
  const units=texts.map((text,i)=>{const row={document_id:id('document',1),source_unit_id:id('source-unit',i+1),start_byte:offset,end_byte:offset+Buffer.byteLength(text),text};offset=row.end_byte+1;return row;});
  const basis=fixture({documents:true,sourceBinding:{document_id:id('document',1),canonical_sha256:sha(bytes),background_range:{start_byte:0,end_byte:bytes.length,text_sha256:sha(bytes),source_unit_ids:units.map(x=>x.source_unit_id)}},sourceEvidence:units.map((u,i)=>({evidence_span_id:id('evidence-span',i+1),document_id:u.document_id,source_unit_id:u.source_unit_id,start_byte:u.start_byte,end_byte:u.end_byte,quotation:u.text}))});
  const event=basis.event_account.events[0],old=event.claims[0];
  const add=text=>{const c={...structuredClone(old),text};c.claim_id=contentId('combined-event-claim',{fact_account_id:c.fact_account_id,membership_id:c.membership_id,text,references:c.references});event.claims.push(c);event.presentation.displayable_claim_ids.push(c.claim_id);return c;};
  const retained=add('The meeting considered the initial draft.'),unique=add('Regulatory clearance remained uncertain.');
  const selected=basis.layout.events[0];selected.claims[0].card_role='NONE';
  selected.claims.push(...[retained,unique].map(c=>({claim_id:c.claim_id,detail_section:'discussion',card_role:'NONE',term_label:null})));
  selected.title_claim_id=retained.claim_id;
  basis.event_account=seal('combined-event-account',basis.event_account,'event_account_id');basis.layout.event_account_id=basis.event_account.event_account_id;
  basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');
  return {basis,reading:createReading(basis),source_units:units,canonical_bytes:bytes,entries:[{event_id:event.event_id,claim_id:old.claim_id,retained_claim_ids:[retained.claim_id],rationale:'The retained statement preserves all information in the earlier heading; the separate regulatory qualification must remain.'}],old,retained,unique};
}
test('reviewed detail-only suppression keeps the timeline card and all original claim evidence',()=>{
  const m=require('../lib/server/combined-event-detail-consolidation'),s=sample();
  s.basis.layout.events[0].claims.find(c=>c.claim_id===s.old.claim_id).card_role='EVENT_POINT';
  s.basis.layout=seal('combined-lawyer-reading-layout',s.basis.layout,'layout_id');
  s.reading=createReading(s.basis);
  const args={...s,mode:'DETAIL_ONLY'},review=m.createReviewedEventDetailConsolidation(args);
  assert.equal(review.schema,'reviewed-event-detail-consolidation/2');
  const result=m.applyReviewedEventDetailConsolidation({...args,review});
  assert.deepEqual(result.reading.draft.events[0].card,s.reading.draft.events[0].card);
  assert.deepEqual(require('../lib/storylines/lawyer-reading-draft').inspectLawyerReadingDraft(result.reading.draft,s.source_units.length),[]);
  assert.deepEqual(result.basis.event_account,s.basis.event_account);
  assert.deepEqual(result.basis.fact_account,s.basis.fact_account);
  assert(!Object.values(result.reading.draft.events[0].detail).flat().some(c=>c.id===s.old.claim_id));
  const placement=result.basis.layout.events[0].claims.find(c=>c.claim_id===s.old.claim_id);
  assert.equal(placement.card_role,'EVENT_POINT');
  assert.equal(placement.detail_visibility,'SUPPRESSED_BY_REVIEW');
  assert.deepEqual(createReading(JSON.parse(JSON.stringify(result.basis))),result.reading);
  const prepare=require('../lib/server/combined-event-detail').createCombinedEventDetailPreparation;
  const before=prepare(s.basis).getEventDetail(s.reading.draft.events[0].id);
  const after=prepare(result.basis).getEventDetail(result.reading.draft.events[0].id);
  assert.deepEqual(after.evidence_bank,before.evidence_bank);
  assert(after.display_claims.some(c=>c.claim_id===s.old.claim_id));
  const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(require('../components/storylines/LawyerEventDetails').LawyerEventDetails,
    {event:result.reading.draft.events[0],events:result.reading.draft.events,preparedDetail:after,styles:{},inlineSource:()=>null,onJump(){}}));
  assert(!html.includes(s.old.text));assert(html.includes(s.unique.text));
  const tampered=structuredClone(result.basis);
  delete tampered.layout.events[0].claims.find(c=>c.claim_id===s.old.claim_id).detail_visibility;
  tampered.layout=seal('combined-lawyer-reading-layout',tampered.layout,'layout_id');
  assert.throws(()=>createReading(tampered),/LAYOUT_CHANGED/);
});
test('detail suppression cannot be added to an unreviewed layout',()=>{
  const s=sample();
  s.basis.layout.events[0].claims[0].detail_visibility='SUPPRESSED_BY_REVIEW';
  s.basis.layout=seal('combined-lawyer-reading-layout',s.basis.layout,'layout_id');
  assert.throws(()=>createReading(s.basis),/CLAIM_PLACEMENT_INVALID|REVIEW_REQUIRED/);
});
test('reviewed detail consolidation creates a new reading while retaining original claims, source and unique qualifications',()=>{
  const m=require('../lib/server/combined-event-detail-consolidation'),s=sample(),before=structuredClone(s.basis);
  const review=m.createReviewedEventDetailConsolidation(s);
  const result=m.applyReviewedEventDetailConsolidation({...s,review});
  assert.notEqual(result.reading.revision,s.reading.revision);
  assert.deepEqual(s.basis,before);
  for(const key of ['source_account','fact_account','event_account','source_index'])assert.deepEqual(result.basis[key],s.basis[key]);
  const rows=Object.values(result.reading.draft.events[0].detail).flat();
  assert(!rows.some(x=>x.id===s.old.claim_id));assert(rows.some(x=>x.id===s.retained.claim_id));assert(rows.some(x=>x.id===s.unique.claim_id));
  assert.deepEqual(createReading(JSON.parse(JSON.stringify(result.basis))),result.reading);
  assert.equal(result.receipt.fact_acceptance,false);
});
test('normal detail preparation and sidebar render use the new selection without losing search or source inventories',()=>{
  const m=require('../lib/server/combined-event-detail-consolidation'),s=sample();
  const result=m.applyReviewedEventDetailConsolidation({...s,review:m.createReviewedEventDetailConsolidation(s)});
  const {createCombinedEventDetailPreparation}=require('../lib/server/combined-event-detail');
  const prepared=createCombinedEventDetailPreparation(result.basis),event=result.reading.draft.events[0],detail=prepared.getEventDetail(event.id);
  const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(require('../components/storylines/LawyerEventDetails').LawyerEventDetails,
    {event,events:result.reading.draft.events,preparedDetail:detail,styles:{},inlineSource:()=>null,onJump(){}}));
  assert(!html.includes(s.old.text));assert(html.includes('Regulatory clearance remained uncertain.'));
  for(const key of ['fact_account','source_account','event_account','semantic_review','reference_limitations','background_source'])
    assert.deepEqual(result.basis[key],s.basis[key]);
  assert.deepEqual(detail.evidence_bank,createCombinedEventDetailPreparation(s.basis).getEventDetail(event.id).evidence_bank);
  assert.deepEqual(detail.display_claims,createCombinedEventDetailPreparation(s.basis).getEventDetail(event.id).display_claims.filter(c=>c.claim_id!==s.old.claim_id));
});
test('no review leaves exact reading bytes unchanged and a missing cold review refuses',()=>{
  const m=require('../lib/server/combined-event-detail-consolidation'),s=sample(),bytes=JSON.stringify(s.reading);
  assert.equal(JSON.stringify(createReading({...s.basis,detail_consolidation_review:null})),bytes);
  const result=m.applyReviewedEventDetailConsolidation({...s,review:m.createReviewedEventDetailConsolidation(s)});
  delete result.basis.detail_consolidation_review;
  assert.throws(()=>createReading(result.basis),/REVIEW_REQUIRED/);
});
test('stale readings, changed claims, foreign targets, circular omissions and incomplete evidence refuse',()=>{
  const m=require('../lib/server/combined-event-detail-consolidation');
  for(const change of [
    s=>s.entries[0].retained_claim_ids=[id('combined-event-claim',999)],
    s=>s.entries[0].retained_claim_ids=[s.old.claim_id],
    s=>s.entries.push({...s.entries[0]}),
    s=>s.entries.push({event_id:s.entries[0].event_id,claim_id:s.unique.claim_id,retained_claim_ids:[s.old.claim_id],rationale:'Circular omission is not retained coverage.'}),
    s=>s.entries[0].claim_id=s.retained.claim_id,
    s=>s.canonical_bytes=Buffer.from('changed source'),
    s=>s.source_units[0].text='changed source',
    s=>s.entries[0].rationale=''
  ]){const s=sample();change(s);assert.throws(()=>m.createReviewedEventDetailConsolidation(s),/EVENT_DETAIL_CONSOLIDATION_/);}
  const s=sample(),review=m.createReviewedEventDetailConsolidation(s);
  assert.throws(()=>m.applyReviewedEventDetailConsolidation({...s,reading:{...s.reading,revision:'0'.repeat(64)},review}),/READING_CHANGED/);
  for(const change of [
    r=>r.entries[0].claim.text='Changed but resealed',
    r=>r.entries[0].retained_claims[0].references[0].evidence_span_ids=[],
    r=>r.evidence[0].quotation='Wrong exact evidence',
    r=>r.entries[0].event_id=s.basis.event_account.events[1].event_id,
    r=>r.reading_revision='0'.repeat(64)
  ]){let changed=structuredClone(review);change(changed);changed=seal('event-detail-consolidation-review',changed,'review_id');assert.throws(()=>m.applyReviewedEventDetailConsolidation({...s,review:changed}),/EVENT_DETAIL_CONSOLIDATION_/);}
});
test('changed applied placements and altered selected checks refuse on cold reconstruction',()=>{
  const m=require('../lib/server/combined-event-detail-consolidation'),s=sample();
  const result=m.applyReviewedEventDetailConsolidation({...s,review:m.createReviewedEventDetailConsolidation(s)});
  const changed=structuredClone(result.basis);changed.layout.events[0].claims.pop();changed.layout=seal('combined-lawyer-reading-layout',changed.layout,'layout_id');
  assert.throws(()=>createReading(changed),/LAYOUT_CHANGED/);
  const held=structuredClone(result.basis);held.fact_account.records[0].checks.model.state='UNRESOLVED';
  assert.throws(()=>m.validateAppliedEventDetailConsolidation(held),/HELD_RECORD/);
  const stale=structuredClone(result.basis);
  stale.detail_consolidation_review.reading_revision='0'.repeat(64);
  stale.detail_consolidation_review=seal('event-detail-consolidation-review',stale.detail_consolidation_review,'review_id');
  stale.layout.detail_consolidation_review_id=stale.detail_consolidation_review.review_id;
  stale.layout=seal('combined-lawyer-reading-layout',stale.layout,'layout_id');
  assert.throws(()=>createReading(stale),/PARENT_REVISION_CHANGED/);
});
test('compiled cold resolver returns the same derived detail and refuses changed pinned basis',async t=>{
 for(const mode of ['OMIT_PLACEMENT','DETAIL_ONLY']){
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const m=require('../lib/server/combined-event-detail-consolidation'),s=sample(),result=m.applyReviewedEventDetailConsolidation({...s,review:m.createReviewedEventDetailConsolidation({...s,mode})});
  const prepared=require('../lib/server/combined-event-detail').createCombinedEventDetailPreparation(result.basis);
  const {SCHEMA,COMPILER_VERSION,loadCompiledRegisteredReadingResolver}=require('../lib/server/compiled-registered-reading');
  const registration=require('../lib/server/registered-combined-reading-binding').createRegisteredCombinedReadingRegistration({
    schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',registration_key:'synthetic-consolidation',transaction_id:'1'.repeat(64),
    analysis_run_id:id('analysis-run',1),analysis_snapshot_id:id('analysis-snapshot',1),source_bundle_id:id('local-source-bundle',1),
    reading_revision:result.reading.revision,preview_id:id('combined-lawyer-reading-preview',1),source_account_id:result.reading.source_account_id,
    fact_account_id:result.reading.fact_account_id,event_account_id:result.reading.event_account_id,source_index_id:result.reading.source_index_id,layout_id:result.reading.layout_id});
  const {schema,...registered}=registration,ids=result.reading.draft.events.map(e=>e.id);
  const binding=seal('registered-combined-reading-binding',{schema:'storylines-registered-combined-reading-binding/1.0.0',...registered,event_ids:ids},'binding_id');
  const basisBytes=Buffer.from(JSON.stringify(result.basis)),sources=s.source_units.map((u,index)=>({index,source_unit_id:u.source_unit_id,text:u.text}));
  const value={schema:SCHEMA,compiler_version:COMPILER_VERSION,registration,binding,
    inputs:[{path:'.extract-runs/basis.json',bytes:basisBytes.length,sha256:sha(basisBytes)}],
    preview:{sourceMode:'shared',revision:result.reading.revision,previewId:registration.preview_id,issues:[],draft:result.reading.draft,
      sourceUnits:sources,viewSelections:result.reading.viewSelections},event_details:ids.map(id=>prepared.getEventDetail(id)),sources,
    source_paragraphs:sources.map(s=>({index:s.index,source_unit_id:s.source_unit_id,reading_revision:result.reading.revision}))};
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'detail-consolidation-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));fs.mkdirSync(path.join(directory,'.extract-runs'));
  fs.writeFileSync(path.join(directory,'.extract-runs/basis.json'),basisBytes);const bytes=Buffer.from(JSON.stringify(value));fs.writeFileSync(path.join(directory,'.extract-runs/compiled.json'),bytes);
  const compiled={path:'.extract-runs/compiled.json',sha256:sha(bytes)},resolver=loadCompiledRegisteredReadingResolver({directory,registration,compiled});
  const selection=Object.fromEntries(['selection_kind','registration_key','transaction_id','reading_revision'].map(k=>[k,registration[k]]));
  assert.deepEqual((await resolver.resolvePreview(selection)).preview.draft,result.reading.draft);
  for(const event_id of ids)assert.deepEqual((await resolver.resolveEventDetail({...selection,event_id})).event_detail,prepared.getEventDetail(event_id));
  const render=(event,detail)=>require('react-dom/server').renderToStaticMarkup(require('react').createElement(require('../components/storylines/LawyerEventDetails').LawyerEventDetails,
    {event,events:result.reading.draft.events,preparedDetail:detail,styles:{},inlineSource:()=>null,onJump(){}}));
  const cold=(await resolver.resolvePreview(selection)).preview;
  for(const event of cold.draft.events)assert.equal(render(event,(await resolver.resolveEventDetail({...selection,event_id:event.id})).event_detail),
    render(result.reading.draft.events.find(e=>e.id===event.id),prepared.getEventDetail(event.id)));
  await assert.rejects(()=>resolver.resolvePreview({...selection,reading_revision:s.reading.revision}),/SELECTION_MISMATCH/);
  fs.appendFileSync(path.join(directory,'.extract-runs/basis.json'),' ');
  assert.throws(()=>loadCompiledRegisteredReadingResolver({directory,registration,compiled}),/INPUT_CHANGED/);
 }
});
test('current saved Metsera keeps exact valuation associations and actual search index after two reviewed omissions',t=>{
  const fs=require('node:fs'),compiledPath='.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json';
  if(!fs.existsSync(compiledPath)){t.skip('Private current Metsera package unavailable');return;}
  const bytes=fs.readFileSync(compiledPath);assert.equal(sha(bytes),'8fc6ba1bf01550ccaa8241b46d0f5a4f677f145b722b61be9279a950c1aedeb8');
  const compiled=JSON.parse(bytes);for(const input of compiled.inputs)assert.equal(sha(fs.readFileSync(input.path)),input.sha256);
  const basis=JSON.parse(fs.readFileSync(compiled.inputs.find(x=>x.path.endsWith('.basis.json')).path)),reading=createReading(basis);
  assert.equal(reading.revision,compiled.registration.reading_revision);
  const source=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:'.extract-runs/combined-product-metsera-20260913'});
  const event=basis.event_account.events.find(e=>e.event_id==='occurrence:801af09b63511473301f4359b94d526197229e338bec51a2822398ccd8b6d010');
  const entries=[['bdd339','cbe39'],['2cf0a5','db23b6']].map(([a,b])=>({event_id:event.event_id,
    claim_id:event.claims.find(c=>c.claim_id.startsWith('combined-event-claim:'+a)).claim_id,
    retained_claim_ids:[event.claims.find(c=>c.claim_id.startsWith('combined-event-claim:'+b)).claim_id],
    rationale:'Independent agent review of exact source 4: retained text preserves the meeting identity or full value, closing-certainty and conditional IPO direction. Separate IPO and regulatory qualifications stay displayed.'}));
  const m=require('../lib/server/combined-event-detail-consolidation'),args={basis,reading,entries,source_units:source.bundle.source_units,canonical_bytes:source.readCanonicalBytes()};
  const result=m.applyReviewedEventDetailConsolidation({...args,review:m.createReviewedEventDetailConsolidation(args)});
  const associations=require('../lib/server/combined-calculation-associations').selectReviewedCalculationAssociations;
  assert.deepEqual(associations({basis:result.basis}),associations({basis}));
  assert.deepEqual(result.basis.calculation_association_reviews,basis.calculation_association_reviews);
  assert.deepEqual(require('../lib/server/combined-search').createCombinedSearchIndex(result.basis),require('../lib/server/combined-search').createCombinedSearchIndex(basis));
  const prepared=require('../lib/server/combined-event-detail').createCombinedEventDetailPreparation(result.basis),selected=result.reading.draft.events.find(e=>e.id===event.event_id);
  const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(require('../components/storylines/LawyerEventDetails').LawyerEventDetails,
    {event:selected,events:result.reading.draft.events,preparedDetail:prepared.getEventDetail(event.event_id),styles:{},inlineSource:()=>null,onJump(){}}));
  assert(!html.includes('>Board meeting<'));assert(!html.includes('Value and closing certainty were meaningfully insufficient.'));
  assert(html.includes('The Board found Party 1'));assert(html.includes('possibility that clearance would not be obtained'));
  const proof=basis.calculation_association_reviews.find(r=>r.proofs?.length).proofs[0],target=basis.event_account.events.find(e=>e.event_id===proof.valuation.event_id);
  const other=target.claims.find(c=>c.claim_id!==proof.valuation.claim.claim_id);
  assert.throws(()=>m.createReviewedEventDetailConsolidation({...args,entries:[{event_id:target.event_id,claim_id:proof.valuation.claim.claim_id,retained_claim_ids:[other.claim_id],rationale:'Attempted omission of a valuation witness.'}]}),/CALCULATION_PARTICIPANT/);
  const changed=structuredClone(result.basis);changed.calculation_association_reviews.find(r=>r.proofs?.length).proofs[0].proposal_name='Changed target';
  assert.throws(()=>createReading(changed),/VALUATION_ASSOCIATION|CALCULATION_ASSOCIATIONS/);
  for(const input of compiled.inputs)assert.equal(sha(fs.readFileSync(input.path)),input.sha256);
});
