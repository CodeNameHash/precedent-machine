'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {negotiationContextTarget:checked}=require('../lib/server/reviewed-negotiation-context-extension');
const fs=require('node:fs'),path=require('node:path');
function fixture(){
 const ref=(id,concept)=>({record_id:id,concept_id:concept,selected_revision_id:'revision:'+id});
 const anchor={record_ref:ref('meeting','meeting.occurrence'),evidence_span_ids:['opening']},member={record_ref:ref('decision','governance.decision'),evidence_span_ids:['decision','position']},record={record_ref:ref('position','negotiation.event'),evidence_span_ids:['position']};
 const checks={structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}};
 const fact_account={account_id:'facts',records:[{record_ref:member.record_ref,selected_evidence_span_ids:member.evidence_span_ids,checks:structuredClone(checks),record:{value:{related_event_references:[{concept_id:'negotiation.event',evidence_span_id:'position'}]}}},{record_ref:record.record_ref,selected_evidence_span_ids:record.evidence_span_ids,checks:structuredClone(checks),record:{value:{related_event_references:[]}},draft_correction_lineage:{selection_id:'checked'}}]};
 const event_account={event_account_id:'events',events:[{event_id:'event',anchor,members:[member],context:[]}]};
 const body={schema:'reviewed-negotiation-context/1',fact_account_id:'facts',event_account_id:'events',event_id:'event',anchor,member,record,rationale:'The Board instruction expressly refers to this exact prior negotiating position, including its dividend pairing.',reviewer_kind:'AGENT_SOURCE_REVIEW',human_acceptance:false};
 const review_id=contentId('reviewed-negotiation-context',body);
 return {review:{review_id,...body},expected_review_id:review_id,fact_account,event_account,resolve:()=>({state:'RESOLVED',record_ref:record.record_ref})};
}
function reseal(x){delete x.review.review_id;x.review.review_id=contentId('reviewed-negotiation-context',x.review);x.expected_review_id=x.review.review_id;}
test('negotiating position stays exact context of its checked Board instruction, not an offer or new event',()=>{const x=fixture(),before=structuredClone(x.fact_account);assert.equal(checked(x).record.record_ref.record_id,'position');assert.deepEqual(x.fact_account,before);});
test('foreign, stale, held, duplicate, unreferenced and circular context refuses',()=>{
 for(const mutate of [x=>x.review.event_account_id='old',x=>x.review.anchor.record_ref.concept_id='bid.proposal',x=>x.fact_account.records[1].checks.model.state='UNRESOLVED',x=>x.fact_account.records[0].record.value.related_event_references=[],x=>x.fact_account.records[1].record.value.related_event_references=[{candidate_id:'decision'}],x=>x.event_account.events[0].context.push(x.review.record),x=>x.fact_account.records[0].selected_evidence_span_ids=['decision'],x=>x.resolve=()=>({state:'RESOLVED',record_ref:{record_id:'foreign'}})]){const x=fixture();mutate(x);reseal(x);assert.throws(()=>checked(x));}
 const x=fixture();x.expected_review_id='stale';assert.throws(()=>checked(x));
});
const saved=path.resolve(__dirname,'../.extract-runs/tiffany-negotiation-context-extension-20261019');
test('actual Tiffany attaches two decisions and retains the paired dividend position as context only',{skip:!fs.existsSync(path.join(saved,'extension.json'))},()=>{
 const read=f=>JSON.parse(fs.readFileSync(f)),next=read(path.join(saved,'extension.json')),basis=read(path.join(saved,'basis.json'));
 const prior=read(path.resolve(saved,'../tiffany-reference-only-member-rebind-20261019/extension.json'));
 assert.equal(next.event_account.events.length,192);assert.deepEqual(next.new_event_ids,[]);assert.deepEqual(next.deferred_record_ids,[]);
 const altered=new Set(next.changed_event_ids);assert.equal(altered.size,2);
 const normalise=value=>Array.isArray(value)?value.map(normalise):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).filter(([key])=>!['membership_id','link_id','fact_account_id'].includes(key)).map(([key,v])=>[key,normalise(v)])):value;
 for(const old of prior.event_account.events)if(!altered.has(old.event_id))assert.deepEqual(normalise(next.event_account.events.find(e=>e.event_id===old.event_id)),normalise(old));
 const event=next.event_account.events.find(e=>e.event_id==='occurrence:867e034a219da3c79cd3f2c44323bf17decb9b199a247c38fb6d9f501c46124e');
 const context=event.context.find(c=>c.record_ref.concept_id==='negotiation.event');assert(context);
 const record=basis.fact_account.records.find(r=>r.record_ref.record_id===context.record_ref.record_id);
 assert(record.record.value.disclosed_position.includes('paired with an agreement'));assert(record.record.value.disclosed_position.includes('fourth-quarter dividend'));assert.equal(record.record.value.position_owner,null);
 assert(!next.event_account.events.some(e=>e.anchor.record_ref.record_id===record.record_ref.record_id||e.members.some(m=>m.record_ref.record_id===record.record_ref.record_id)));
 const decision=event.members.map(m=>basis.fact_account.records.find(r=>r.record_ref.record_id===m.record_ref.record_id)).find(r=>r?.draft_correction_lineage?.original_record_ref.record_id==='candidate:b79fcecee26117463f3c1a0492e6b05f66bcbb867394fe3b2e958ead21e789d8');
 assert(decision.record.value.decision_action.includes('while continuing to pursue the litigation'));assert.deepEqual(decision.record.value.conditions,['while continuing to pursue the litigation']);
});
