'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {buildCombinedReadingSummaryRepairRequest,applyCombinedReadingSummaryRepair,OUTPUT_SCHEMA}=require('../lib/server/combined-reading-summary-repair');
const directory=path.join(__dirname,'../.extract-runs/combined-reading-generation-first-board-corrected-20260913');
const available=fs.existsSync(path.join(directory,'generation.result.json'));
function fixture(){const read=file=>JSON.parse(fs.readFileSync(path.join(directory,file)));const generation_request=read('request.json'),draft=read('generation.result.json').output;
  const event_id=generation_request.event_ids[0];const request=buildCombinedReadingSummaryRepairRequest({generation_request,draft,event_ids:[event_id],
    issue_categories:[{event_id,category:'GENERIC_RISK_LABEL_OMITS_MATERIAL_RISK_DIMENSIONS',source_indices:[86,87]}]});
  return {request,output:{schema:OUTPUT_SCHEMA,request_id:request.request_id,summaries:[{event_id,summary:structuredClone(draft.proposed_claims[0].summary)}]}};}
test('summary-only repair preserves title, detail, limitations and references exactly',{skip:!available},()=>{
  const {request,output}=fixture(),before=JSON.stringify(request);output.summaries[0].summary[0].text='A changed draft summary, not a semantic assertion.';
  const result=applyCombinedReadingSummaryRepair(output,request);
  const original=request.draft.proposed_claims[0],successor=result.successor.proposed_claims[0];
  for(const key of ['title','detail','limitations'])assert.equal(JSON.stringify(successor[key]),JSON.stringify(original[key]));
  assert.equal(JSON.stringify(request),before);assert.equal(result.lineage.changes,'SUMMARY_ROWS_ONLY');
  assert.equal(result.validated.checks.source_semantics.state,'NOT_CHECKED');assert.equal(result.lineage.human_review_state,'NOT_REVIEWED');
});
test('extra mutation surfaces, wrong events and changed parent are refused',{skip:!available},()=>{
  for(const mutate of [x=>{x.output.summaries[0].title={text:'Changed'};},x=>{x.output.summaries[0].event_id='wrong';},
    x=>{x.request.draft.proposed_claims[0].title.text='Changed parent';},x=>{x.output.summaries.push(x.output.summaries[0]);}]) {
    const x=fixture();mutate(x);assert.throws(()=>applyCombinedReadingSummaryRepair(x.output,x.request),/COMBINED_/);
  }
});
test('summary repair retains original word, role, ownership and evidence checks',{skip:!available},()=>{
  for(const mutate of [row=>{row.text=Array(71).fill('word').join(' ');},row=>{row.card_role='PROPOSAL_TERM';row.term_label='CONSIDERATION';},
    row=>{row.references[0].record_ref.selected_revision_id='wrong';},row=>{row.references[0].evidence_span_ids=['unknown'];}]) {
    const x=fixture();mutate(x.output.summaries[0].summary[0]);assert.throws(()=>applyCombinedReadingSummaryRepair(x.output,x.request),/COMBINED_READING_GENERATION_/);
  }
});

test('explicit title repair keeps exact original title evidence and leaves other surfaces unchanged',{skip:!available},()=>{
 const old=fixture(),request=buildCombinedReadingSummaryRepairRequest({...old.request,repair_mode:'TITLE_AND_SUMMARY_V1'});
 const output={...old.output,request_id:request.request_id,summaries:old.output.summaries.map(row=>({...row,title:{...structuredClone(request.draft.proposed_claims[0].title),text:'Board discussion'}}))};
 const result=applyCombinedReadingSummaryRepair(output,request);
 assert.equal(result.successor.proposed_claims[0].title.text,'Board discussion');
 assert.deepEqual(result.successor.proposed_claims[0].detail,request.draft.proposed_claims[0].detail);
 assert.deepEqual(result.successor.proposed_claims[0].limitations,request.draft.proposed_claims[0].limitations);
 const changed=structuredClone(output);changed.summaries[0].title.references=[];
 assert.throws(()=>applyCombinedReadingSummaryRepair(changed,request),/TITLE_EVIDENCE_CHANGED/);
 assert.throws(()=>applyCombinedReadingSummaryRepair(output,old.request));
});
