'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {extendDraftCorrectionEvents:extend}=require('../lib/server/extend-draft-correction-events');
const {contentId}=require('../lib/storylines/phase0-analysis');
const root=path.resolve(__dirname,'..');
test('extension removes only exact verified structural repairs and keeps every other hold unchanged',()=>{
 const {assertExtensionHeldRecords:check}=require('../lib/server/extend-draft-correction-events');
 const held={record_ref:{record_id:'held'},checks:{structural:{state:'FAIL',issues:['EVIDENCE_MISSING']},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
 const other={record_ref:{record_id:'other'},checks:{structural:{state:'FAIL',issues:['OTHER']}}};
 const original=[held,other],app={fact_account:{records:[{draft_correction_lineage:{structural_hold_repair:true,original_record_ref:held.record_ref,original_checks:held.checks}}]}};
 const before=structuredClone({original,app});check(original,[other],app);assert.deepEqual({original,app},before);
 check(original,original,{fact_account:{records:[]}});
 for(const current of [[],original,[{...other,checks:{changed:true}}],[other,{record_ref:{record_id:'new'}}]])assert.throws(()=>check(original,current,app));
 const absent=structuredClone(app);delete absent.fact_account.records[0].draft_correction_lineage.structural_hold_repair;assert.throws(()=>check(original,[other],absent));
 const changed=structuredClone(app);changed.fact_account.records[0].draft_correction_lineage.original_checks.model.state='UNRESOLVED';assert.throws(()=>check(original,[other],changed));
 const duplicate=structuredClone(app);duplicate.fact_account.records.push(duplicate.fact_account.records[0]);assert.throws(()=>check(original,[other],duplicate));
});
test('attendance extension requires its explicit meeting reference, not attendee name or date',()=>{
 const {extensionMeetingReference:reference}=require('../lib/server/extend-draft-correction-events');
 const meeting_reference={kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',document_id:'document',source_unit_id:'unit',evidence_span_id:'evidence'};
 const input={concept_id:'meeting.attendance',value:{attendee_name:'Adviser',attendee_role:null,meeting_reference}};
 assert.deepEqual(reference(input),meeting_reference);
 const returned=reference(input);returned.document_id='changed';assert.equal(input.value.meeting_reference.document_id,'document');
 for(const value of [{attendee_name:'Adviser',meeting_date:'2020-10-06'},
  {...input.value,meeting_reference:{...meeting_reference,concept_id:'adviser.advice'}},
  {...input.value,meeting_reference:null}])assert.throws(()=>reference({...input,value}));
 assert.throws(()=>reference({concept_id:'adviser.opinion',value:{recipient:'Board',meeting_reference}}));
 assert.deepEqual(reference({concept_id:'adviser.advice',value:{meeting_reference}}),meeting_reference);
 assert.deepEqual(reference({concept_id:'negotiation.event',value:{related_event_references:[meeting_reference]}}),meeting_reference);
 assert.throws(()=>reference({concept_id:'adviser.advice',value:{advice_date:'May 8',recipient:'Board'}}));
 assert.throws(()=>reference({concept_id:'negotiation.event',value:{related_event_references:[meeting_reference,meeting_reference]}}));
});
async function fixture(){
 const read=p=>JSON.parse(fs.readFileSync(path.join(root,p)));
 const prior=read('.extract-runs/qts-corrected-generated-reading-20261019/basis.json');
 const application=read('.extract-runs/qts-selected-draft-corrections-20261019-v6/application.json');
 const load=require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext;
 const old=await load(prior),current=await load({fact_account:application.fact_account,source_account:application.source_account,
  correction_selection_directory:path.join(root,'.extract-runs/qts-selected-draft-corrections-20261019-v6')});
 const original_preparation=read('.extract-runs/qts-corrected-grouping-preparation-20261019-v3-execution/packet-10/reviewed-preparation.json');
 return {original_fact_account:prior.fact_account,original_source_account:prior.source_account,original_preparation,
  expected_preparation_id:original_preparation.preparation_id,original_draft_correction_input:old.basis.draft_correction_input,
  fact_account:application.fact_account,draft_correction_input:current.basis.draft_correction_input};
}
test('event extension refuses an unbound prior preparation before reading accounts',()=>{
 assert.throws(()=>extend({original_preparation:{preparation_id:'wrong'},expected_preparation_id:'expected'}));
});
test('event-level holds cannot be dropped by a link-only assessment rebind',()=>{
 for(const state of ['UNRESOLVED','CONFLICTING','SUPPORTED']){
  const body={membership_links:[],assessments:[{target_id:'event-membership:synthetic',state,assessment_id:'prior'}]};
  const preparation_id=contentId('combined-reviewed-grouping-packet-preparation',body);
  assert.throws(()=>extend({original_preparation:{...body,preparation_id},expected_preparation_id:preparation_id}),/UNMAPPED_ASSESSMENT/);
 }
});
test('actual QTS extension retains 106 events, adds the recovered bid and only extends the existing May 13 meeting',async t=>{
 if(!fs.existsSync(path.join(root,'.extract-runs/qts-selected-draft-corrections-20261019-v6/application.json')))
  return t.skip('Private QTS corrected account unavailable');
 const input=await fixture(),before=structuredClone(input.original_preparation),result=extend(input);
 assert.deepEqual(input.original_preparation,before);assert.equal(result.event_account.events.length,107);
 assert.equal(result.changed_event_ids.length,1);assert.equal(result.new_event_ids.length,1);assert.equal(result.provider_calls,0);
 const event=result.event_account.events.find(e=>e.event_id===result.changed_event_ids[0]);
 assert.equal(event.anchor.record_ref.record_id,'candidate:6b2d68006dc2529788526dc7fd8a05f7794611ea29c5ce1f81557edaddb35c3e');
 assert.equal(event.members.length,10);
 assert.equal(result.event_account.events.find(e=>e.event_id===result.new_event_ids[0]).anchor.record_ref.concept_id,'bid.proposal');
 assert.throws(()=>extend({...input,expected_preparation_id:'changed'}));
 const changed=structuredClone(input.original_preparation);changed.event_draft.events[0].claims.push({text:'Changed'});
 assert.throws(()=>extend({...input,original_preparation:changed}));
 const facts=structuredClone(input.fact_account);facts.records[0].record.value={changed:true};
  assert.throws(()=>extend({...input,fact_account:facts}));
 for(const state of ['UNRESOLVED','CONFLICTING']){
  const withEventHold=structuredClone(input.original_preparation);
  withEventHold.assessments.push({target_id:withEventHold.event_account.events[0].membership_id,state,assessment_id:'retained-event-hold'});
  delete withEventHold.preparation_id;withEventHold.preparation_id=contentId('combined-reviewed-grouping-packet-preparation',withEventHold);
  assert.throws(()=>extend({...input,original_preparation:withEventHold,expected_preparation_id:withEventHold.preparation_id}),/UNMAPPED_ASSESSMENT/);
 }
});
test('restored Taleo reported-only advice attaches once to its exact Jan19 meeting without changing other selections',async t=>{
 const directory=path.join(root,'.extract-runs/taleo-advice-attachment-inputs-20261019');
 if(!fs.existsSync(path.join(directory,'rebound.json')))return t.skip('Private Taleo checked restoration unavailable');
 const read=p=>JSON.parse(fs.readFileSync(p));
 const prior=read(path.join(directory,'attachment-basis.json')),rebound=read(path.join(directory,'rebound.json'));
 const selected=path.join(root,'.extract-runs/taleo-ambiguous-advice-selected-20261019'),application=read(path.join(selected,'application.json'));
 const load=require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext;
 const old=await load(prior),current=await load({source_account:application.source_account,fact_account:application.fact_account,correction_selection_directory:selected});
 const body={schema:'checked-rebound-event-preparation/1',event_account:rebound.event_account,event_draft:rebound.event_draft,meeting_anchors:rebound.meeting_anchors,membership_links:rebound.membership_links,assessments:rebound.assessments};
 const original_preparation={preparation_id:contentId('combined-reviewed-grouping-packet-preparation',body),...body};
 const input={original_fact_account:prior.fact_account,original_source_account:prior.source_account,original_preparation,expected_preparation_id:original_preparation.preparation_id,
  original_draft_correction_input:old.basis.draft_correction_input,fact_account:application.fact_account,draft_correction_input:current.basis.draft_correction_input};
 const before=structuredClone(prior),result=extend(input),id='occurrence:9af533a976a8dfd098815609dd9693b6e20a1e0001f3eab93f09e053bae7060f';
 assert.deepEqual(result.changed_event_ids,[id]);assert.deepEqual(result.new_event_ids,[]);assert.equal(result.event_account.events.length,61);assert.deepEqual(prior,before);
 for(const event of prior.event_account.events){const next=result.event_account.events.find(x=>x.event_id===event.event_id);assert(next);
  for(const key of ['anchor','context','claims'])assert.deepEqual(next[key],event[key]);
  if(event.event_id!==id)assert.deepEqual(next.members,event.members);else{assert.equal(next.members.length,event.members.length+1);for(const member of event.members)assert(next.members.some(x=>JSON.stringify(x)===JSON.stringify(member)));}
 }
 const restored=application.fact_account.records.find(x=>x.draft_correction_lineage?.structural_hold_repair);
 assert.equal(restored.record.value.substance_disclosure,'ADVICE_REPORTED_ONLY');assert.equal(restored.record.value.disclosed_substance,null);
 const forged=structuredClone(application.fact_account);forged.held_records.push(prior.fact_account.held_records[0]);
 delete forged.account_id;forged.account_id=contentId('combined-fact-account',forged);assert.throws(()=>extend({...input,fact_account:forged}),/ALIAS_ACCOUNT_CHANGED/);
});
module.exports={fixture};
