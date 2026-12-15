'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const sha=x=>createHash('sha256').update(x).digest('hex');

test('reviewed card support survives the real saved-preview compiler and refuses unbound support',async t=>{
  const compiledPath='.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json';
  if(!fs.existsSync(compiledPath)){t.skip('Private retained Metsera source fixture unavailable');return;}
  const originalBytes=fs.readFileSync(compiledPath);assert.equal(sha(originalBytes),'8fc6ba1bf01550ccaa8241b46d0f5a4f677f145b722b61be9279a950c1aedeb8');
  const original=JSON.parse(originalBytes),verify=()=>{assert.equal(sha(fs.readFileSync(compiledPath)),sha(originalBytes));for(const input of original.inputs)assert.equal(sha(fs.readFileSync(input.path)),input.sha256);};verify();
  const prefix='.extract-runs/metsera-board-detail-consolidation-preparation-20261027-v2/';
  const preparationBytes=fs.readFileSync(prefix+'decision-preparation.json'),reviewBytes=fs.readFileSync(prefix+'source-review.json');
  assert.equal(sha(preparationBytes),'e3d4778f82a9d8e28c15dceed4d77b246abf10f71665413a2d64d6eb074fe2ec');
  assert.equal(sha(reviewBytes),'b14a9ae3328e071623b895b4d04c3f76349d161f7ba6d60df333f170a2a2ec5b');
  const preparation=JSON.parse(preparationBytes),independent=JSON.parse(reviewBytes),entry=preparation.entries.find(e=>e.claim_id.startsWith('combined-event-claim:8d2ae54'));
  assert(entry);assert.equal(independent.status,'SUPPORTED');assert(independent.claim_ids.includes(entry.claim_id));assert.equal(independent.fact_acceptance,false);
  const basis=JSON.parse(fs.readFileSync(original.inputs.find(p=>p.path.endsWith('.basis.json')).path));
  const {createCombinedLawyerReadingDraft:createReading}=require('../lib/server/combined-lawyer-reading-draft'),reading=createReading(basis);
  assert.equal(reading.revision,'46663538a72a49ab6cea28d4b8754ea9b3a99fd380616b79a25673bccd5d5845');
  const source=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:'.extract-runs/combined-product-metsera-20260913'});
  const m=require('../lib/server/combined-event-detail-consolidation'),args={basis,reading,mode:'DETAIL_ONLY',entries:[{event_id:entry.event_id,claim_id:entry.claim_id,retained_claim_ids:entry.retained_claim_ids,rationale:entry.source_review_rationale}],source_units:source.bundle.source_units,canonical_bytes:source.readCanonicalBytes()};
  const applied=m.applyReviewedEventDetailConsolidation({...args,review:m.createReviewedEventDetailConsolidation(args)});
  const event=applied.reading.draft.events.find(e=>e.id===entry.event_id),oldEvent=reading.draft.events.find(e=>e.id===entry.event_id);
  assert.deepEqual(event.card,oldEvent.card);assert.deepEqual(event.card_sources,oldEvent.card_sources);assert.deepEqual(event.source_units,oldEvent.source_units);
  const {eventSourceIndices,inspectLawyerReadingDraft}=require('../lib/storylines/lawyer-reading-draft');
  assert.deepEqual(eventSourceIndices(event),eventSourceIndices(oldEvent));
  for(const key of ['source_account','fact_account','event_account','source_index'])assert.deepEqual(applied.basis[key],basis[key]);
  assert(!Object.values(event.detail).flat().some(row=>row.id===entry.claim_id));
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',source_account_id:applied.reading.source_account_id,fact_account_id:applied.reading.fact_account_id,event_account_id:applied.reading.event_account_id,source_index_id:applied.reading.source_index_id,layout_id:applied.reading.layout_id,revision:applied.reading.revision,draft:applied.reading.draft,viewSelections:applied.reading.viewSelections,sourceUnits:original.preview.sourceUnits};
  if(applied.reading.source_origin_id)body.source_origin_id=applied.reading.source_origin_id;
  const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)},inspect=require('../lib/server/lawyer-reading-preview').inspectSharedPreview;
  assert.deepEqual(inspect(preview),[]);
  const oldRow=oldEvent.detail.decisions.find(row=>row.id===entry.claim_id);assert(oldRow);
  assert.deepEqual(event.card_support,[{...oldRow,section:'decisions'}]);
  for(const change of [
    e=>e.card_support.push({...e.card_support[0],id:'unreferenced-support'}),
    e=>{e.card_support.push({...e.card_support[0],id:'ignored-card-field-support'});e.card.terms=[{record_ids:['ignored-card-field-support']}];},
    e=>e.card_support.push(structuredClone(e.card_support[0])),
    e=>e.detail.decisions.push(structuredClone(oldRow)),
    e=>e.card_support[0].section='not-a-detail-section',
    e=>e.card_support[0].source_units=[original.preview.sourceUnits.length],
    e=>e.card_support[0].extra='unrecognised'
  ]){const draft=structuredClone(applied.reading.draft);change(draft.events.find(e=>e.id===event.id));assert(inspectLawyerReadingDraft(draft,original.preview.sourceUnits.length,{detailWordLimit:15000}).length>0);}
  const missing=structuredClone(applied.basis);delete missing.detail_consolidation_review;assert.throws(()=>createReading(missing),/REVIEW_REQUIRED/);
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'reviewed-card-preview-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const sourceDirectory='.extract-runs/source',previewDirectory='.extract-runs/previews';fs.mkdirSync(path.join(directory,sourceDirectory),{recursive:true});
  fs.copyFileSync('.extract-runs/combined-product-metsera-20260913/local-source-bundle.json',path.join(directory,sourceDirectory,'local-source-bundle.json'));
  const save=require('../lib/server/save-shared-reading-preview').saveSharedReadingPreview;
  save({directory,preview,basis:applied.basis,versionDirectory:previewDirectory,basis_serialisation:'COMPACT_JSON'});
  const registration=require('../lib/server/registered-combined-reading-binding').createRegisteredCombinedReadingRegistration({...Object.fromEntries(Object.entries(original.registration).filter(([key])=>key!=='registration_id')),registration_key:'retained-reviewed-card-support-test',reading_revision:preview.revision,preview_id:preview.preview_id,layout_id:preview.layout_id});
  const compiler=require('../lib/server/compiled-registered-reading'),built=await compiler.buildCompiledRegisteredReadingPackage({directory,registration,sourceDirectory,previewDirectory});
  fs.writeFileSync(path.join(directory,'.extract-runs/compiled.json'),built.bytes,{flag:'wx'});
  const cold=compiler.loadCompiledRegisteredReadingResolver({directory,registration,compiled:{path:'.extract-runs/compiled.json',sha256:sha(built.bytes)}}),selection=require('../lib/server/registered-combined-reading-runtime').selectionOf(registration);
  const reopened=(await cold.resolvePreview(selection)).preview;assert.deepEqual(reopened.draft,preview.draft);
  const prepared=require('../lib/server/lawyer-reading-prepared-detail').createBoundSharedEventDetails({preview:reopened,basis:applied.basis}).getEventDetail(event.id),coldDetail=(await cold.resolveEventDetail({...selection,event_id:event.id})).event_detail;
  assert.deepEqual(coldDetail,prepared);
  assert.deepEqual(prepared.evidence_bank,require('../lib/server/combined-event-detail').createCombinedEventDetailPreparation(basis).getEventDetail(event.id).evidence_bank);
  const render=(e,d)=>require('react-dom/server').renderToStaticMarkup(require('react').createElement(require('../components/storylines/LawyerEventDetails').LawyerEventDetails,{event:e,events:preview.draft.events,preparedDetail:d,styles:{},inlineSource:()=>null,onJump(){}}));
  assert.equal(render(reopened.draft.events.find(e=>e.id===event.id),coldDetail),render(event,prepared));assert(!render(event,prepared).includes(oldRow.text));
  const basisPath=path.join(directory,previewDirectory,preview.revision+'.basis.json');fs.writeFileSync(basisPath,JSON.stringify(missing));
  await assert.rejects(compiler.buildCompiledRegisteredReadingPackage({directory,registration,sourceDirectory,previewDirectory}),/REVIEW_REQUIRED|BASIS|CHANGED|INVALID/);
  fs.writeFileSync(basisPath,JSON.stringify(applied.basis));
  const forged=structuredClone(preview);forged.draft.events.find(e=>e.id===event.id).card_support[0].text='Unreviewed replacement support';
  forged.revision=sha(JSON.stringify({draft:forged.draft,source_account_id:forged.source_account_id,fact_account_id:forged.fact_account_id,event_account_id:forged.event_account_id,source_index_id:forged.source_index_id,layout_id:forged.layout_id,...(forged.source_origin_id?{source_origin_id:forged.source_origin_id}:{})}));
  forged.viewSelections.draft_revision=forged.revision;
  delete forged.preview_id;forged.preview_id=contentId('combined-lawyer-reading-preview',forged);
  assert.deepEqual(inspect(forged),[]);
  assert.throws(()=>save({directory,preview:forged,basis:applied.basis,versionDirectory:previewDirectory,basis_serialisation:'COMPACT_JSON'}),/SUPPORT|BASIS|CHANGED|INVALID/);
  fs.writeFileSync(path.join(directory,previewDirectory,forged.revision+'.json'),JSON.stringify(forged),{flag:'wx'});
  fs.writeFileSync(path.join(directory,previewDirectory,forged.revision+'.basis.json'),JSON.stringify(applied.basis),{flag:'wx'});
  const foreignRegistration=require('../lib/server/registered-combined-reading-binding').createRegisteredCombinedReadingRegistration({...Object.fromEntries(Object.entries(registration).filter(([key])=>key!=='registration_id')),reading_revision:forged.revision,preview_id:forged.preview_id});
  await assert.rejects(compiler.buildCompiledRegisteredReadingPackage({directory,registration:foreignRegistration,sourceDirectory,previewDirectory}),/REVISION|BASIS|CHANGED|INVALID/);
  verify();
});
