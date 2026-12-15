'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {currentRevision}=require('../../lib/storylines/revision-lineage');
const {prepareSourceReviewedMeetingDiscussion}=require('../../lib/server/source-reviewed-meeting-discussion-correction');
const specs=[
  {deal:'inphi',prefix:'1202c1f9',actors:['Inphi Board'],prior:'Following such discussions, the Inphi Board determined that it was unlikely that an offer would result from any of such other parties and concluded that continuing'},
  {deal:'inphi',prefix:'81ca8727',actors:['Inphi Board']},
  {deal:'tiffany',prefix:'af861a8c',actors:['the Board','management','outside legal counsel']}
];
function prepare(destination){
  assert(!fs.existsSync(destination));
  const input_hashes={},drafts=[];
  for(const spec of specs){
    const file=path.resolve(`.extract-runs/${spec.deal}-selected-audit-source-package-20261019/analysis/phase1a-analysis.json`);
    const bytes=fs.readFileSync(file);input_hashes[file]=crypto.createHash('sha256').update(bytes).digest('hex');
    const snapshots=Object.values(JSON.parse(bytes).snapshots);assert.equal(snapshots.length,1);
    const snapshot=snapshots[0],candidates=snapshot.candidates.filter(c=>c.candidate_id.startsWith('candidate:'+spec.prefix));assert.equal(candidates.length,1);
    const c=candidates[0],refs=[c.value.meeting_reference,...(c.value.related_event_references||[])].filter(Boolean);
    const owners=refs.filter(r=>r.concept_id==='meeting.occurrence');assert.equal(owners.length,1);
    const owner=owners[0],meetings=snapshot.candidates.filter(m=>m.concept_id==='meeting.occurrence'&&m.evidence.evidence_span_id===owner.evidence_span_id);assert.equal(meetings.length,1);
    const citations=[];
    if(spec.prior){const units=snapshot.source_units.filter(u=>u.text.includes(spec.prior));assert.equal(units.length,1);citations.push({source_unit_id:units[0].source_unit_id,quotation:spec.prior});}
    citations.push({source_unit_id:c.evidence.source_unit_id,quotation:c.evidence.quotation});
    const value={event_date:c.value.advice_date??c.value.decision_date??c.value.event_date,relative_time:c.value.relative_time??null,actors:spec.actors,subject:c.value.subject,description:citations.map(q=>q.quotation).join(' '),conditions:c.value.conditions||[],related_event_references:refs.filter(r=>r.concept_id!=='meeting.occurrence'),proposal_response_category:null,proposal_response_stated_reason:null,occurrence_scope:'MEETING_DETAIL',meeting_reference:owner};
    const body={version:'meeting-discussion-source-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:c.candidate_id,revision_id:currentRevision(snapshot.revisions,c.candidate_id).revision_id,meeting_candidate_id:meetings[0].candidate_id,description_citations:citations,actors:spec.actors,proposed_value:value,rationale:spec.deal==='tiffany'?'The exact quotation attributes the discussion jointly to the Board, management and outside legal counsel. It does not state sole-counsel advice or a separate decision.':'The exact quotation records Board consideration within the identified meeting, not a separate decision or standalone occurrence. All conditional wording remains.',reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false};
    const review={...body,review_id:contentId('meeting-discussion-source-review',body)};
    drafts.push({deal:spec.deal,source_file:file,...prepareSourceReviewedMeetingDiscussion({snapshot,review})});
  }
  for(const [file,hash]of Object.entries(input_hashes))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash);
  const output={schema:'meeting-discussion-correction-drafts/1',input_hashes,drafts,provider_calls:0,application:false,human_acceptance:false};
  fs.writeFileSync(destination,JSON.stringify(output,null,2)+'\n',{flag:'wx',mode:0o600});
  assert.deepEqual(JSON.parse(fs.readFileSync(destination)),output);
  return {file:destination,sha256:crypto.createHash('sha256').update(fs.readFileSync(destination)).digest('hex'),draft_count:drafts.length};
}
module.exports={prepare};
if(require.main===module)console.log(JSON.stringify(prepare(process.argv[2])));
