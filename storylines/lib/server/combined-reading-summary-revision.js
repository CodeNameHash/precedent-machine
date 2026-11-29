'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const summary=require('./combined-reading-account-summary');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=code=>{throw Error('READING_SUMMARY_REVISION_'+code);};
const exact=(value,keys)=>value&&equal(Object.keys(value).sort(),keys.slice().sort());

function reviseCombinedReadingSummary({request,original,revision}){
  const {revision_id,...body}=revision||{};
  if(!exact(body,['schema','request_id','original_output_sha256','edits','reviewer_kind','human_review','fact_acceptance'])
    ||revision_id!==contentId('reading-summary-text-revision',body)
    ||body.schema!=='reading-summary-text-revision/1'||body.request_id!==request?.request_id
    ||body.original_output_sha256!==hash(original)||body.reviewer_kind!=='AGENT_SOURCE_REVIEW'
    ||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||!Array.isArray(body.edits)||!body.edits.length)fail('INVALID');
  if(request.schema!==summary.EDIT_SCHEMA||original.schema!==summary.EDIT_OUTPUT_SCHEMA)fail('EDIT_OUTPUT_REQUIRED');
  const scope=summary.createCombinedReadingAccountSummaryScope(request,request.events.map(e=>e.event_id));
  summary.validateCombinedReadingAccountSummaryScopeOutput({...original,schema:summary.SCOPED_OUTPUT_SCHEMA,scope_id:scope.scope_id},request,scope);
  const output=structuredClone(original),seen=new Set();
  const removed=[];
  for(const edit of body.edits){
    if(!exact(edit,['event_id','field','summary_index','original_text','text','rationale'])
      ||!['title','summary'].includes(edit.field)
      ||(edit.field==='title'?edit.summary_index!==null:!Number.isSafeInteger(edit.summary_index)||edit.summary_index<0)
      ||!(edit.field==='summary'&&edit.text===null)&&(typeof edit.text!=='string'||!edit.text.trim()||edit.text.length>3000)
      ||typeof edit.rationale!=='string'||!edit.rationale.trim())fail('EDIT_INVALID');
    const key=JSON.stringify([edit.event_id,edit.field,edit.summary_index]);
    if(seen.has(key))fail('DUPLICATE_EDIT');seen.add(key);
    const event=output.events.find(e=>e.event_id===edit.event_id);
    const source=request.events.find(e=>e.event_id===edit.event_id);
    if(!event||!source||event.outcome==='UNRESOLVED')fail('ORIGINAL_CHANGED');
    const expand=value=>{
      if(!value?.claim_id)return value;
      const claim=source.claims.find(c=>c.claim_id===value.claim_id);
      if(!claim)fail('ORIGINAL_CHANGED');
      const {claim_id,...placement}=value;
      return {...placement,text:claim.text,references:claim.references.map(r=>({record_id:r.record_ref.record_id,evidence_span_ids:r.evidence_span_ids}))};
    };
    if(edit.field==='title')event.title=expand(event.title||{claim_id:source.parent_layout.title_claim_id});
    else{
      if(!event.summary)event.summary=source.placements.filter(p=>p.card_role!=='NONE').map(p=>({...p}));
      event.summary=event.summary.map(expand);
    }
    event.outcome='EDIT';
    const claim=edit.field==='title'?event?.title:event?.summary?.[edit.summary_index];
    if(event?.outcome!=='EDIT'||!claim||typeof claim.text!=='string'
      ||claim.text!==edit.original_text||claim.text===edit.text)fail('ORIGINAL_CHANGED');
    claim.text=edit.text;
    if(edit.text===null)removed.push([event,edit.summary_index]);
  }
  for(const [event,index]of removed.sort((a,b)=>b[1]-a[1]))event.summary.splice(index,1);
  const validation=summary.validateCombinedReadingAccountSummary(output,request);
  return {output,validation,receipt:{schema:'reading-summary-text-revision-receipt/1',revision:structuredClone(revision),
    revised_output_sha256:hash(output),changed_fields:body.edits.length,changed_references:0,
    changed_fact_records:0,source_semantics:'AGENT_REVIEW_NOT_HUMAN_ACCEPTANCE',human_review:'NOT_REVIEWED',fact_acceptance:false}};
}
module.exports={reviseCombinedReadingSummary};
