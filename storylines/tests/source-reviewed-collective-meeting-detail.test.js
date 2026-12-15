'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis'),{verifyQuotation}=require('../lib/storylines/phase1a-analysis');
const {prepareCollectiveMeetingDetail:prepare}=require('../lib/server/source-reviewed-collective-meeting-detail');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const seal=(kind,key,body)=>({...body,[key]:contentId(kind,body)});
function fixture(){
 const header='On May 21, 2021, morning, the Board met. Thereafter,',gap='\n60\nTable of Contents\n';
 const quote='each financial advisor rendered to the Board its oral opinion, subsequently confirmed in writing on the same date, that consideration was fair from a financial point of view, subject to the assumptions and limitations in its respective written opinion, excluding specified shares.';
 const canonical=header+gap+quote,document_id='a'.repeat(64),unit=(text,start,id)=>({source_unit_id:'source-unit:'+id.repeat(64),document_id,text,start_byte:start,end_byte:start+Buffer.byteLength(text),text_sha256:hash(text)});
 const units=[unit(header,0,'b'),unit(quote,Buffer.byteLength(header+gap),'c')];
 const meeting={candidate_id:'candidate:meeting',concept_id:'meeting.occurrence',value:{meeting_date:'May 21, 2021, morning',meeting_label:'Board meeting'},document_id,source_unit_id:units[0].source_unit_id,evidence:verifyQuotation(units[0],'On May 21, 2021, morning, the Board met.'),review_state:'PROPOSED',disposition:'resolved'};
 const value={opinion_date:null,relative_time:'After analyses',adviser:'each financial advisor',recipient:'the Board',subject:'consideration',disclosed_conclusion:'Fair from a financial point of view',opinion_form:'ORAL_CONFIRMED_IN_WRITING',written_opinion_date:null,delivery_state:'EXPRESSLY_DELIVERED',qualifications:['assumptions and limitations','excluding specified shares'],advice_reference:null};
 const candidate={candidate_id:'candidate:opinion',concept_id:'adviser.opinion',value,document_id,source_unit_id:units[1].source_unit_id,evidence:verifyQuotation(units[1],quote),review_state:'PROPOSED',disposition:'review_queue'};
 const revision={candidate_id:candidate.candidate_id,revision_id:'revision:original',proposed_value:value,review_state:'PROPOSED',disposition:'review_queue'};
 const ownerRevision={candidate_id:meeting.candidate_id,revision_id:'revision:meeting',proposed_value:meeting.value,review_state:'PROPOSED',disposition:'resolved'};
 const snapshot=seal('analysis-snapshot','analysis_snapshot_id',{documents:[{document_id,canonical_sha256:hash(canonical)}],source_units:units,candidates:[meeting,candidate],revisions:[revision,ownerRevision]});
 const prior_audit=seal('candidate-source-audit','candidate_source_audit_id',{base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidates:[candidate],field_support_assessments:[{candidate_id:candidate.candidate_id,evidence_state:'SUPPORTED',concept_fit:{state:'UNSUPPORTED',reason:'Collective reports multiple deliveries.'},source_findings:[],validation_errors:[]}]});
 const source_bundle={package_document:{document_id,canonical_sha256:hash(canonical),canonical_byte_length:Buffer.byteLength(canonical),canonical_utf8_base64:Buffer.from(canonical).toString('base64')}};
 const proposed_value={event_date:meeting.value.meeting_date,relative_time:value.relative_time,actors:['each financial advisor','the Board'],subject:value.subject,description:quote,conditions:[],related_event_references:[],proposal_response_category:null,proposal_response_stated_reason:null,occurrence_scope:'MEETING_DETAIL',meeting_reference:{kind:'CANDIDATE',concept_id:'meeting.occurrence',candidate_id:meeting.candidate_id,evidence_span_id:meeting.evidence.evidence_span_id}};
 const review=seal('collective-meeting-continuation-review','review_id',{version:'collective-meeting-continuation-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,prior_audit_id:prior_audit.candidate_source_audit_id,candidate_id:candidate.candidate_id,revision_id:revision.revision_id,meeting_candidate_id:meeting.candidate_id,canonical_sha256:hash(canonical),scope:{source_unit_ids:units.map(u=>u.source_unit_id),start_byte:0,end_byte:Buffer.byteLength(canonical),text:canonical},no_intervening_meeting:true,collective_attribution:'each financial advisor',written_confirmation_timing:'SAME_DATE_TIME_UNSPECIFIED',proposed_value,rationale:'Full adjacent source preserves separate collective opinions and same-date written confirmation.',reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false});
 return {snapshot,source_bundle,prior_audit,review};
}
function change(input,fn){const out=structuredClone(input);fn(out.review);delete out.review.review_id;out.review.review_id=contentId('collective-meeting-continuation-review',out.review);return out;}
test('collective continuation preserves full opinion and same-date timing without individual attribution or new event',()=>{
 const input=fixture(),before=structuredClone(input),out=prepare(input);
 assert.equal(out.proposed_value.occurrence_scope,'MEETING_DETAIL');assert.equal(out.timeline_event,false);
 assert.equal(out.written_confirmation_timing,'SAME_DATE_TIME_UNSPECIFIED');
 assert.match(out.proposed_value.description,/excluding specified shares/);assert.match(out.proposed_value.description,/respective written opinion/);
 assert.deepEqual(out.original_value,input.snapshot.candidates[1].value);assert.deepEqual(input,before);
 assert.equal(out.application,false);assert.equal(out.human_acceptance,false);
});
module.exports={fixture,change};

test('explicit collective selection rederives source proof and refuses changed selected values',()=>{
 const {prepareDraftCorrectionSelection:select,verifyDraftCorrectionSelection:verify}=require('../lib/server/draft-correction-selection');
 const input=fixture(),correction=prepare(input);
 const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,request_digest:null,response_digest:null,
 reviewed_operations:[{candidate_id:correction.candidate_id,field:'collective_meeting_detail',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Full collective wording, qualifications and same-date written timing retained.'}],reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const reviewId=contentId('draft-correction-source-review',review),selection=select({snapshot:input.snapshot,correction,source_review:review,expected_review_id:reviewId});
 assert.deepEqual(selection.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
 assert.deepEqual(verify({snapshot:input.snapshot,selection,expected_review_id:reviewId}),selection);
 const changed=structuredClone(selection);changed.records[0].value.description='Written opinion delivered in the morning';
 assert.throws(()=>verify({snapshot:input.snapshot,selection:changed,expected_review_id:reviewId}),/DRAFT_CORRECTION_SELECTION_CHANGED/);
});

test('complete continuation refuses changed page gap even when the proposed document and review are resealed',()=>{
 const input=fixture(),raw=Buffer.from(input.source_bundle.package_document.canonical_utf8_base64,'base64').toString().replace('Table of Contents','Other text here!!');
 input.source_bundle.package_document.canonical_utf8_base64=Buffer.from(raw).toString('base64');input.source_bundle.package_document.canonical_sha256=hash(raw);input.source_bundle.package_document.canonical_byte_length=Buffer.byteLength(raw);
 const forged=change(input,r=>{r.canonical_sha256=hash(raw);r.scope.text=raw;});
 assert.throws(()=>prepare(forged),/COLLECTIVE_DOCUMENT_CHANGED/);
});

test('wrong meeting, skipped source, invented actor and omitted qualification refuse without changing the original',()=>{
 const input=fixture();
 for(const edit of [r=>{r.meeting_candidate_id='candidate:other';},r=>{r.scope.source_unit_ids.shift();},r=>{r.scope.text=r.scope.text.replace('Table of Contents','');},r=>{r.proposed_value.actors=['Bank One','the Board'];},r=>{r.proposed_value.description=r.proposed_value.description.replace(', excluding specified shares','');},r=>{r.proposed_value.description=r.proposed_value.description.replace('subject to the assumptions and limitations in its respective written opinion, ','');},r=>{r.written_confirmation_timing='MORNING';},r=>{r.no_intervening_meeting=false;},r=>{r.proposed_value.occurrence_scope='INDIVIDUAL_EVENT';}])assert.throws(()=>prepare(change(input,edit)));
 assert.equal(input.snapshot.candidates[1].value.adviser,'each financial advisor');
});

test('a second selected meeting inside the reviewed range prevents ownership even if the reviewer attests otherwise',()=>{
 const input=fixture();input.snapshot.candidates.push({...structuredClone(input.snapshot.candidates[0]),candidate_id:'candidate:other-meeting'});
 delete input.snapshot.analysis_snapshot_id;input.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',input.snapshot);
 input.prior_audit.base_analysis_snapshot_id=input.snapshot.analysis_snapshot_id;delete input.prior_audit.candidate_source_audit_id;input.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',input.prior_audit);
 const changed=change(input,r=>{r.analysis_snapshot_id=input.snapshot.analysis_snapshot_id;r.prior_audit_id=input.prior_audit.candidate_source_audit_id;});
 assert.throws(()=>prepare(changed),/COLLECTIVE_OWNER_AMBIGUOUS/);
});

test('saved May21 sources prepare two collective details without applying or accepting either original',{skip:!require('node:fs').existsSync('.extract-runs/kcs-may21-collective-source-case-20261019.json')},()=>{
 const fs=require('node:fs'),read=p=>JSON.parse(fs.readFileSync(p)),packet=read('.extract-runs/kcs-may21-collective-source-case-20261019.json');
 const snapshot=read('.extract-runs/kcs-candidate-source-review-attempt2-20261019/snapshot.json'),source_bundle=read('.extract-runs/kcs-selected-audit-source-package-20261019/local-source-bundle.json'),prior_audit=Object.values(read('.extract-runs/kcs-candidate-source-review-attempt2-20261019/analysis/candidate-source-audit.json').audits)[0];
 for(const row of packet.proposed){
  const revision=require('../lib/storylines/revision-lineage').analyseRevisionLineage(snapshot.revisions,row.candidate_id).bases[0],opinion=row.original_value.opinion_form!=null;
  const review=seal('collective-meeting-continuation-review','review_id',{version:'collective-meeting-continuation-review/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,prior_audit_id:prior_audit.candidate_source_audit_id,candidate_id:row.candidate_id,revision_id:revision.revision_id,meeting_candidate_id:packet.owner.candidate_id,canonical_sha256:packet.canonical_sha256,scope:{source_unit_ids:packet.full_source_units.map(u=>u.source_unit_id),...packet.whole_canonical_range},no_intervening_meeting:true,collective_attribution:row.original_value.adviser,written_confirmation_timing:opinion?'SAME_DATE_TIME_UNSPECIFIED':'NOT_APPLICABLE',proposed_value:row.proposed_meeting_detail,rationale:'Root independently checked complete canonical continuation, collective wording, owner and same-date written confirmation.',reviewer_kind:'AGENT_WHOLE_VALUE_SOURCE_REVIEW',human_acceptance:false});
  const output=prepare({snapshot,source_bundle,prior_audit,review});assert.equal(output.application,false);assert.equal(output.timeline_event,false);assert.deepEqual(output.proposed_value.description,row.primary_evidence.quotation);
  if(opinion){assert.match(output.proposed_value.description,/subsequently confirmed in writing on the same date/);assert.match(output.proposed_value.description,/other than certain excluded shares/);assert.equal(output.written_confirmation_timing,'SAME_DATE_TIME_UNSPECIFIED');}
 }
});

test('changed current owner value and malformed original concept check refuse',()=>{
 const input=fixture();input.snapshot.revisions.push({...input.snapshot.revisions[1],revision_id:'revision:changed-meeting',prior_revision_id:'revision:meeting',proposed_value:{meeting_date:'May 22, 2021',meeting_label:'Different meeting'}});
 delete input.snapshot.analysis_snapshot_id;input.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',input.snapshot);
 input.prior_audit.base_analysis_snapshot_id=input.snapshot.analysis_snapshot_id;delete input.prior_audit.candidate_source_audit_id;input.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',input.prior_audit);
 assert.throws(()=>prepare(change(input,r=>{r.analysis_snapshot_id=input.snapshot.analysis_snapshot_id;r.prior_audit_id=input.prior_audit.candidate_source_audit_id;})),/COLLECTIVE_OWNER_REVISION_CHANGED/);
 const other=fixture();other.prior_audit.field_support_assessments[0].concept_fit_validation_errors=['INVALID'];delete other.prior_audit.candidate_source_audit_id;other.prior_audit.candidate_source_audit_id=contentId('candidate-source-audit',other.prior_audit);
 assert.throws(()=>prepare(change(other,r=>{r.prior_audit_id=other.prior_audit.candidate_source_audit_id;})));
});

test('actual collective application retains unrelated records and rejects a selected successor mismatch',{skip:!require('node:fs').existsSync('.extract-runs/kcs-may21-collective-selected-20261019/application.json')},async()=>{
 const fs=require('node:fs'),read=p=>JSON.parse(fs.readFileSync('.extract-runs/'+p));
 const config=read('kcs-may21-collective-selected-20261019/config.json'),selections=config.selections.map(r=>JSON.parse(fs.readFileSync(r.file))),source_review_ids=config.selections.map(r=>r.source_review_id);
 const prepared=await require('../scripts/experiments/prepare-draft-correction-source.cjs').prepareDraftCorrectionSource({...config,selections,source_review_ids});
 const after=prepared.application,before=read('kcs-sept2-activity-selected-20261019/application.json');
 assert.deepEqual(after,read('kcs-may21-collective-selected-20261019/application.json'));
 const changed=new Set(selections.slice(-2).map(s=>s.records[0].original_record_ref.record_id));
 assert.equal(after.fact_account.records.length,before.fact_account.records.length);
 for(const old of before.fact_account.records)if(!changed.has(old.record_ref.record_id)){
  const expected=structuredClone(old);expected.history_reference.source_account_id=after.fact_account.source_account_id;
  assert.deepEqual(after.fact_account.records.find(r=>r.record_ref.record_id===old.record_ref.record_id),expected);
 }
 assert.deepEqual(after.fact_account.held_records,before.fact_account.held_records);
 assert.equal(after.fact_account.records.filter(r=>['UNRESOLVED','CONFLICTING'].includes(r.checks.model.state)).length,39);
 const bad=structuredClone(selections);bad.at(-1).records[0].original_record_ref.selected_revision_id='revision:other-selected-successor';
 const {applyDraftCorrectionSelections}=require('../lib/server/draft-correction-selection');
 assert.throws(()=>applyDraftCorrectionSelections({base_input:prepared.base_input,selections:bad,source_review_ids}),/DRAFT_CORRECTION_SELECTION_CHANGED/);
});

test('actual collective details attach only to the existing May21 meeting',{skip:!require('node:fs').existsSync('.extract-runs/kcs-may21-collective-event-extension-20261019/extension.json')},()=>{
 const fs=require('node:fs'),read=p=>JSON.parse(fs.readFileSync('.extract-runs/'+p));
 const before=read('kcs-sept2-activity-event-extension-20261019/extension.json'),after=read('kcs-may21-collective-event-extension-20261019/extension.json');
 assert.equal(after.event_account.events.length,180);assert.deepEqual(after.new_event_ids,[]);assert.equal(after.changed_event_ids.length,1);
 const id=after.changed_event_ids[0];assert.equal(id,'occurrence:442336900892d64fca789684c269d8184a2e96109062fefa74f8a6a9aaf23fa1');
 const links=event=>{if(event.membership_links)event.membership_links=event.membership_links.map(({link_id,fact_account_id,...fields})=>fields);return event;};
 for(const event of before.event_account.events)if(event.event_id!==id){
  const {membership_id:oldMembership,...oldFields}=event;
  const {membership_id:newMembership,...newFields}=after.event_account.events.find(e=>e.event_id===event.event_id);
  assert.match(oldMembership,/^combined-event-membership:/);assert.match(newMembership,/^combined-event-membership:/);assert.deepEqual(links(newFields),links(oldFields));
 }
 const old=before.event_account.events.find(e=>e.event_id===id),next=after.event_account.events.find(e=>e.event_id===id);
 assert.deepEqual(next.anchor,old.anchor);assert.deepEqual(next.context,old.context);assert.equal(next.members.length,old.members.length+2);
 for(const member of old.members)assert(next.members.some(m=>JSON.stringify(m)===JSON.stringify(member)));
});
