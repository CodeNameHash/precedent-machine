'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function applyOrder({reading,basis,source_units,canonical_bytes,review}){
  assert(Buffer.isBuffer(canonical_bytes));assert.equal(sha(canonical_bytes),basis.fact_account.source_binding.canonical_sha256);
  assert.equal(review.schema,'same-date-source-order-review/1');assert.equal(review.human_review,'NOT_REVIEWED');assert.equal(review.fact_acceptance,false);
  assert.equal(review.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(review.parent_revision,reading.revision);
  assert.deepEqual(createCombinedLawyerReadingDraft(basis).draft,reading.draft);
  assert(Array.isArray(review.events)&&review.events.length>1);
  const ids=review.events.map(x=>x.event_id);assert.equal(new Set(ids).size,ids.length);
  const selected=reading.draft.events.filter(e=>ids.includes(e.id));assert.equal(selected.length,ids.length);
  const date=selected[0].date;assert.equal(date.precision,'DAY');assert(date.start);
  for(const e of selected)assert.deepEqual(e.date,date,'Only identical explicit dates may be ordered');
  assert.deepEqual(reading.draft.events.filter(e=>e.date.start===date.start).map(e=>e.id).sort(),[...ids].sort(),'Review must cover the entire date');
  let document=null,previous=-1;
  for(const row of review.events){
    const event=basis.event_account.events.find(e=>e.event_id===row.event_id);assert(event);
    assert.deepEqual(event.anchor.record_ref,row.record_ref);assert(event.anchor.evidence_span_ids.includes(row.evidence_span_id));
    const fact=basis.fact_account.records.find(f=>f.record_ref.record_id===row.record_ref.record_id);assert(fact.selected_evidence_span_ids.includes(row.evidence_span_id));
    const span=basis.fact_account.evidence_catalog.find(s=>s.evidence_span_id===row.evidence_span_id),unit=source_units.find(u=>u.source_unit_id===span.source_unit_id);
    assert(unit);assert.equal(unit.index,row.source_index);assert.equal(span.quotation,row.quotation);
    assert(unit.text.includes(row.quotation));assert.equal(canonical_bytes.subarray(span.start_byte,span.end_byte).toString(),row.quotation);
    document??=span.document_id;assert.equal(span.document_id,document);assert(span.start_byte>previous,'Reviewed source positions must strictly increase');previous=span.start_byte;
  }
  const next=structuredClone(basis),rows=new Map(next.layout.events.filter(e=>ids.includes(e.event_id)).map(e=>[e.event_id,e]));
  assert.equal(rows.size,ids.length);let index=0;
  next.layout.events=next.layout.events.map(e=>ids.includes(e.event_id)?rows.get(ids[index++]):e);
  delete next.layout.layout_id;next.layout.layout_id=contentId('combined-lawyer-reading-layout',next.layout);
  const rendered=createCombinedLawyerReadingDraft(next);
  assert.deepEqual(rendered.draft.events.filter(e=>ids.includes(e.id)).map(e=>e.id),ids);
  assert.deepEqual([...rendered.draft.events].sort((a,b)=>a.id.localeCompare(b.id)),[...reading.draft.events].sort((a,b)=>a.id.localeCompare(b.id)),'Source order cannot change any card, date or citation');
  const body={schema:'same-date-source-order-correction/1',parent_revision:reading.revision,revision:rendered.revision,
    review,previous_event_ids:selected.map(e=>e.id),event_ids:ids,changed_facts:0,changed_claims:0,changed_dates:0,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
  const receipt={...body,correction_id:contentId('same-date-source-order-correction',body)};next.source_order_correction=receipt;
  return {basis:next,reading:{...reading,...rendered,layout:next.layout,source_order_correction:receipt},receipt};
}
function apply(config){
  const input=path.resolve(ROOT,config.input_directory),output=path.resolve(ROOT,config.output_directory);
  assert(input.startsWith(path.join(ROOT,'.extract-runs')+path.sep)&&output.startsWith(path.join(ROOT,'.extract-runs')+path.sep)&&!fs.existsSync(output));
  const read=name=>fs.readFileSync(path.join(input,name+'.json'));
  const reading=read('reading'),basis=read('basis'),units=read('source-units');
  const review=JSON.parse(fs.readFileSync(path.resolve(ROOT,config.review_file)));
  for(const [key,bytes]of Object.entries({reading,basis,source_units:units}))assert.equal(review[key+'_sha256'],sha(bytes));
  const source=path.resolve(ROOT,config.source_directory);assert(source.startsWith(path.join(ROOT,'.extract-runs')+path.sep));
  const canonical_bytes=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:source}).readCanonicalBytes();
  const result=applyOrder({reading:JSON.parse(reading),basis:JSON.parse(basis),source_units:JSON.parse(units),canonical_bytes,review});
  fs.mkdirSync(output,{mode:0o700});for(const [name,value]of Object.entries({...result,'source-units':JSON.parse(units)}))saveExclusive(path.join(output,name+'.json'),value);
  return {output_directory:config.output_directory,revision:result.reading.revision,correction_id:result.receipt.correction_id};
}
module.exports={applyOrder,apply};
if(require.main===module)console.log(JSON.stringify(apply(JSON.parse(fs.readFileSync(process.argv[2])))));
