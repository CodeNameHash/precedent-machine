'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {applyReadingSummaryGroup:apply}=require('../lib/server/combined-reading-summary-group');
const file=path.join(__dirname,'../.extract-runs/taleo-reading-assembled-20261019/basis.json');
const correctedConfig=path.join(__dirname,'../.extract-runs/taleo-grouped-61-config-20261019.json');
test('saved corrected summary group rebuilds checked selection and never serialises its verification token',
  {skip:!fs.existsSync(correctedConfig)},async()=>{
    const config=JSON.parse(fs.readFileSync(correctedConfig));
    const directory=fs.mkdtempSync(path.join(__dirname,'../.extract-runs/summary-group-test-'));
    const destination=path.join(directory,'result');
    const result=await require('../scripts/experiments/apply-reading-summary-group.cjs').run({...config,destination});
    assert.equal(result.revision,'381f5166d1190a5c68324c2ddfc4a7bc4e029e94e66924910886457cea96de42');
    const basis=JSON.parse(fs.readFileSync(path.join(destination,'basis.json')));
    const reading=JSON.parse(fs.readFileSync(path.join(destination,'reading.json')));
    assert.equal(Object.hasOwn(basis,'draft_correction_input'),false);
    assert.equal(reading.draft.events.length,61);
    assert.equal(reading.viewSelections.timeline_groups.length,1);
    assert(basis.correction_selection_directory);
    await assert.rejects(require('../scripts/experiments/apply-reading-summary-group.cjs').run({...config,destination}));
  });
function portable(){
  const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
  const seal=(kind,body,key)=>({...body,[key]:contentId(kind,body)});
  const rows=[0,1].map(n=>{
    const record_ref={record_id:contentId('candidate',{n}),selected_revision_id:contentId('revision',{n}),
      occurrence_id:contentId('occurrence',{n}),concept_id:'contact.event',record_kind:'DRAFT_PROPOSAL'};
    return {record_ref,record:{...record_ref,evidence_span_ids:[contentId('evidence-span',{n})],value:{contact_date:'2025-01-01',actors:['Company'],subject:'Discussion '+n}},
      selected_evidence_span_ids:[contentId('evidence-span',{n})],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
  });
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',record_count:2,occurrence_count:2,
    read_scope:{analysis_run_id:contentId('analysis-run',{})},analysis_snapshot_id:contentId('analysis-snapshot',{}),
    dated_occurrences:rows.map(row=>({occurrence_id:row.record_ref.occurrence_id,date:'2025-01-01',
      timing:{state:'EXACT_DATE',label:'2025-01-01',sort_key:'2025-01-01'},records:[row.record]})),uncertain_occurrences:[]};
  const evidence=rows.map((row,n)=>({evidence_span_id:row.selected_evidence_span_ids[0],source_unit_id:contentId('source-unit',{n}),
    document_id:'document:test',start_byte:n*20,end_byte:n*20+10,quotation:'Evidence '+n}));
  const fact_account=seal('combined-fact-account',{schema:'storylines-combined-fact-account/1.0.0',
    source_account_id:contentId('ordinary-chronological-account',source_account),source_binding:{analysis_snapshot_id:source_account.analysis_snapshot_id,background_range:{source_unit_ids:evidence.map(row=>row.source_unit_id)}},
    records:rows,held_records:[],evidence_catalog:evidence,coverage:{source_examination:'NOT_ESTABLISHED'}},'account_id');
  const refs=rows.map(row=>({record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids}));
  const event_account=createCombinedEventAccount({source_account,fact_account,event_draft:{fact_account_id:fact_account.account_id,
    events:refs.map((ref,n)=>({anchor:ref,members:[],context:[],claims:[{text:'Discussion '+n,references:[ref]}]}))}});
  const source_index=seal('combined-lawyer-reading-source-index',{schema:'storylines-combined-lawyer-reading-source-index/1.0.0',
    fact_account_id:fact_account.account_id,source_units:evidence.map((row,index)=>({index,source_unit_id:row.source_unit_id})),
    evidence:evidence.map((row,index)=>({index,source_unit_id:row.source_unit_id,evidence_span_id:row.evidence_span_id}))},'source_index_id');
  const layout=seal('combined-lawyer-reading-layout',{schema:'storylines-combined-lawyer-reading-layout/1.0.0',fact_account_id:fact_account.account_id,
    event_account_id:event_account.event_account_id,source_index_id:source_index.source_index_id,
    events:event_account.events.map(event=>({event_id:event.event_id,kind:'EVENT',title_record_id:event.anchor.record_ref.record_id,
      title_claim_id:event.claims[0].claim_id,identity_record_ids:[],claims:[{claim_id:event.claims[0].claim_id,detail_section:'discussion',card_role:'EVENT_POINT',term_label:null}],relationships:[]})),
    views:{process:[],documents:[],advisers:[]}},'layout_id');
  const basis={source_account,fact_account,event_account,source_index,layout};
  const body={schema:'combined-reading-summary-group-review/1',parent_revision:createCombinedLawyerReadingDraft(basis).revision,
    reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,event_ids:event_account.events.map(row=>row.event_id),
    anchor_refs:refs.map(row=>row.record_ref),evidence:evidence.map((row,n)=>({record_id:rows[n].record_ref.record_id,
      evidence_span_id:row.evidence_span_id,source_unit_id:row.source_unit_id,quotation:row.quotation})),
    rationale:'Interface fixture only.',title:'Discussions',summary:'Two related discussions.',date_label:'January 1, 2025'};
  const review={...body,review_id:contentId('combined-reading-summary-group-review',body)};
  return {basis,review,expected_review_id:review.review_id};
}
test('portable summary group preserves source facts and event ownership',()=>{
  const original=portable(),before=JSON.stringify(original),result=apply(original);
  assert.equal(result.reading.viewSelections.timeline_groups.length,1);
  assert.deepEqual(result.basis.fact_account,original.basis.fact_account);
  assert.equal(result.reading.draft.events.length,2);
  assert.equal(JSON.stringify(original),before);
});
test('changed context does not inherit approval, unrelated checks remain',()=>{
  const value=portable(),{createCombinedEventAccount}=require('../lib/server/combined-event-account');
  const {basis}=value;
  const assessments=basis.event_account.events.flatMap(event=>[event.membership_id,...event.claims.map(row=>row.claim_id)]
    .map(target_id=>({target_id,state:'SUPPORTED',assessment_id:'test-review'})));
  basis.event_account=createCombinedEventAccount({...basis,event_draft:{fact_account_id:basis.fact_account.account_id,
    events:basis.event_account.events.map(event=>({anchor:event.anchor,members:[],context:[],claims:event.claims.map(row=>({text:row.text,references:row.references}))}))},assessments});
  basis.layout.event_account_id=basis.event_account.event_account_id;delete basis.layout.layout_id;
  basis.layout.layout_id=contentId('combined-lawyer-reading-layout',basis.layout);
  value.review.parent_revision=createCombinedLawyerReadingDraft(basis).revision;delete value.review.review_id;
  value.review.review_id=contentId('combined-reading-summary-group-review',value.review);value.expected_review_id=value.review.review_id;
  const result=apply(value);
  assert.equal(result.basis.event_account.events[0].membership_checks.model.state,'NOT_CHECKED');
  assert.equal(result.basis.event_account.events[0].claims[0].checks.model.state,'NOT_CHECKED');
  assert.deepEqual(result.basis.event_account.events[1],basis.event_account.events[1]);
});
test('portable group rejects a held source record',()=>{
  const value=portable();value.basis.fact_account.records[0].checks.model.state='UNRESOLVED';
  assert.throws(()=>apply(value));
});
function input(){
  const basis=JSON.parse(fs.readFileSync(file));
  const ids=['536042a5d639cc15dad4d8087367e063b27f5c543ff7d5180e148fa4f6674934',
    '088052cb96fc1d6a26aaa161c14a6816600a01d2118b50675ac0ee805e27ea43',
    '7bd1c4e22401012ec5d0cf145f377a26ec3a9dc669014ab434c29ea0c01d1939'].map(id=>'candidate:'+id);
  const events=ids.map(id=>basis.event_account.events.find(row=>row.anchor.record_ref.record_id===id));
  const body={schema:'combined-reading-summary-group-review/1',parent_revision:createCombinedLawyerReadingDraft(basis).revision,
    reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,
    event_ids:events.map(row=>row.event_id),anchor_refs:events.map(row=>row.anchor.record_ref),
    evidence:events.map(row=>{const id=row.anchor.record_ref.record_id,span=basis.fact_account.evidence_catalog.find(item=>row.anchor.evidence_span_ids.includes(item.evidence_span_id)&&/In early March|After that discussion/.test(item.quotation));
      return {record_id:id,evidence_span_id:span.evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation};}),
    rationale:'The source says the Board discussed Party A’s proposal and then authorised both continued discussions and outreach. Group for reading only; do not infer a formal meeting or completed outreach.',
    title:'Taleo board authorises continued discussions and wider outreach',date_label:'Early March 2011',
    summary:'After discussing Party A’s proposal and strategic alternatives, the Board authorised management to continue discussions with Party A and Qatalyst Partners to contact five other companies, including Oracle.'};
  const review={...body,review_id:contentId('combined-reading-summary-group-review',body)};
  return {basis,review,expected_review_id:review.review_id};
}
test('source-reviewed summary group retains all event records and source links',{skip:!fs.existsSync(file)},()=>{
  const original=input(),before=JSON.stringify(original),result=apply(original);
  assert.equal(result.reading.draft.events.length,60);
  assert.equal(result.reading.viewSelections.timeline_groups.length,1);
  assert.equal(result.reading.viewSelections.timeline_groups[0].event_ids.length,3);
  assert.deepEqual(result.basis.fact_account,original.basis.fact_account);
  assert.equal(result.receipt.changed_event_ownership,0);
  assert.equal(JSON.stringify(original),before);
});
test('summary group refuses stale anchors, changed quotations, review pins and duplicate events',{skip:!fs.existsSync(file)},()=>{
  for(const mutate of [x=>x.review.anchor_refs[0].selected_revision_id='wrong',
    x=>x.review.evidence[0].quotation='invented',x=>x.expected_review_id='wrong',
    x=>x.review.event_ids[1]=x.review.event_ids[0]]){
    const value=input();mutate(value);
    if(value.expected_review_id!=='wrong'){
      delete value.review.review_id;value.review.review_id=contentId('combined-reading-summary-group-review',value.review);
      value.expected_review_id=value.review.review_id;
    }
    assert.throws(()=>apply(value));
  }
});
module.exports={input};
