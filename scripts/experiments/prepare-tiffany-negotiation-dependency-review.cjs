'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const files={basis:'.extract-runs/tiffany-oct28-detail-preview-20261019/basis.json',compiled:'.extract-runs/tiffany-oct28-detail-compiled-20261019/compiled.json',audit:'.extract-runs/tiffany-candidate-source-review-20261019/analysis/candidate-source-audit.json'};
const hashes={},data={};for(const [key,file]of Object.entries(files)){const bytes=fs.readFileSync(file);hashes[file]=sha(bytes);data[key]=JSON.parse(bytes);}
const audit=Object.values(data.audit.audits)[0];
const cases=[
 {parent:'b5c167933b9aff50c42e19de74caf32a54b75f4a4678a1dfa46cd59775033fa7',child:'e0e68c0f2818869be6050df5287bb5ace739394cc953ea8d059865023864ce5e',owner:'eeec7d309da9960f1304491de688d6a0a1b6bfde6ba7ddf1fd9b6d1c41ab615a',existing:'ea78c223a981d1c61d3e384c3df700dadc459cf78d84dbb03a1282a75264b623'},
 {parent:'e42d7191353d492d2a8ead262bcb55042cb81484859d0f64826c1bb1eaa6b3a6',child:'b79fcecee26117463f3c1a0492e6b05f66bcbb867394fe3b2e958ead21e789d8',owner:'867e034a219da3c79cd3f2c44323bf17decb9b199a247c38fb6d9f501c46124e'}
].map(row=>{
 const parent=audit.candidates.find(c=>c.candidate_id==='candidate:'+row.parent),child=audit.candidates.find(c=>c.candidate_id==='candidate:'+row.child);assert(parent&&child);
 const current=data.basis.fact_account.records.find(r=>r.record_ref.record_id===child.candidate_id);assert.deepEqual(current.record.value,child.value);
 const existing=row.existing?data.basis.fact_account.records.find(r=>r.record_ref.record_id==='candidate:'+row.existing):null;
 const parentValue=existing?existing.record.value:{negotiation_date:parent.value.proposal_date,relative_time:'thereafter',actors:['Mr. Farah','Mr. Belloni'],position_owner:null,subject:'The $131.50 proposal and fourth-quarter dividend',disclosed_position:parent.evidence.quotation,conditions:['The $131.50 per share price would be paired with an agreement expressly permitting the Company to pay a fourth-quarter dividend.'],related_event_references:[]};
 const replacement=existing?{kind:'CANDIDATE',candidate_id:existing.record_ref.record_id,concept_id:'negotiation.event',evidence_span_id:parent.evidence.evidence_span_id}:{kind:'SOURCE_ANCHOR',concept_id:'negotiation.event',document_id:parent.document_id,source_unit_id:parent.source_unit_id,evidence_span_id:parent.evidence.evidence_span_id};
 if(existing)assert(existing.record.evidence_span_ids.includes(parent.evidence.evidence_span_id));
 const childValue=structuredClone(child.value);let count=0;childValue.related_event_references=childValue.related_event_references.map(ref=>{if(ref.kind==='CANDIDATE'&&ref.candidate_id===parent.candidate_id){count++;return replacement;}return ref;});assert.equal(count,1);
 const sourceIds=[...new Set([parent.source_unit_id,child.source_unit_id])];const sources=sourceIds.map(id=>{const source=data.compiled.sources.find(s=>s.source_unit_id===id);assert(source);return source;});
 for(const c of [parent,child])assert(sources.find(s=>s.source_unit_id===c.source_unit_id).text.includes(c.evidence.quotation));
 return {parent_original:parent,child_original:child,current_child:current,owner_event_id:'occurrence:'+row.owner,sources,parent_audit:audit.field_support_assessments.find(f=>f.candidate_id===parent.candidate_id),child_audit:audit.field_support_assessments.find(f=>f.candidate_id===child.candidate_id),original_parent_issues:audit.issue_projection.candidate_issues.filter(i=>i.candidate_id===parent.candidate_id),child_hold:data.basis.source_audit_handoff.model_assessments.find(i=>i.record_ref.record_id===child.candidate_id),parent_plan:existing?'REUSE_EXISTING_EXACT_NEGOTIATION_RECORD':'SEPARATE_SOURCE_REVIEWED_NEGOTIATION_RECLASSIFICATION',existing_negotiation:existing,proposed_parent_concept:'negotiation.event',proposed_parent_value:parentValue,proposed_child_value:childValue,changed_child_fields:['related_event_references'],new_bidder_offer:false,new_proposal_price_point:false,application:false};
});
const body={schema:'tiffany-negotiation-dependency-source-review-packet/1',reading_revision:data.compiled.preview.revision,candidate_source_audit_id:audit.candidate_source_audit_id,input_hashes:hashes,cases,scope:'Source-review preparation only. Preserve original records and all substantive child fields. Explicit cross-concept reference correction requires a separately validated route.',provider_calls:0,human_acceptance:false,publication:false};
const packet={packet_id:contentId('negotiation-dependency-review-packet',body),...body};
for(const [file,hash]of Object.entries(hashes))assert.equal(sha(fs.readFileSync(file)),hash);
const destination='.extract-runs/tiffany-negotiation-dependency-source-review-20261019.json';fs.writeFileSync(destination,JSON.stringify(packet,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({destination,packet_id:packet.packet_id,cases:cases.length,provider_calls:0}));
