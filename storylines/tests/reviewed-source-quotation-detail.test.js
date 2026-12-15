'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {applyReviewedSourceQuotationDetail:apply}=require('../lib/server/reviewed-source-quotation-detail');
test('portable quotation extension preserves existing cards and checks and refuses wrong owner or changed quote',()=>{
 const {fixture,seal,clone,id}=require('./helpers/combined-event-detail-fixture');
 const original=fixture(),rows=original.fact_account.records.slice(0,2);
 for(const [i,row]of rows.entries()){
  row.record_ref.concept_id='meeting.occurrence';row.record={...row.record_ref,evidence_span_ids:clone(row.selected_evidence_span_ids),value:{meeting_date:'2025-09-08',meeting_label:i?'Other meeting':'Board meeting'}};
  row.history_reference={source_account_id:null,record_ref:clone(row.record_ref),has_later_revisions:false};
 }
 original.source_account.dated_occurrences=rows.map(row=>({occurrence_id:row.record_ref.occurrence_id,timing:{state:'EXACT_DATE',label:'2025-09-08',sort_key:'2025-09-08'},records:[clone(row.record)]}));
 Object.assign(original.source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),record_count:2,occurrence_count:2});
 original.fact_account.records=rows;original.fact_account.source_account_id=contentId('ordinary-chronological-account',original.source_account);
 original.fact_account.source_binding.analysis_snapshot_id=original.source_account.analysis_snapshot_id;
 rows.forEach(r=>r.history_reference.source_account_id=original.fact_account.source_account_id);
 original.fact_account.evidence_catalog=original.fact_account.evidence_catalog.slice(0,2).map(e=>({...e,document_id:'1'.repeat(64)}));
 original.fact_account.source_binding.background_range.source_unit_ids=original.fact_account.source_binding.background_range.source_unit_ids.slice(0,2);
 original.fact_account=seal('combined-fact-account',original.fact_account,'account_id');
 const ref=row=>({record_ref:clone(row.record_ref),evidence_span_ids:clone(row.selected_evidence_span_ids)});
 original.meeting_anchors={schema:'storylines-reading-meeting-anchors/1.2.0',ordinary_chronological_account_id:original.fact_account.source_account_id,analysis_snapshot_id:id('analysis-snapshot',1),anchors:[],source_links:[]};
 const draft={fact_account_id:original.fact_account.account_id,events:rows.map((r,i)=>({anchor:ref(r),members:[],context:[],claims:[{text:i?'Other discussion.':'Existing discussion.',references:[ref(r)]}]}))};
 original.event_account=require('../lib/server/combined-event-account').createCombinedEventAccount({...original,event_draft:draft});
 original.source_index=seal('combined-lawyer-reading-source-index',{...original.source_index,fact_account_id:original.fact_account.account_id,source_units:original.source_index.source_units.slice(0,2),evidence:original.source_index.evidence.slice(0,2)},'source_index_id');
 original.layout=seal('combined-lawyer-reading-layout',{...original.layout,fact_account_id:original.fact_account.account_id,event_account_id:original.event_account.event_account_id,source_index_id:original.source_index.source_index_id,events:original.event_account.events.map(e=>({event_id:e.event_id,kind:'EVENT',title_record_id:e.anchor.record_ref.record_id,title_claim_id:e.claims[0].claim_id,identity_record_ids:[],claims:[{claim_id:e.claims[0].claim_id,detail_section:'discussion',card_role:'EVENT_POINT',term_label:null}],relationships:[]}))},'layout_id');
 const current={source_account:clone(original.source_account),fact_account:clone(original.fact_account),draft_correction_input:{portable_fixture:true}};
 const added=clone(rows[0]);added.record_ref={...added.record_ref,record_id:id('draft-correction-record',8),selected_revision_id:id('revision',8),occurrence_id:id('occurrence',8),concept_id:'process.material_event'};
 const quotation='The Board received an update.';added.record={...added.record_ref,value:{event_date:'2025-09-08',description:quotation,occurrence_scope:'MEETING_DETAIL',conditions:[],related_event_references:[],proposal_response_category:null,proposal_response_stated_reason:null,meeting_reference:{kind:'CANDIDATE',candidate_id:rows[0].record_ref.record_id,concept_id:'meeting.occurrence',evidence_span_id:rows[0].selected_evidence_span_ids[0]}}};
 added.selected_evidence_span_ids=[id('evidence-span',8)];added.draft_correction_lineage={selection_id:'fixture-selection',addition:true};
 added.record.evidence_span_ids=clone(added.selected_evidence_span_ids);
 current.source_account.dated_occurrences.push({occurrence_id:added.record_ref.occurrence_id,timing:{state:'EXACT_DATE',label:'2025-09-08',sort_key:'2025-09-08'},records:[clone(added.record)]});current.source_account.record_count=3;current.source_account.occurrence_count=3;
 current.fact_account.source_account_id=contentId('ordinary-chronological-account',current.source_account);
 current.fact_account.records.push(added);current.fact_account.records.forEach(r=>r.history_reference.source_account_id=current.fact_account.source_account_id);current.fact_account.evidence_catalog.push({...clone(original.fact_account.evidence_catalog[0]),evidence_span_id:id('evidence-span',8),quotation});current.fact_account=seal('combined-fact-account',current.fact_account,'account_id');
 const body={schema:'reviewed-source-quotation-detail/1',parent_revision:require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(original).revision,fact_account_id:current.fact_account.account_id,event_id:rows[0].record_ref.occurrence_id,record_id:added.record_ref.record_id,evidence_span_id:id('evidence-span',8),quotation,reviewer_kind:'AGENT_SOURCE_REVIEW',human_acceptance:false};
 // Source selection has its own portable tests. This fixture isolates that boundary only.
 const selection=require('../lib/server/draft-correction-selection'),priorAliases=selection.verifiedDraftCorrectionAliases;
 const Module=require('node:module'),filename=require.resolve('../lib/server/reviewed-source-quotation-detail'),isolated=new Module(filename,module);isolated.filename=filename;isolated.paths=module.paths;
 isolated.require=name=>name==='./draft-correction-selection'?{verifiedDraftCorrectionApplication:()=>({selections:[{selection_id:'fixture-selection',correction:{recorded_same_source_derivation:{}}}]})}:require(require.resolve(name,{paths:[path.dirname(filename)]}));
 isolated._compile(fs.readFileSync(filename,'utf8'),filename);selection.verifiedDraftCorrectionAliases=()=>[];
 try{
  const run=body=>{const review={...body,review_id:contentId('reviewed-source-quotation-detail',body)};return isolated.exports.applyReviewedSourceQuotationDetail({original_basis:original,current_basis:current,review,expected_review_id:review.review_id});};
  const before=clone(original),result=run(body);assert.deepEqual(original,before);assert.equal(result.reading.draft.events.length,2);assert.equal(result.basis.event_account.events[0].claims.at(-1).checks.human,'NOT_REVIEWED');assert.equal(result.basis.event_account.events[0].claims.at(-1).checks.model.state,'NOT_CHECKED');
  assert.throws(()=>run({...body,event_id:rows[1].record_ref.occurrence_id}));assert.throws(()=>run({...body,quotation:'The Board approved the terms.'}));
 }finally{selection.verifiedDraftCorrectionAliases=priorAliases;}
});
test('exact source quotation extends only its existing QTS discussion and preserves all cards and prior claims',{skip:!fs.existsSync(path.join(__dirname,'../.extract-runs/qts-june6-detail-selected-20261019-v2/source/application.json'))},async()=>{
 const root=path.resolve(__dirname,'..'),read=p=>JSON.parse(fs.readFileSync(path.join(root,p))),old=read('.extract-runs/qts-may14-restored-preview-20261019/basis.json'),selection_directory=path.join(root,'.extract-runs/qts-june6-detail-selected-20261019-v2/source'),application=read('.extract-runs/qts-june6-detail-selected-20261019-v2/source/application.json');
 const load=require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext;
 const prior=await load(old),current=await load({source_account:application.source_account,fact_account:application.fact_account,correction_selection_directory:selection_directory});
 const row=application.fact_account.records.find(r=>!old.fact_account.records.some(o=>o.record_ref.record_id===r.record_ref.record_id));assert(row);
 const quote=row.record.value.description,proof=application.fact_account.evidence_catalog.find(e=>row.selected_evidence_span_ids.includes(e.evidence_span_id)&&e.quotation===quote);assert(proof);
 const body={schema:'reviewed-source-quotation-detail/1',parent_revision:require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(prior.basis).revision,fact_account_id:application.fact_account.account_id,event_id:'occurrence:4071eb867caf43a628d54e06d06081030a91ad65e190b7f5fe229e04297e6ac6',record_id:row.record_ref.record_id,evidence_span_id:proof.evidence_span_id,quotation:quote,reviewer_kind:'AGENT_SOURCE_REVIEW',human_acceptance:false};
 const review={review_id:contentId('reviewed-source-quotation-detail',body),...body},input={original_basis:prior.basis,current_basis:current.basis,review,expected_review_id:review.review_id};
 const result=apply(input);assert.equal(result.reading.draft.events.length,107);assert.equal(result.receipt.added_timeline_events,0);assert.equal(result.receipt.model_generated_text,false);assert.equal(result.reading.draft.events.find(e=>e.id===body.event_id).detail.discussion.at(-1).text,quote);
 for(const mutate of [r=>r.event_id='occurrence:9acbdb3693fb719368424aafbbf9417a7c531c9c92630ead76df8dbc6f8a8a40',r=>r.quotation='The Board agreed the terms.',r=>r.evidence_span_id='evidence-span:foreign',r=>r.parent_revision='stale']){const changed={...body};mutate(changed);const review={review_id:contentId('reviewed-source-quotation-detail',changed),...changed};assert.throws(()=>apply({...input,review,expected_review_id:review.review_id}));}
 prior.verify();current.verify();
});
