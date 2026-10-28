'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {applyReviewedSeparation:apply}=require('../lib/server/combined-grouping-reviewed-separation');
const id=(kind,n)=>kind+':'+String(n).padStart(64,'0');
const sha=x=>createHash('sha256').update(x).digest('hex');
function seal(x,key,kind){delete x[key];x[key]=contentId(kind,x);return x;}
function fixture(){
  const texts=['The Board met on September 15.','At that meeting Adviser gave an oral opinion, confirmed by a written opinion dated September 15.'];
  const canonical_bytes=Buffer.from(texts.join('\n')),document_id='a'.repeat(64);let offset=0;
  const source_units=texts.map((text,i)=>{const start_byte=offset;offset+=Buffer.byteLength(text);const unit={index:i,source_unit_id:id('source-unit',i+1),document_id,start_byte,end_byte:offset,text,text_sha256:sha(text)};offset++;return unit;});
  const records=texts.map((text,i)=>{const record_ref={occurrence_id:id('occurrence',i+1),concept_id:i?'adviser.opinion':'meeting.occurrence',record_kind:'DRAFT_PROPOSAL',record_id:id('candidate',i+1),selected_revision_id:id('revision',i+1)};
    return {record_ref,record:{...record_ref,value:i?{opinion_date:'2021-09-15',opinion_form:'ORAL_CONFIRMED_IN_WRITING',written_opinion_date:'2021-09-15',qualifications:['Subject to limitations.']}:{meeting_date:'2021-09-15'},evidence_span_ids:[id('evidence-span',i+1)],later_revisions:[]},selected_evidence_span_ids:[id('evidence-span',i+1)],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};});
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),record_count:2,occurrence_count:2,uncertain_occurrences:[],dated_occurrences:records.map(row=>({occurrence_id:row.record_ref.occurrence_id,timing:{state:'EXACT_DATE',sort_key:'2021-09-15'},records:[row.record]}))};
  const fact_account=seal({schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),source_binding:{analysis_snapshot_id:source_account.analysis_snapshot_id,document_id,canonical_sha256:sha(canonical_bytes),background_range:{start_byte:0,end_byte:canonical_bytes.length,text_sha256:sha(canonical_bytes),source_unit_ids:source_units.map(x=>x.source_unit_id)}},records,held_records:[],coverage:{source_examination:'NOT_ESTABLISHED'},evidence_catalog:source_units.map((u,i)=>({evidence_span_id:id('evidence-span',i+1),document_id,source_unit_id:u.source_unit_id,start_byte:u.start_byte,end_byte:u.end_byte,quotation:u.text}))},'account_id','combined-fact-account');
  const event_draft={fact_account_id:fact_account.account_id,events:[{anchor:{record_ref:records[0].record_ref,evidence_span_ids:records[0].selected_evidence_span_ids},members:[],context:[],claims:[]}]};
  const prior_preparation=seal({event_draft,event_account:createCombinedEventAccount({fact_account,source_account,event_draft}),membership_links:[],assessments:[],meeting_anchors:null,unassigned_record_ids:[records[1].record_ref.record_id]},'preparation_id','combined-reviewed-grouping-packet-preparation');
  const prior_outcomes=records.map((row,i)=>({record_ref:row.record_ref,disposition:i?'OWNED':'SEPARATE',owner_record_id:i?records[0].record_ref.record_id:null,decision_id:id('decision',i+1),review_id:id('review',1),review_state:i?'UNRESOLVED':'SUPPORTED',context_anchor_record_ids:[],reason:'Mixed delivery scope is not whole-record meeting ownership.',withheld_reason:null}));
  const review=seal({schema:'combined-grouping-separation-review/1',fact_account_id:fact_account.account_id,prior_preparation_id:prior_preparation.preparation_id,prior_preparation_sha256:'b'.repeat(64),reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,changes:[{record:records[1].record_ref,prior_outcome:prior_outcomes[1],context_anchors:[records[0].record_ref],state:'SUPPORTED',rationale:'Keep complete oral and written opinion scope separate, with meeting as context only.',evidence:fact_account.evidence_catalog.map((e,i)=>({record_id:records[i].record_ref.record_id,evidence_span_id:e.evidence_span_id,source_unit_id:e.source_unit_id,quotation:e.quotation}))}]},'review_id','combined-grouping-separation-review');
  return {...structuredClone({fact_account,source_account,source_units,prior_preparation,prior_preparation_sha256:'b'.repeat(64),prior_outcomes,review}),canonical_bytes};
}
test('separation preserves full opinion and existing meeting, without written-delivery ownership',()=>{
  const f=fixture(),before=JSON.stringify(f),result=apply(f);
  assert.equal(JSON.stringify(f),before);assert.equal(result.preparation.event_account.events.length,2);
  assert.deepEqual(result.preparation.event_account.events[0],f.prior_preparation.event_account.events[0]);
  const event=result.preparation.event_account.events[1];assert.equal(event.members.length,1);
  assert.equal(event.context[0].record_ref.record_id,f.fact_account.records[0].record_ref.record_id);
  assert.equal(result.outcomes[1].owner_record_id,null);assert.equal(result.outcomes[1].disposition,'SEPARATE');
  assert.deepEqual(result.outcomes[0].context_anchor_record_ids,[f.fact_account.records[1].record_ref.record_id]);
  assert.equal(result.receipt.context_additions.length,1);
  assert.equal(result.receipt.selected_fact_mutations,0);assert.equal(result.receipt.fact_acceptance,false);
});
test('stale originals, foreign evidence, invented revisions and changed source refuse',()=>{
  for(const mutate of [f=>f.prior_preparation_sha256='c'.repeat(64),f=>f.prior_outcomes[1].reason+=' changed',f=>f.source_units[1].text+=' changed',f=>f.canonical_bytes=Buffer.from('forged'),f=>f.review.changes[0].record.selected_revision_id=id('revision',8)]){
    const f=fixture();mutate(f);assert.throws(()=>apply(f));
  }
});
test('resealed reviews cannot promote held facts, omit evidence, duplicate events or claim acceptance',()=>{
  for(const mutate of [f=>f.review.changes[0].evidence.pop(),f=>f.review.changes[0].evidence[0].quotation+=' invented',f=>f.review.changes.push(structuredClone(f.review.changes[0])),f=>f.review.fact_acceptance=true,f=>f.review.changes[0].context_anchors=[],f=>f.prior_outcomes[1].review_state='SUPPORTED']){
    const f=fixture();mutate(f);seal(f.review,'review_id','combined-grouping-separation-review');assert.throws(()=>apply(f));
  }
});
test('a newly sealed held fact and incomplete original decisions still refuse',()=>{
  const f=fixture();f.fact_account.records[1].checks.model={state:'UNRESOLVED',assessment_id:'original-source-audit-hold'};
  seal(f.fact_account,'account_id','combined-fact-account');
  f.prior_preparation.event_draft.fact_account_id=f.fact_account.account_id;
  f.prior_preparation.event_account=createCombinedEventAccount({fact_account:f.fact_account,source_account:f.source_account,event_draft:f.prior_preparation.event_draft});
  seal(f.prior_preparation,'preparation_id','combined-reviewed-grouping-packet-preparation');
  f.review.fact_account_id=f.fact_account.account_id;f.review.prior_preparation_id=f.prior_preparation.preparation_id;
  seal(f.review,'review_id','combined-grouping-separation-review');assert.throws(()=>apply(f),/Held fact/);
  const g=fixture();g.prior_outcomes.shift();assert.throws(()=>apply(g),/Incomplete original outcomes/);
});

const fs=require('node:fs'),path=require('node:path');
const privateRoot=path.resolve(__dirname,'../.extract-runs/kcs-grouping-prepared-20261019-v2');
test('saved KCS opinions retain oral and written scope as two separate contextual events',{skip:!fs.existsSync(privateRoot+'/checkpoint-19.json')},()=>{
  const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
  const checkpoint=JSON.parse(fs.readFileSync(privateRoot+'/checkpoint-19.json'));
  const read=(dir,name)=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'..',dir,name)));
  const last=checkpoint.packets.at(-1).directory;
  const basis=JSON.parse(fs.readFileSync(privateRoot+'/basis.json'));
  const prior_preparation=read(last,'reviewed-preparation.json');
  const prior_outcomes=checkpoint.packets.flatMap(packet=>{
    const output=read(packet.directory,fs.existsSync(path.resolve(__dirname,'..',packet.directory,'converted-output.json'))?'converted-output.json':'decoded-output.json');
    const validation=read(packet.directory,fs.existsSync(path.resolve(__dirname,'..',packet.directory,'converted-validation.json'))?'converted-validation.json':'validation.json');
    const request=read(packet.directory,'request.json'),review=read(packet.directory,'source-review.json');
    return validation.decision_bindings.map(binding=>{const d=output.decisions.find(x=>x.record_id===binding.record_id),r=review.decisions.find(x=>x.decision_id===binding.decision_id);return {record_ref:request.records.find(x=>x.record_ref.record_id===binding.record_id).record_ref,disposition:d.disposition,owner_record_id:d.owner_record_id,decision_id:binding.decision_id,request_id:request.request_id,review_state:r.state,review_id:review.review_id,reason:r.rationale,context_anchor_record_ids:[],withheld_reason:null};});
  });
  for(const packet of checkpoint.packets){
    const validation=read(packet.directory,fs.existsSync(path.resolve(__dirname,'..',packet.directory,'converted-validation.json'))?'converted-validation.json':'validation.json');
    const preparation=read(packet.directory,'reviewed-preparation.json');
    for(const edge of validation.context_edge_bindings){
      const outcome=prior_outcomes.find(row=>row.record_ref.record_id===edge.context_record_id);
      const held=preparation.withheld_context_edges.find(row=>row.edge_id===edge.edge_id);
      if(!outcome)continue;
      if(held)outcome.withheld_reason=[outcome.withheld_reason,held.reason].filter(Boolean).join('; ');
      else if(!outcome.context_anchor_record_ids.includes(edge.event_anchor_record_id))outcome.context_anchor_record_ids.push(edge.event_anchor_record_id);
    }
  }
  const p17=checkpoint.packets[17].directory,output=read(p17,'decoded-output.json');
  const changes=output.decisions.slice(20,22).map(d=>{
    const old=prior_outcomes.find(x=>x.record_ref.record_id===d.record_id),owner=prior_outcomes.find(x=>x.record_ref.record_id===d.owner_record_id);
    assert.equal(old.record_ref.concept_id,'adviser.opinion');assert.equal(old.review_state,'UNRESOLVED');
    return {record:old.record_ref,prior_outcome:old,context_anchors:[owner.record_ref],state:'SUPPORTED',rationale:'Source96 expressly gives oral opinions at the September 15 meeting, confirmed by written opinions dated September 15. Whole-record ownership would imply written delivery at that meeting. Keep the full opinion record and all qualifications as a separate event with the meeting as context only.',evidence:d.evidence};
  });
  const prior_preparation_sha256=sha(fs.readFileSync(path.resolve(__dirname,'..',last,'reviewed-preparation.json')));
  const review=seal({schema:'combined-grouping-separation-review/1',fact_account_id:basis.fact_account.account_id,prior_preparation_id:prior_preparation.preparation_id,prior_preparation_sha256,reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,changes},'review_id','combined-grouping-separation-review');
  assert.deepEqual(review,JSON.parse(fs.readFileSync(privateRoot+'/opinion-separation-review.json')));
  const source_units=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../.extract-runs/kcs-source-outline-20261019/inputs.json'))).source_units;
  const input={...basis,source_units,canonical_bytes:loadLocalSourceBundle({directory:path.resolve(__dirname,'../.extract-runs/kcs-selected-audit-source-package-20261019')}).readCanonicalBytes(),prior_preparation,prior_preparation_sha256,prior_outcomes,review};
  const result=apply(input);
  const coverage=require('../scripts/experiments/audit-metsera-grouping-coverage.cjs').classifyRecordDispositions({
    selected_records:basis.fact_account.records,planned_record_ids:prior_outcomes.map(row=>row.record_ref.record_id),
    events:result.preparation.event_account.events,outcomes:result.outcomes});
  assert.deepEqual(coverage.counts,{OWNED:442,CONTEXT_ONLY:13,UNRESOLVED_HELD:77,PENDING:0});
  assert.equal(result.preparation.event_account.events.length,178);
  assert.deepEqual(result.preparation.event_account.events.slice(0,176),prior_preparation.event_account.events);
  for(const event of result.preparation.event_account.events.slice(176)){
    assert.equal(event.anchor.record_ref.concept_id,'adviser.opinion');
    assert.equal(event.context[0].record_ref.concept_id,'meeting.occurrence');
    const fact=basis.fact_account.records.find(x=>x.record_ref.record_id===event.anchor.record_ref.record_id);
    assert.equal(fact.record.value.opinion_form,'ORAL_CONFIRMED_IN_WRITING');
    assert.equal(fact.record.value.written_opinion_date,'2021-09-15');assert.equal(fact.record.value.qualifications.length,3);
  }
});
