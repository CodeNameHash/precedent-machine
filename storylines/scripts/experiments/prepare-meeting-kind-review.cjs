'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {prepareMeetingKindReview}=require('../../lib/server/combined-meeting-kind-review');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
function prepare(config){
  const read=file=>JSON.parse(fs.readFileSync(file));
  const basis=read(config.basis_file),prior=read(config.preparation_file);
  const classifications=config.classifications.map(row=>{
    const event=prior.event_account.events.find(e=>e.event_id===row.event_id);assert(event);
    return {...row,record_ref:event.anchor.record_ref,evidence:event.anchor.evidence_span_ids.map(id=>{
      const span=basis.fact_account.evidence_catalog.find(e=>e.evidence_span_id===id);assert(span);
      return {evidence_span_id:id,source_unit_id:span.source_unit_id,quotation:span.quotation};
    })};
  });
  return prepareMeetingKindReview({fact_account:basis.fact_account,event_account:prior.event_account,
    source_units:basis.snapshot.source_units,canonical_bytes:loadLocalSourceBundle({directory:path.resolve(config.product_directory)}).readCanonicalBytes(),
    classifications,semantic_review:prior.semantic_review||null});
}
module.exports={prepare};
if(require.main===module){
  const config=JSON.parse(fs.readFileSync(process.argv[2]));const review=prepare(config);
  saveExclusive(config.output_file,review);console.log({review_id:review.review_id,events:review.classifications.length,provider_calls:0});
}
