'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const packet=require('../lib/server/combined-event-grouping-packet');
const {buildCombinedReadingGenerationRequest}=require('../lib/server/combined-reading-generation');
const {createCombinedGeneratedReading}=require('../lib/server/combined-generated-reading-adapter');
const {deriveCombinedReadingViews}=require('../lib/server/combined-reading-views');
const id=(kind,n)=>kind+':'+String(n).padStart(64,'0');
const sha=x=>createHash('sha256').update(x).digest('hex');
const seal=(body,key,kind)=>({...body,[key]:contentId(kind,body)});

function fixture(mode='split'){
 const texts=['The Board met on October 28, 2020 in the afternoon.',
  mode==='split'?'At that meeting Adviser A delivered an oral opinion, subsequently confirmed in writing, that the consideration was fair, subject to the stated assumptions,':
   'At that meeting Adviser A delivered an oral opinion, subsequently confirmed in writing, that the consideration was fair from a financial point of view to holders other than the buyer, subject to stated assumptions, qualifications and limitations.',
  mode==='split'?'qualifications and limitations, from a financial point of view to holders other than the buyer.':
   `At the same meeting ${mode==='other-adviser'?'Adviser B':'Adviser A separately'} delivered a second oral opinion concerning the preferred shares, subsequently confirmed in writing.`];
 let offset=0;const units=texts.map((text,index)=>{const start_byte=offset;offset+=Buffer.byteLength(text)+1;
  return {index,source_unit_id:id('source-unit',index+1),document_id:'a'.repeat(64),start_byte,end_byte:offset-1,text,text_sha256:sha(text)};});
 const canonical_bytes=Buffer.from(texts.join('\n')+'\n');
 const value={opinion_date:'October 28, 2020',relative_time:'At the meeting',adviser:'Adviser A',recipient:'Board',
  subject:'Consideration',disclosed_conclusion:'Fair from a financial point of view to holders other than the buyer, subject to stated assumptions, qualifications and limitations.',
  opinion_form:'ORAL_CONFIRMED_IN_WRITING',written_opinion_date:null,delivery_state:'EXPRESSLY_DELIVERED',
  qualifications:['Subject to stated assumptions, qualifications and limitations.','Excludes the buyer.'],advice_reference:null};
 const values=[{meeting_date:'October 28, 2020',meeting_label:'Board meeting'},value,
  mode==='split'?structuredClone(value):{...value,adviser:mode==='other-adviser'?'Adviser B':'Adviser A',subject:'Preferred shares',
   disclosed_conclusion:'A separate opinion concerning preferred shares.',qualifications:[]}];
 const records=values.map((value,index)=>{const n=index+1,record_ref={record_id:id('candidate',n),concept_id:index?'adviser.opinion':'meeting.occurrence',
  occurrence_id:id('occurrence',n),record_kind:'DRAFT_PROPOSAL',selected_revision_id:id('revision',n)};
  const selected_evidence_span_ids=index&&mode==='split'?[id('evidence-span',2),id('evidence-span',3)]:[id('evidence-span',n)];
  return {record_ref,record:{...record_ref,value,evidence_span_ids:selected_evidence_span_ids},selected_evidence_span_ids,
   checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};});
 const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',
  read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),record_count:3,occurrence_count:3,
  dated_occurrences:records.map(row=>({occurrence_id:row.record_ref.occurrence_id,date:'2020-10-28',
   timing:{state:'EXACT_DATE',label:'October 28, 2020',sort_key:'2020-10-28'},records:[structuredClone(row.record)]})),uncertain_occurrences:[]};
 const fact_account=seal({schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),
  source_binding:{document_id:'a'.repeat(64),analysis_snapshot_id:source_account.analysis_snapshot_id,read_scope:source_account.read_scope,
   canonical_sha256:sha(canonical_bytes),background_range:{start_byte:0,end_byte:canonical_bytes.length,text_sha256:sha(canonical_bytes),source_unit_ids:units.map(u=>u.source_unit_id)}},
  records,held_records:[],coverage:{source_examination:'NOT_ESTABLISHED'},evidence_catalog:units.map((u,i)=>({evidence_span_id:id('evidence-span',i+1),
   document_id:u.document_id,source_unit_id:u.source_unit_id,start_byte:u.start_byte,end_byte:u.end_byte,quotation:u.text}))},'account_id','combined-fact-account');
 const limitations={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,source_binding:fact_account.source_binding,items:[],unbound_items:[]};
 const input={fact_account,source_account,source_units:units.map(({index,source_unit_id,text})=>({index,source_unit_id,text})),
  cases:[{case_id:'opinion-continuation',record_ids:records.map(r=>r.record_ref.record_id),source_indices:[0,1,2]}],
  meeting_reference_policy:'VERIFIED_SELECTED_MEETING_OWNER_V2',
  reference_limitations:seal(limitations,'reference_limitations_id','combined-reference-limitations')};
 const request=packet.buildCombinedGroupingPacketRequest(input);
 const quotes=n=>records[n-1].selected_evidence_span_ids.map(eid=>{const e=fact_account.evidence_catalog.find(e=>e.evidence_span_id===eid);
  return {record_id:id('candidate',n),evidence_span_id:eid,source_unit_id:e.source_unit_id,quotation:e.quotation};});
 const output={schema:'combined-event-grouping-output/3',request_id:request.request_id,
  decisions:records.map((row,i)=>({record_id:row.record_ref.record_id,disposition:i?'OWNED':'SEPARATE',owner_record_id:i?id('candidate',1):null,
   evidence:i?[...quotes(i+1),...quotes(1)]:quotes(1),rationale:i?'The source expressly places this oral delivery at that meeting; written confirmation remains subsequent.':'The source expressly opens this Board meeting.',uncertainty:[]})),
  context_edges:[],reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
 const validation=packet.validateCombinedGroupingPacket(output,request);
 const review=seal({schema:'combined-event-grouping-packet-source-review/3',validation_id:validation.validation_id,request_id:request.request_id,
  reviewer_kind:'AGENT_SOURCE_REVIEW',provider_run_id:null,decisions:validation.decision_bindings.map(b=>({decision_id:b.decision_id,state:'SUPPORTED',
   rationale:mode==='split'?'The adjacent clauses complete one opinion delivered at this meeting, not two opinions.':'The source expressly reports two distinct opinions at this meeting.',
   evidence:output.decisions.find(d=>d.record_id===b.record_id).evidence})),context_edges:[],human_review:'NOT_REVIEWED',fact_acceptance:false},'review_id','combined-event-grouping-packet-source-review');
 const prepared=packet.assembleReviewedCombinedGroupingPacket({packet_input:input,request,validation,source_review:review});
 return {input,request,output,validation,review,prepared,fact_account,source_account,source_units:units,canonical_bytes};
}

function read(f,{syntheticAdvice=null}={}){
 const event_account=f.prepared.event_account,event=event_account.events[0];
 const input={fact_account:f.fact_account,source_account:f.source_account,event_account,source_units:f.source_units,canonical_bytes:f.canonical_bytes};
 const request=buildCombinedReadingGenerationRequest({...input,event_ids:[event.event_id]});
 const opinions=event.members.filter(r=>r.record_ref.concept_id==='adviser.opinion');
 const same=f.fact_account.records[1].record.value.disclosed_conclusion===f.fact_account.records[2].record.value.disclosed_conclusion;
 const groups=same?[opinions]:opinions.map(r=>[r]);
 const advice=syntheticAdvice?syntheticAdvice(opinions):groups.map((references,index)=>({text:groups.length===1?
  'Adviser A delivered one oral fairness opinion, subsequently confirmed in writing, subject to assumptions, qualifications and limitations and excluding the buyer.':
  `${f.fact_account.records[index+1].record.value.adviser} delivered the ${index===0?'consideration':'preferred-share'} opinion, subsequently confirmed in writing.`,references}));
 const output={schema:request.output_contract.schema,request_id:request.request_id,proposed_claims:[{event_id:event.event_id,
  title:{text:'Board meeting',references:[event.anchor]},summary:[{text:'The Board received financial fairness advice.',references:opinions,detail_section:'advice',card_role:'BOARD_POINT',term_label:null}],
  detail:{discussion:[],advice,decisions:[],terms:[],follow_up:[]},limitations:[]}]};
 return createCombinedGeneratedReading({...input,meeting_anchors:f.prepared.meeting_anchors,generations:[{request,output}]});
}

test('normal reviewed cross-passage ownership permits one opinion narrative without discarding either fact',()=>{
 const f=fixture(),before=structuredClone(f.fact_account),reading=read(f);
 assert.equal(f.prepared.event_account.events.length,1);
 assert.equal(f.prepared.event_account.events[0].members.length,3);
 assert.deepEqual(f.prepared.event_account.events[0].context,[]);
 assert.deepEqual(f.fact_account,before);
 assert(f.fact_account.records.slice(1).every(r=>r.record.value.written_opinion_date===null));
 assert.equal(reading.draft.events.length,1);
 assert.equal(reading.draft.events[0].detail.advice.filter(c=>c.text.includes('delivered')).length,1);
 const derived=deriveCombinedReadingViews({basis:{...f,event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout}});
 assert.equal(derived.reading.viewSelections.advisers.length,0);
 assert.equal(reading.fact_acceptance,false);
});

test('structural acceptance does not verify two invented deliveries with valid split-opinion references',()=>{
 const f=fixture(),before=structuredClone(f.fact_account);
 const reading=read(f,{syntheticAdvice:opinions=>[
  {text:'Adviser A delivered a first opinion on the consideration.',references:[opinions[0]]},
  {text:'Adviser A delivered a second, separate opinion on preferred shares.',references:[opinions[1]]}
 ]});
 assert.equal(f.source_units.some(unit=>unit.text.includes('preferred shares')),false);
 assert.equal(reading.draft.events.length,1);
 assert.equal(reading.draft.events[0].detail.advice.filter(claim=>claim.text.includes('delivered')).length,2);
 assert(reading.draft.events[0].detail.advice.some(claim=>claim.text.includes('second, separate opinion on preferred shares')));
 assert.equal(reading.source_semantics,'NOT_CHECKED');
 assert.equal(reading.fact_acceptance,false);
 assert.deepEqual(f.fact_account,before);
});

for(const mode of ['other-adviser','same-adviser'])test(`distinct ${mode} opinions remain separate claims within one meeting`,()=>{
 const f=fixture(mode),reading=read(f);
 assert.equal(reading.draft.events.length,1);
 assert.equal(reading.draft.events[0].detail.advice.filter(c=>c.text.includes('delivered')).length,2);
 assert.equal(reading.event_account.events[0].members.filter(r=>r.record_ref.concept_id==='adviser.opinion').length,2);
});

test('exact source and independent review cannot be replaced by forced contextual deduplication',()=>{
 const f=fixture(),changed=structuredClone(f.output);changed.decisions[2].evidence[0].quotation+=' invented';
 assert.throws(()=>packet.validateCombinedGroupingPacket(changed,f.request),/EVIDENCE_INVALID/);
 const badReview=structuredClone(f.review);badReview.decisions[2].evidence=[];
 const {review_id,...body}=badReview;
 assert.throws(()=>packet.assembleReviewedCombinedGroupingPacket({packet_input:f.input,request:f.request,validation:f.validation,
  source_review:seal(body,'review_id','combined-event-grouping-packet-source-review')}),/SOURCE_REVIEW_DECISION_INVALID/);
 const context=structuredClone(f.output);context.decisions[2].disposition='CONTEXT';context.decisions[2].owner_record_id=null;
 context.decisions[2].evidence=context.decisions[2].evidence.filter(q=>q.record_id===context.decisions[2].record_id);
 assert.throws(()=>packet.validateCombinedGroupingPacket(context,f.request),/CONTEXT_EDGE_MISSING/);
});
