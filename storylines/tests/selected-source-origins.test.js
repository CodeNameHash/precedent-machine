'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {selectedSourceOrigins}=require('../lib/server/selected-source-origins');
const {contentId}=require('../lib/storylines/phase0-analysis');
const base=path.resolve(__dirname,'../.extract-runs');
test('source origins require the exact snapshot, selected revision and primary evidence',()=>{
  const primary={evidence_span_id:'primary',document_id:'document',source_unit_id:'later',start_byte:20,end_byte:25,quotation:'Event'};
  const candidate={candidate_id:'candidate',concept_id:'process.material_event',document_id:'document',source_unit_id:'later',
    producer_model_run_id:'run',value:{description:'Event'},evidence:primary};
  const revision={revision_id:'revision',candidate_id:'candidate',occurrence_id:'occurrence',producer_model_run_id:'run',proposed_value:candidate.value};
  const body={candidates:[candidate],revisions:[revision]};
  const snapshot={...body,analysis_snapshot_id:contentId('analysis-snapshot',body)};
  const ref={record_kind:'DRAFT_PROPOSAL',record_id:'candidate',selected_revision_id:'revision',occurrence_id:'occurrence',concept_id:candidate.concept_id};
  const factsBody={source_binding:{analysis_snapshot_id:snapshot.analysis_snapshot_id,background_range:{source_unit_ids:['earlier','later']}},
    records:[{record_ref:ref,record:{value:candidate.value},selected_evidence_span_ids:['earlier','primary']}],evidence_catalog:[primary]};
  const facts={...factsBody,account_id:contentId('combined-fact-account',factsBody)};
  assert.equal(selectedSourceOrigins({snapshot,fact_account:facts}).rows[0].source_index,1);
  const changed=structuredClone(factsBody);changed.evidence_catalog[0].quotation='Different';
  assert.throws(()=>selectedSourceOrigins({snapshot,fact_account:{...changed,account_id:contentId('combined-fact-account',changed)}}),/BINDING_INVALID/);
  assert.throws(()=>selectedSourceOrigins({snapshot:{...snapshot,analysis_snapshot_id:'stale'},fact_account:facts}),/BINDING_INVALID/);
});
test('primary source position does not move to earlier linked proposal evidence',{
  skip:!fs.existsSync(path.join(base,'taleo-reading-prepared-20261019/preparation.json'))
},()=>{
  const read=file=>JSON.parse(fs.readFileSync(path.join(base,file)));
  const snapshot=read('taleo-grouping-prepared-20261019-v2/basis.json').snapshot;
  const facts=read('taleo-reading-prepared-20261019/preparation.json').fact_account;
  const before=JSON.stringify({snapshot,facts});
  const result=selectedSourceOrigins({snapshot,fact_account:facts});
  const origin=result.rows.find(row=>row.record_ref.record_id.startsWith('candidate:7d4b9'));
  assert.equal(origin.source_index,8);
  const selected=facts.records.find(row=>row.record_ref.record_id===origin.record_ref.record_id);
  const earliest=Math.min(...selected.selected_evidence_span_ids.map(id=>facts.evidence_catalog.find(row=>row.evidence_span_id===id).start_byte));
  assert(earliest<origin.start_byte);
  assert.equal(result.fact_acceptance,false);
  assert.equal(JSON.stringify({snapshot,facts}),before);
  const bad=structuredClone(snapshot);bad.candidates[0].source_unit_id='wrong';
  assert.throws(()=>selectedSourceOrigins({snapshot:bad,fact_account:facts}),/BINDING_INVALID/);
  const changed=structuredClone(facts);
  changed.records.find(row=>row.record_ref.record_id===origin.record_ref.record_id).record.value.description='Changed selected meaning';
  const {account_id,...body}=changed;changed.account_id=contentId('combined-fact-account',body);
  const unresolved=selectedSourceOrigins({snapshot,fact_account:changed});
  assert(!unresolved.rows.some(row=>row.record_ref.record_id===origin.record_ref.record_id));
  assert(unresolved.unresolved.some(row=>row.record_ref.record_id===origin.record_ref.record_id));
});
