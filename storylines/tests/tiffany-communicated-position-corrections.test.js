'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.join(__dirname,'..','.extract-runs'),at=p=>path.join(root,p),read=p=>JSON.parse(fs.readFileSync(at(p)));
const available=fs.existsSync(at('tiffany-communicated-position-selected-20261019/application.json'));
test('actual Tiffany communicated positions retain conditional values and preserve all other facts',{skip:!available},()=>{
 const packet=read('tiffany-nov7-nov16-source-review-packet-20261019.json'),receipt=read('tiffany-communicated-position-selections-20261019/receipt.json'),basis=read('tiffany-activity-periods-preview-20261019/basis.json');
 for(const[file,hash]of Object.entries(packet.input_hashes))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.resolve(__dirname,'..',file))).digest('hex'),hash);
 const canonical=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:at('tiffany-selected-audit-source-package-20261019')}).readCanonicalBytes();
 assert.equal(crypto.createHash('sha256').update(canonical).digest('hex'),packet.canonical_sha256);
 for(const c of packet.cases)for(const u of c.scope)assert.equal(canonical.subarray(u.start_byte,u.end_byte).toString(),u.text);
 const api=require('../lib/server/draft-correction-selection'),selections=receipt.names.map(name=>read('tiffany-communicated-position-selections-20261019/'+name+'-selection.json'));
 assert.equal(selections.length,5);for(const selection of selections)assert.deepEqual(api.verifyDraftCorrectionSelection({snapshot:basis.source_origin_snapshot,selection,expected_review_id:selection.source_review_id}),selection);
 const parent=selections[0].correction;assert.equal(parent.source_review.operation,'RECLASSIFY_CONDITIONAL_INQUIRY');assert.deepEqual(parent.proposed_value,packet.cases[1].proposed_parent_negotiation_value);
 assert.equal(parent.original_value.bidder,'Parent');assert.equal(parent.new_proposal_price_point,false);assert.equal(parent.reference_treatment,'NO_CROSS_CONCEPT_ALIAS');
 for(const s of selections.slice(1)){
  const {related_event_references:oldRefs,...old}=s.correction.original_value,{related_event_references:refs,...next}=s.correction.proposed_value;
  assert.deepEqual(next,old);assert.equal(oldRefs.length,1);assert.equal(oldRefs[0].concept_id,'bid.proposal');assert.equal(refs.length,1);assert.equal(refs[0].concept_id,'negotiation.event');
  assert.equal(s.correction.new_proposal_price_point,false);assert.equal(s.correction.reference_treatment,'NO_CROSS_CONCEPT_ALIAS');
 }
 const before=read('tiffany-negotiation-activity-selected-20261019/application.json'),after=read('tiffany-communicated-position-selected-20261019/application.json'),changed=new Set(selections.map(s=>s.correction.candidate_id));
 assert.equal(after.fact_account.records.length,409);let count=0;
 for(const row of before.fact_account.records){if(changed.has(row.record_ref.record_id))continue;const expected=structuredClone(row);if(expected.history_reference)expected.history_reference.source_account_id=after.fact_account.source_account_id;assert.deepEqual(after.fact_account.records.find(r=>r.record_ref.record_id===row.record_ref.record_id),expected);count++;}
 assert.equal(count,404);assert.equal(after.fact_account.records.filter(r=>['UNRESOLVED','CONFLICTING'].includes(r.checks.model.state)).length,45);
 for(const s of selections){const row=after.fact_account.records.find(r=>r.draft_correction_lineage?.selection_id===s.selection_id);assert(row);assert.deepEqual(row.draft_correction_lineage.original_value,s.correction.original_value);assert.deepEqual(row.record.value,s.correction.proposed_value);}
 assert.deepEqual(after.fact_account.held_records,before.fact_account.held_records);
});
test('actual Tiffany additive reading preserves old cards, source qualifiers and unresolved original link',{skip:!fs.existsSync(at('tiffany-communicated-position-reading-20261019/reading.json'))},()=>{
 const previous=read('tiffany-activity-periods-preview-20261019/reading.json'),current=read('tiffany-communicated-position-reading-20261019/reading.json'),receipt=read('tiffany-communicated-position-reading-20261019/receipt.json'),grouping=read('tiffany-communicated-position-grouping-20261019/receipt.json');
 const normalise=v=>typeof v==='string'&&v.startsWith('combined-event-claim:')?'BOUND_CLAIM_ID':Array.isArray(v)?v.map(normalise):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,normalise(x)])):v;
 const [nov6,nov7]=grouping.changed_event_ids;assert.equal(current.draft.events.length,194);assert.equal(receipt.provider_calls,0);assert.equal(receipt.model_generated_text,false);
 let cards=0,readings=0;for(const old of previous.draft.events){const next=current.draft.events.find(e=>e.id===old.id);assert(next);if(old.id!==nov7){assert.deepEqual(normalise(next.card),normalise(old.card));cards++;}if(![nov6,nov7].includes(old.id)){assert.deepEqual(normalise(next),normalise(old));readings++;}}
 assert.equal(cards,191);assert.equal(readings,190);assert.equal(current.draft.events.reduce((n,e)=>n+require('../lib/storylines/lawyer-reading-draft').cardWords(e.card),0),2398);
 assert.notEqual(receipt.nov6_original_reference_resolution.state,'RESOLVED');assert.equal(receipt.nov6_original_reference.concept_id,'bid.proposal');assert.equal(receipt.nov6_original_reference.kind,'SOURCE_ANCHOR');
 assert(current.draft.events.find(e=>e.id===nov6).reading_limitations.includes('The linked source describes a conditional inquiry, not a confirmed offer.'));
 const nov16=current.draft.events.find(e=>e.id===grouping.new_event_ids[1]);assert(nov16.card.points.some(p=>p.text.includes('willing')&&p.text.includes('exclusivity or sale')&&p.text.includes('Farah believed')));
 const packet=read('tiffany-nov7-nov16-source-review-packet-20261019.json');assert(nov16.detail.discussion.some(r=>r.text===packet.cases[0].scope.find(u=>u.index===51).text));
 const basis=read('tiffany-communicated-position-reading-20261019/basis.json');assert(basis.correction_selection_storage_sha256);assert(basis.correction_selection_directory.endsWith('tiffany-communicated-position-private-store-20261019'));
});
test('Tiffany revised presentation satisfies both original-card and grouped-timeline limits',{skip:!fs.existsSync(at('tiffany-communicated-position-reading-20261019-v2/reading.json'))},()=>{
 const previous=read('tiffany-activity-periods-preview-20261019/reading.json'),r=read('tiffany-communicated-position-reading-20261019-v2/reading.json'),receipt=read('tiffany-communicated-position-reading-20261019-v2/receipt.json'),units=read('tiffany-communicated-position-reading-20261019-v2/source-units.json'),grouping=read('tiffany-communicated-position-grouping-20261019/receipt.json'),{contentId}=require('../lib/storylines/phase0-analysis');
 const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id'].map(k=>[k,r[k]])),revision:r.revision,draft:r.draft,...(r.source_origin_id?{source_origin_id:r.source_origin_id}:{}),viewSelections:r.viewSelections,sourceUnits:units.map(({index,text})=>({index,text}))};
 assert.deepEqual(require('../lib/server/lawyer-reading-preview').inspectSharedPreview({...body,preview_id:contentId('combined-lawyer-reading-preview',body)}),[]);
 assert.equal(receipt.rendered_card_words,2391);assert.equal(receipt.grouped_timeline_words,2400);assert.equal(receipt.unchanged_old_cards,191);assert.equal(receipt.unchanged_old_full_readings,190);
 const normalise=v=>typeof v==='string'&&v.startsWith('combined-event-claim:')?'BOUND_CLAIM_ID':Array.isArray(v)?v.map(normalise):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,normalise(x)])):v;
 for(const old of previous.draft.events){const next=r.draft.events.find(e=>e.id===old.id);assert(next);if(old.id!==grouping.changed_event_ids[1])assert.deepEqual(normalise(next.card),normalise(old.card));if(!grouping.changed_event_ids.includes(old.id))assert.deepEqual(normalise(next),normalise(old));}
 assert.notEqual(receipt.nov6_original_reference_resolution.state,'RESOLVED');assert.equal(receipt.nov6_original_reference.concept_id,'bid.proposal');
 const nov16=r.draft.events.find(e=>e.id===grouping.new_event_ids[1]);assert(nov16.card.points[0].text.includes('willing'));assert(nov16.card.points[0].text.includes('exclusivity or sale'));assert(nov16.card.points[0].text.includes('Farah believed'));
});
