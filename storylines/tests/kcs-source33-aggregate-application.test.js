'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const root=path.resolve(__dirname,'..'),read=file=>JSON.parse(fs.readFileSync(path.join(root,file)));
const basisFile='.extract-runs/kcs-march16-preview-20261019/basis.json';
test('actual four source33 activities preserve unrelated facts and all180event rows without aliases',{skip:!fs.existsSync(path.join(root,basisFile))},async()=>{
 const basis=read(basisFile),config=read('.extract-runs/kcs-march16-private-store-20261019/config.json');
 const storage=require('../lib/server/draft-correction-private-store').readDraftCorrectionPrivateStore({directory:basis.correction_selection_directory,expected_manifest_sha256:basis.correction_selection_storage_sha256});
 const prepared=await require('../scripts/experiments/prepare-draft-correction-source.cjs').prepareDraftCorrectionSource({product_directory:config.product_directory,selected_audit:config.selected_audit,selections:storage.selections,source_review_ids:storage.selections.map(s=>s.source_review_id)});
 assert.deepEqual(prepared.application.fact_account,basis.fact_account);
 const packet=read('.extract-runs/kcs-source33-aggregate-corrections-20261019-v2.json'),reviews=read('.extract-runs/kcs-source33-independent-root-review-20261019.json');
 const m=require('../lib/server/draft-correction-selection'),source_context={fact_account:basis.fact_account,canonical_bytes:prepared.base_input.canonical_bytes};
 const next=packet.corrections.map((correction,index)=>m.prepareDraftCorrectionSelection({snapshot:prepared.base_input.snapshot,correction,source_review:reviews.reviews[index].source_review,expected_review_id:reviews.reviews[index].source_review_id,source_context}));
 const input={base_input:prepared.base_input,selections:[...storage.selections,...next],source_review_ids:[...storage.selections,...next].map(s=>s.source_review_id)};
 const context=m.createDraftCorrectionContext(input),application=m.verifiedDraftCorrectionApplication(m.applyDraftCorrectionSelections(input).fact_account,context);
 const oldIds=new Set(packet.corrections.map(c=>c.candidate_id)),successors=application.fact_account.records.filter(r=>oldIds.has(r.draft_correction_lineage?.original_record_ref.record_id));assert.equal(successors.length,4);assert.equal(application.fact_account.records.length,basis.fact_account.records.length);
 for(const old of basis.fact_account.records.filter(r=>!oldIds.has(r.record_ref.record_id))){const current=application.fact_account.records.find(r=>r.record_ref.record_id===old.record_ref.record_id);for(const key of ['record_ref','record','selected_evidence_span_ids','checks'])assert.deepEqual(current[key],old[key]);}
 for(const row of successors){assert.equal(row.record_ref.concept_id,'process.aggregate_activity');assert.equal(row.record.value.reported_count,null);assert.equal(row.checks.human.state,'NOT_REVIEWED');assert.equal(row.record.value.related_event_references,undefined);}
 assert(!m.verifiedDraftCorrectionAliases(application.fact_account,context).some(a=>oldIds.has(a.original_record_id)));
 const previous=read('.extract-runs/kcs-march16-event-extension-20261019/extension.json');
 const priorBody={event_account:previous.event_account,event_draft:previous.event_draft,meeting_anchors:previous.meeting_anchors,membership_links:previous.membership_links,assessments:previous.assessments};
 const original_preparation={...priorBody,preparation_id:contentId('combined-reviewed-grouping-packet-preparation',priorBody)};
 const originalContext=m.createDraftCorrectionContext({base_input:prepared.base_input,selections:storage.selections,source_review_ids:storage.selections.map(s=>s.source_review_id)});
 const extension=require('../lib/server/extend-draft-correction-events').extendDraftCorrectionEvents({original_fact_account:basis.fact_account,original_source_account:basis.source_account,original_preparation,expected_preparation_id:original_preparation.preparation_id,original_draft_correction_input:originalContext,fact_account:application.fact_account,draft_correction_input:context,deferred_record_ids:successors.map(r=>r.record_ref.record_id)});
 assert.equal(extension.event_account.events.length,180);assert.deepEqual(extension.changed_event_ids,[]);assert.deepEqual(extension.new_event_ids,[]);
 assert.deepEqual(extension.event_draft.events,previous.event_draft.events);
 const sourceIndexBody={...basis.source_index,fact_account_id:application.fact_account.account_id};delete sourceIndexBody.source_index_id;
 const source_index={...sourceIndexBody,source_index_id:contentId('combined-lawyer-reading-source-index',sourceIndexBody)};
 const activityInput={fact_account:application.fact_account,event_account:extension.event_account,source_index,record_ids:successors.map(r=>r.record_ref.record_id),draft_correction_input:context};
 const activityRows=require('../lib/server/combined-standalone-activities').selectStandaloneActivities(activityInput);
 assert.equal(activityRows.length,4);for(const row of activityRows){assert.deepEqual(row.source_units,[33]);assert.equal(row.event_id,undefined);assert.equal(row.reported_count,null);}
 assert.throws(()=>require('../lib/server/combined-standalone-activities').selectStandaloneActivities({...activityInput,record_ids:[...oldIds]}));
 const source_units=prepared.base_input.snapshot.source_units.map((u,index)=>({...u,index}));
 const reference_limitations=require('../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations({snapshot:prepared.base_input.snapshot,fact_account:application.fact_account,source_units,canonical_bytes:prepared.base_input.canonical_bytes,draft_correction_input:context});
 const searchModule=require('../lib/server/combined-search');
 const index=searchModule.createCombinedSearchIndex({fact_account:application.fact_account,source_account:application.source_account,event_account:extension.event_account,reference_limitations,background_source:{snapshot:prepared.base_input.snapshot,canonical_bytes:prepared.base_input.canonical_bytes},draft_correction_input:context});
 for(const row of successors){const result=searchModule.searchCombinedAccount({index,expected_index_id:index.index_id,query:{text:null,concept_id:'process.aggregate_activity',party:null,date_from:null,date_to:null,limit:50,cursor:null}});assert(result.results.some(r=>JSON.stringify(r).includes(row.record_ref.record_id)));}
 storage.verify();
});
