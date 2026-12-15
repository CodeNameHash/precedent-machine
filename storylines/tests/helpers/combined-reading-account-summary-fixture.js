'use strict';
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../../lib/server/combined-event-account');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const {buildCombinedReadingGenerationRequest}=require('../../lib/server/combined-reading-generation');
const api=require('../../lib/server/combined-reading-account-summary');
const sha=value=>createHash('sha256').update(value).digest('hex');
const seal=(body,key,kind)=>({...body,[key]:contentId(kind,body)});
function fixture(kind='EVENT',extraDetail=false,limitations=null){
  const text='The company requested improved terms. A proposal remained subject to approval. No payment was made.';
  const bytes=Buffer.from(text),unit=contentId('source-unit',{}),span=contentId('evidence-span',{});
  const concept=kind==='PROPOSAL'?'bid.proposal':kind==='BOARD'?'meeting.occurrence':kind==='NDA'?'process.signing':'contact.event';
  const value=kind==='PROPOSAL'?{bidder:'Bidder',proposal_label:'Proposal'}:kind==='BOARD'?{meeting_label:'Board meeting'}:kind==='NDA'?{agreement_name:'NDA',parties:['Target','Bidder']}:{subject:'Company requests improvements',actors:['Target']};
  const ref={occurrence_id:contentId('occurrence',{}),concept_id:concept,record_kind:'DRAFT_PROPOSAL',record_id:contentId('candidate',{}),selected_revision_id:contentId('revision',{})};
  const record={...ref,value,evidence_span_ids:[span]},reference={record_ref:ref,evidence_span_ids:[span]};
  const source={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',record_count:1,occurrence_count:1,read_scope:{analysis_run_id:contentId('analysis-run',{})},analysis_snapshot_id:contentId('analysis-snapshot',{}),
    dated_occurrences:[{occurrence_id:ref.occurrence_id,timing:{state:'EXACT_DATE',label:'1 January 2025',sort_key:'2025-01-01'},records:[record]}],uncertain_occurrences:[]};
  const facts=seal({schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source),
    source_binding:{document_id:'document:test',canonical_sha256:sha(bytes),analysis_snapshot_id:source.analysis_snapshot_id,read_scope:source.read_scope,background_range:{start_byte:0,end_byte:bytes.length,text_sha256:sha(bytes),source_unit_ids:[unit]}},
    records:[{record_ref:ref,record,selected_evidence_span_ids:[span],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}}],
    evidence_catalog:[{evidence_span_id:span,document_id:'document:test',source_unit_id:unit,start_byte:0,end_byte:bytes.length,quotation:text}],held_records:[],coverage:{source_examination:'NOT_ESTABLISHED'}},'account_id','combined-fact-account');
  const account=createCombinedEventAccount({source_account:source,fact_account:facts,event_draft:{fact_account_id:facts.account_id,events:[{anchor:reference,members:[],context:[],claims:[]}]}});
  const units=[{index:0,source_unit_id:unit,document_id:'document:test',start_byte:0,end_byte:bytes.length,text,text_sha256:sha(bytes)}];
  const request=buildCombinedReadingGenerationRequest({source_account:source,fact_account:facts,event_account:account,source_units:units,canonical_bytes:bytes,event_ids:[ref.occurrence_id]});
  const role={BOARD:'BOARD_POINT',PROPOSAL:'PROPOSAL_TERM',NDA:'NDA_STANDSTILL',EVENT:'EVENT_POINT'}[kind];
  const claim=text=>({text,references:[reference]});
  const old={schema:request.output_contract.schema,request_id:request.request_id,proposed_claims:[{event_id:ref.occurrence_id,title:claim('Original title'),
    summary:kind==='NDA'?[]:[{...claim('Original compressed summary'),detail_section:'discussion',card_role:role,term_label:kind==='PROPOSAL'?'CONDITION':null}],
    detail:{discussion:[claim('The proposal remained subject to approval. No payment was made.'),
      ...(extraDetail?[claim('The company requested improved terms.')]:[])],advice:[],decisions:[],terms:[],follow_up:[]},limitations:limitations||(kind==='NDA'?['Standstill is not disclosed.']:[])}]};
  const generations=[{request,output:old}],reading=createCombinedGeneratedReading({source_account:source,fact_account:facts,event_account:account,generations});
  const basis={source_account:source,fact_account:facts,event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout,
    canonical_bytes:bytes,original_generations:generations,generation_runs:[{generation_id:'actual-history-test'}]};
  const outline={output:{events:[]},request_sha256:'a'.repeat(64),native_final_sha256:'b'.repeat(64),parsed_sha256:'c'.repeat(64),result_sha256:'d'.repeat(64)};
  const input={reading,basis,source_units:units,source_outline:outline},q=api.buildCombinedReadingAccountSummaryRequest(input);
  const out={schema:api.OUTPUT_SCHEMA,request_id:q.request_id,events:[{event_id:ref.occurrence_id,title:claim('Company requests improvements'),
    summary:kind==='NDA'?[]:[{...claim('Subject to approval; no payment made.'),detail_section:'discussion',card_role:role,term_label:kind==='PROPOSAL'?'CONDITION':null}],
    coverage:[{category:'CONDITION',record_refs:[ref],source_indices:[0],disposition:kind==='NDA'?'DETAIL_ONLY':'SUMMARY',
      summary_indexes:kind==='NDA'?[]:[0],detail_claim_ids:kind==='NDA'?[q.events[0].original_detail_claim_ids[0]]:[],explanation:'The controlling condition remains explicit.'}]}]};
  return {input,q,out};
}
module.exports={fixture};
