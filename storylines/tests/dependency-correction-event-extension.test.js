'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {planDependencyEventAdditions:plan,extendDependencyCorrectionEvents:extend}=require('../lib/server/dependency-correction-event-extension');
const {contentId}=require('../lib/storylines/phase0-analysis'),{createHash}=require('node:crypto');
const sha=x=>createHash('sha256').update(x).digest('hex');
function contactPair(){
 const text='On October 7, 2020, Tamer contacted Murphy and stated that Inphi required a higher price if Marvell wished to proceed.',canonical_bytes=Buffer.from(text);
 const proof={evidence_span_id:'proof',document_id:'doc',source_unit_id:'unit',start_byte:0,end_byte:canonical_bytes.length,quotation:text};
 const source_units=[{source_unit_id:'unit',document_id:'doc',start_byte:0,end_byte:canonical_bytes.length,text}];
 const reference={kind:'CANDIDATE',candidate_id:'bid',concept_id:'bid.proposal',evidence_span_id:'bid-proof'},checks={structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}};
 const records=[{record_ref:{record_id:'contact',concept_id:'contact.event'},record:{value:{contact_date:'October 7, 2020',actors:['Tamer','Murphy'],related_event_references:[reference]}},selected_evidence_span_ids:['proof'],checks},
 {record_ref:{record_id:'position',concept_id:'negotiation.event'},record:{value:{negotiation_date:'2020-10-07',actors:['Tamer','Murphy'],related_event_references:[structuredClone(reference)]}},selected_evidence_span_ids:['proof'],checks:structuredClone(checks)}];
 const body={source_binding:{document_id:'doc',canonical_sha256:sha(canonical_bytes),background_range:{start_byte:0,end_byte:canonical_bytes.length,text_sha256:sha(canonical_bytes),source_unit_ids:['unit']}},records,evidence_catalog:[proof]};
 const fact_account={...body,account_id:contentId('combined-fact-account',body)};
 const value={schema:'reviewed-dependency-contact-pairing/1',fact_account_id:fact_account.account_id,entries:[{contact_record_id:'contact',negotiation_record_id:'position',contact_sha256:sha(JSON.stringify(records[0])),negotiation_sha256:sha(JSON.stringify(records[1])),evidence_span_id:'proof',source_unit_id:'unit',quotation:text,rationale:'Exact source sentence reports this contact and the conditional position, not a separate offer.'}],reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
 const review={...value,review_id:contentId('reviewed-dependency-contact-pairing',value)};
 return {review,expected_review_id:review.review_id,source_units,canonical_bytes,fact_account,records,primary_evidence:new Map(records.map(r=>[r.record_ref.record_id,proof])),resolve:()=>({state:'RESOLVED',record_ref:{record_id:'bid',concept_id:'bid.proposal'}})};
}
test('reviewed contact pairing requires one exact source sentence and checked equal date actors and bid reference',()=>{
 const check=require('../lib/server/dependency-correction-event-extension').reviewDependencyContactOwnership,x=contactPair();
 assert.equal(check(x).get('position'),'contact');
});
test('contact pairing refuses changed source, foreign primary proof, ambiguous contact and altered values',()=>{
 const check=require('../lib/server/dependency-correction-event-extension').reviewDependencyContactOwnership;
 for(const change of [x=>x.canonical_bytes[0]=88,x=>x.primary_evidence.set('position',{...x.primary_evidence.get('position'),quotation:'Other sentence.'}),x=>x.records[1].record.value.actors=['Tamer'],x=>x.records[1].record.value.negotiation_date='October 2020',x=>x.resolve=()=>({state:'UNRESOLVED'}),x=>x.fact_account.records.push({...structuredClone(x.records[0]),record_ref:{record_id:'duplicate',concept_id:'contact.event'}})]){const x=contactPair();change(x);assert.throws(()=>check(x));}
});
test('contact pairing refuses resealed changed dates actors references and competing owner',()=>{
 const check=require('../lib/server/dependency-correction-event-extension').reviewDependencyContactOwnership;
 for(const change of [x=>x.records[1].record.value.actors=['Tamer'],x=>x.records[1].record.value.negotiation_date='October 2020',x=>x.records[1].record.value.negotiation_date='October 8, 2020',x=>x.records[1].record.value.related_event_references[0].candidate_id='foreign',x=>x.records[1].checks.model.state='UNRESOLVED',x=>x.fact_account.records.push({...structuredClone(x.records[0]),record_ref:{record_id:'duplicate',concept_id:'contact.event'}})]){
  const x=contactPair();change(x);const {account_id,...body}=x.fact_account;x.fact_account.account_id=contentId('combined-fact-account',body);x.review.fact_account_id=x.fact_account.account_id;
  x.review.entries[0].contact_sha256=sha(JSON.stringify(x.records[0]));x.review.entries[0].negotiation_sha256=sha(JSON.stringify(x.records[1]));const {review_id,...review}=x.review;x.review.review_id=contentId('reviewed-dependency-contact-pairing',review);x.expected_review_id=x.review.review_id;
  assert.throws(()=>check(x));
 }
});
test('contact pairing refuses malformed or duplicated reviewed entries even after resealing',()=>{
 const check=require('../lib/server/dependency-correction-event-extension').reviewDependencyContactOwnership;
 for(const change of [x=>x.review.entries[0].trusted_owner=true,x=>delete x.review.entries[0].quotation,x=>x.review.entries.push(structuredClone(x.review.entries[0])),x=>x.review.entries[0].rationale='']){
  const x=contactPair();change(x);const {review_id,...body}=x.review;x.review.review_id=contentId('reviewed-dependency-contact-pairing',body);x.expected_review_id=x.review.review_id;assert.throws(()=>check(x));
 }
});
function fixture(){
 const anchor={record_ref:{record_id:'bid',concept_id:'bid.proposal',occurrence_id:'offer'},evidence_span_ids:['bid-proof']};
 const event_account={events:[{event_id:'offer',anchor,members:[anchor],context:[],claims:[{text:'Existing complete offer.',references:[anchor]}]}]};
 const records=[{record_ref:{record_id:'contact',concept_id:'contact.event',occurrence_id:'contact-occurrence'},selected_evidence_span_ids:['contact-proof'],record:{value:{contact_date:'May 14, 2021'}}},
 {record_ref:{record_id:'change',concept_id:'bid.change',occurrence_id:'change-occurrence'},selected_evidence_span_ids:['change-proof'],record:{value:{revised_bid_reference:{kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',evidence_span_id:'bid-proof'}}}}];
 return {event_account,records,resolve:()=>({state:'RESOLVED',record_ref:anchor.record_ref})};
}
test('dependency event plan creates one contact and attaches change to exact existing offer without duplicate proposal',()=>{
 const x=fixture(),before=structuredClone({event_account:x.event_account,records:x.records}),out=plan(x);
 assert.equal(out.events.length,2);assert.equal(out.events.filter(e=>e.anchor.record_ref.concept_id==='bid.proposal').length,1);assert.deepEqual(out.changed_event_ids,['offer']);assert.deepEqual(out.new_event_ids,['contact-occurrence']);assert.deepEqual(out.events[0].claims,before.event_account.events[0].claims);assert.deepEqual(x.event_account,before.event_account);assert.deepEqual(x.records,before.records);
});
test('dependency event plan refuses missing or ambiguous bid owner, wrong evidence, undated contact and repeated placement',()=>{
 for(const change of [x=>x.resolve=()=>({state:'UNRESOLVED'}),x=>x.event_account.events.push(structuredClone(x.event_account.events[0])),x=>x.records[1].record.value.revised_bid_reference.evidence_span_id='foreign',x=>x.records[0].record.value.contact_date=null,x=>x.records.push(structuredClone(x.records[1])),x=>x.records[1].record_ref.concept_id='process.material_event']){const x=fixture();change(x);assert.throws(()=>plan(x));}
});
test('independent contact requires a valid complete calendar day, not relative or month-only text',()=>{
 for(const date of ['Thereafter','May 2021','2021-02-29','February 30, 2021','May 14']){const x=fixture();x.records[0].record.value.contact_date=date;assert.throws(()=>plan(x),/DEPENDENCY_CONTACT_EXACT_DATE_REQUIRED/);}
 for(const date of ['May 14, 2021','2021-05-14','February 29, 2020']){const x=fixture();x.records[0].record.value.contact_date=date;assert.equal(plan(x).new_event_ids.length,1);}
});
const root=path.resolve(__dirname,'..'),dir=path.join(root,'.extract-runs/qts-may14-event-extension-20261019');
test('actual Inphi Oct7 pair preserves 99 prior events and exactly two unchanged corrected values',{skip:!fs.existsSync(path.join(root,'.extract-runs/inphi-oct7-event-extension-20261019/extension.json'))},()=>{
 const read=p=>JSON.parse(fs.readFileSync(path.join(root,'.extract-runs',p))),old=read('inphi-oct23-reports-preview-20261019/basis.json'),next=read('inphi-oct7-event-extension-20261019/basis.json'),extension=read('inphi-oct7-event-extension-20261019/extension.json');
 assert.equal(old.event_account.events.length,99);assert.equal(next.event_account.events.length,100);assert.deepEqual(extension.changed_event_ids,[]);assert.equal(extension.new_event_ids.length,1);
 for(const event of old.event_account.events){const actual=next.event_account.events.find(e=>e.event_id===event.event_id);for(const key of ['anchor','members','context','membership_checks'])assert.deepEqual(actual[key],event[key]);assert.deepEqual(actual.claims.map(c=>({text:c.text,references:c.references,checks:c.checks})),event.claims.map(c=>({text:c.text,references:c.references,checks:c.checks})));}
 const added=next.event_account.events.find(e=>e.event_id===extension.new_event_ids[0]);assert.deepEqual(added.members.map(r=>r.record_ref.concept_id),['contact.event','negotiation.event']);assert.equal(added.membership_links.length,1);assert.equal(added.membership_links[0].checks.model.assessment_id,extension.contact_pairing_review.review_id);
 for(const member of added.members){const row=next.fact_account.records.find(r=>r.record_ref.record_id===member.record_ref.record_id),original=old.fact_account.records.find(r=>r.record_ref.record_id===row.draft_correction_lineage.original_record_ref.record_id);assert.deepEqual(row.record.value,original.record.value);assert.equal(original.checks.model.state,'UNRESOLVED');assert.equal(row.checks.human.state,'NOT_REVIEWED');}
});
test('actual Inphi Oct7 reading preserves 99 complete cards and only removes the false reference warning',{skip:!fs.existsSync(path.join(root,'.extract-runs/inphi-oct7-reviewed-reading-20261019/reading.json'))},()=>{
 const read=p=>JSON.parse(fs.readFileSync(path.join(root,'.extract-runs',p))),old=read('inphi-oct23-reports-preview-20261019/reading.json'),next=read('inphi-oct7-reviewed-reading-20261019/reading.json'),extension=read('inphi-oct7-event-extension-20261019/extension.json'),mapping=new Map(extension.claim_mapping.map(([a,b])=>[b,a]));
 const restore=v=>typeof v==='string'?(mapping.get(v)||v):Array.isArray(v)?v.map(restore):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,restore(x)])):v;
 assert.equal(next.draft.events.length,100);for(const e of old.draft.events)assert.deepEqual(restore(next.draft.events.find(n=>n.id===e.id)),e);
 const raw=read('inphi-oct7-reading-execution-20261019/batch-00/generation.result.json'),review=read('inphi-oct7-reviewed-reading-20261019/review.json');assert.equal(raw.output.proposed_claims[0].limitations.length,2);assert.deepEqual(review.items[0].replacement,[raw.output.proposed_claims[0].limitations[1]]);assert.equal(review.human_review,'NOT_REVIEWED');
});
test('registered Inphi Oct7 reader keeps old reader and exact source search',{skip:!fs.existsSync(path.join(root,'.extract-runs/inphi-oct7-response-compiled-20261019/compiled.json'))},async()=>{
 const {registration}=require('../lib/server/registered-inphi-oct7-reading'),old=require('../lib/server/registered-inphi-oct23-reading'),rt=require('../lib/server/registered-combined-reading-runtime');assert.deepEqual(rt.registeredReadingForRevision(old.registration.reading_revision),old.registration);assert.deepEqual(rt.registeredReadingForRevision(registration.reading_revision),registration);
 const selection=rt.selectionOf(registration),page=await rt.registeredCombinedReadingRuntime().readPage(selection);assert.equal(page.preview.draft.events.length,100);
 const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(),metadata=await search.metadata(selection);assert.equal(metadata.passageCount,76);
 const result=await search.search(selection,{mode:'search',index:metadata.indexId,q:'significantly higher',from:'2020-10-07',to:'2020-10-07'});assert(JSON.stringify(result).includes('3735fbb08d1195ce344b2d0c8f5bec582ea51d7871b317a11009b689e356b42e'));
});
test('earlier Inphi Oct7 Qatalyst contact preserves 100 readings, later response order and prior warning review',{skip:!fs.existsSync(path.join(root,'.extract-runs/inphi-oct7-qatalyst-reading-20261019/reading.json'))},()=>{
 const read=p=>JSON.parse(fs.readFileSync(path.join(root,'.extract-runs',p))),old=read('inphi-oct7-response-preview-20261019/reading.json'),next=read('inphi-oct7-qatalyst-reading-20261019/reading.json'),extension=read('inphi-oct7-qatalyst-extension-20261019/extension.json'),mapping=new Map(extension.claim_mapping.map(([a,b])=>[b,a]));
 const restore=v=>typeof v==='string'?(mapping.get(v)||v):Array.isArray(v)?v.map(restore):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,restore(x)])):v;
 assert.equal(next.draft.events.length,101);for(const e of old.draft.events)assert.deepEqual(restore(next.draft.events.find(n=>n.id===e.id)),e);
 const id=extension.new_event_ids[0];assert(next.draft.events.findIndex(e=>e.id===id)<next.draft.events.findIndex(e=>e.id==='occurrence:3735fbb08d1195ce344b2d0c8f5bec582ea51d7871b317a11009b689e356b42e'));
 const rebindings=read('inphi-oct7-qatalyst-reading-20261019/limitation-review-rebindings.json');assert.equal(rebindings.length,1);assert.deepEqual(rebindings[0].successor.items.map(i=>i.replacement),rebindings[0].original.items.map(i=>i.replacement));
 assert.equal(read('inphi-oct7-qatalyst-selected-20261019/source/receipt.json').retained_negative_hold_count,19);
});
test('actual checked QTS extension retains every prior value, source, claim and offer term',{skip:!fs.existsSync(path.join(dir,'extension.json'))},async()=>{
 const load=require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext;
 const old=await load(require('../.extract-runs/qts-may12-regrouped-preview-20261019-v2/basis.json'));
 const application=require('../.extract-runs/qts-may14-dependency-selected-20261019/application.json'),current=await load({source_account:application.source_account,fact_account:application.fact_account,correction_selection_directory:path.join(root,'.extract-runs/qts-may14-dependency-selected-20261019')});
 const input={basis:old.basis,fact_account:application.fact_account,draft_correction_input:current.basis.draft_correction_input},result=extend(input),saved=JSON.parse(fs.readFileSync(path.join(dir,'extension.json')));assert.deepEqual(result,saved);
 assert.equal(result.event_account.events.length,old.basis.event_account.events.length+1);assert.equal(result.changed_event_ids.length,1);assert.equal(result.new_event_ids.length,1);
 for(const before of old.basis.event_account.events){const after=result.event_account.events.find(e=>e.event_id===before.event_id);assert.deepEqual(after.claims.map(c=>({text:c.text,references:c.references,checks:c.checks})),before.claims.map(c=>({text:c.text,references:c.references,checks:c.checks})));}
 const changed=structuredClone(application.fact_account);changed.records[0].record.value={invented:true};assert.throws(()=>extend({...input,fact_account:changed}));old.verify();current.verify();
});
