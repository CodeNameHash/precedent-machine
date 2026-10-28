'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {assertIsolatedCorrectionScope:scope,rebindIsolatedAnchorCorrections:rebind}=require('../lib/server/isolated-anchor-correction-rebind');
function fixture(){
 const old={record_id:'candidate:one',concept_id:'process.signing',occurrence_id:'occurrence:one',selected_revision_id:'revision:old'};
 const original={conditions:[],related_event_references:[]},value={conditions:['Conditional standstill'],related_event_references:[]};
 return {preparation:{event_draft:{events:[{anchor:{record_ref:old,evidence_span_ids:['evidence:one']},members:[],context:[],claims:[]}]},membership_links:[],meeting_anchors:{anchors:[]}},
 replacements:[{record_ref:{...old,record_id:'corrected:one',selected_revision_id:'revision:new'},record:{value},draft_correction_lineage:{original_record_ref:old,original_value:original,selection_id:'selection:one',meeting_owner:null}}],
 selections:[{selection_id:'selection:one',records:[{original_record_ref:old,target_profile:{concepts:{'process.signing':{value_schema:{conditions:{type:'string_array'},related_event_references:{type:'reference_array'}}}}}}],
 correction:{version:'ordered-candidate-source-repair/1.0.0',operations:[{operation:{candidate_id:old.record_id,status:'CHECKED_CHANGE',field:'conditions',expected_value:[],replacement_value:value.conditions}}]}}]};
}
test('isolated non-reference correction has one exact unchanged event identity',()=>{const f=fixture(),before=structuredClone(f);
 assert.equal(scope(f).size,1);assert.deepEqual(f,before);});
test('checked additive contact conditions retain the existing isolated contact only',()=>{
 const make=()=>{const f=fixture(),r=f.replacements[0],s=f.selections[0],old=r.draft_correction_lineage.original_record_ref;
 old.concept_id=r.record_ref.concept_id='contact.event';s.records[0].target_profile.concepts['contact.event']=s.records[0].target_profile.concepts['process.signing'];
 s.correction={version:'source-reviewed-contact-conditions-correction/1',candidate_id:old.record_id,prior_revision_id:old.selected_revision_id,original_value:structuredClone(r.draft_correction_lineage.original_value),proposed_value:structuredClone(r.record.value),source_review:{added_condition:r.record.value.conditions[0]}};return f;};
 assert.equal(scope(make()).size,1);
 for(const mutate of [f=>{f.selections[0].correction.prior_revision_id='stale';},f=>{f.selections[0].correction.candidate_id='other';},f=>{f.selections[0].correction.source_review.added_condition='Changed';},f=>{f.replacements[0].record.value.related_event_references=[{kind:'CANDIDATE'}];f.selections[0].correction.proposed_value=structuredClone(f.replacements[0].record.value);},f=>{f.preparation.event_draft.events[0].context.push({record_ref:{record_id:'other'}});},f=>{f.selections[0].correction.version='unverified';}]){const f=make();mutate(f);assert.throws(()=>scope(f));}
});
test('scope refuses members, context, links, reference changes and unrecorded fields',()=>{
 for(const change of [f=>f.preparation.event_draft.events[0].members.push({record_ref:{record_id:'other'}}),
  f=>f.preparation.event_draft.events[0].context.push({record_ref:{record_id:'other'}}),
  f=>f.preparation.membership_links.push({anchor:{record_ref:{record_id:'candidate:one'}},member:{record_ref:{record_id:'other'}}}),
  f=>f.replacements[0].record.value.related_event_references.push({kind:'CANDIDATE'}),
  f=>{f.selections[0].correction.operations[0].operation.field='related_event_references';},
  f=>f.replacements[0].record_ref.occurrence_id='other',
  f=>f.preparation.event_draft.events[0].claims.push({text:'Existing claim'}),
  f=>f.preparation.event_draft.events.push({anchor:{record_ref:{record_id:'other'}},members:[],context:[{record_ref:{record_id:'candidate:one'}}],claims:[]})]){
   const f=fixture();change(f);assert.throws(()=>scope(f));
 }
});
test('untrusted or changed predecessor refuses before correction reuse',()=>{assert.throws(()=>rebind({original_preparation:{preparation_id:'untrusted'}}));});
test('incremental scope preserves every previous correction exactly and refuses a different base',()=>{
 const {assertPreservedPriorSelections:check}=require('../lib/server/isolated-anchor-correction-rebind');
 const previous={original_fact_account_id:'base',selections:[{selection_id:'first',records:[{value:'original',checks:{human:'NOT_REVIEWED'}}]}]};
 const applied={original_fact_account_id:'base',selections:[...structuredClone(previous.selections),{selection_id:'new'}]};
 check(previous,applied);
 for(const mutate of [x=>{x.original_fact_account_id='foreign';},x=>{x.selections.shift();},x=>{x.selections[0].records[0].value='changed';},x=>{x.selections[0].records[0].checks.human='ACCEPTED';}]){
  const changed=structuredClone(applied);mutate(changed);assert.throws(()=>check(previous,changed));
 }
});
test('actual Inphi correction preserves 99 events and all negative checks, changing only two anchors',async t=>{
 const root=path.resolve(__dirname,'../.extract-runs'),dir=path.join(root,'inphi-corrections-selected-20261019');
 if(!fs.existsSync(path.join(dir,'application.json')))return t.skip('Private Inphi fixture unavailable');
 const read=p=>JSON.parse(fs.readFileSync(p)),config=read(path.join(dir,'config.json')),selections=read(path.join(dir,'selections.json'));
 const ids=config.selections.map(s=>s.source_review_id);
 const prepared=await require('../scripts/experiments/prepare-draft-correction-source.cjs').prepareDraftCorrectionSource({product_directory:config.product_directory,
  selected_audit:config.selected_audit,selections,source_review_ids:ids});
 const context=require('../lib/server/draft-correction-selection').createDraftCorrectionContext({base_input:prepared.base_input,selections,source_review_ids:ids});
 const basis=read(path.join(root,'inphi-audited-grouping-preparation-20261019-v2/basis.json'));
 const prior=read(path.join(root,'inphi-audited-grouping-preparation-20261019-v2/packets/combined-event-grouping-request:0c84fbe0e51adb170061e9a0e41e6538f2e772f6ce8bf09e63b9dc31ef974914/reviewed-preparation.json'));
 const input={original_fact_account:basis.fact_account,original_source_account:basis.source_account,original_preparation:prior,
 expected_preparation_id:prior.preparation_id,fact_account:prepared.application.fact_account,draft_correction_input:context};
 const before=JSON.stringify(prior),result=rebind(input);
 assert.equal(result.event_account.events.length,99);assert.equal(result.changed_event_ids.length,2);assert.equal(JSON.stringify(prior),before);
 assert.equal(result.receipt.provider_calls,0);assert.equal(result.receipt.fact_acceptance,false);
 for(const event of result.event_account.events.filter(e=>result.changed_event_ids.includes(e.event_id)))assert.equal(event.membership_checks.model.state,'NOT_CHECKED');
 assert.throws(()=>rebind({...input,draft_correction_input:{}}));
 assert.throws(()=>rebind({...input,expected_preparation_id:'stale'}));
});
