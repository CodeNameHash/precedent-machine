'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture,seal}=require('./helpers/combined-semantic-review-fixture');
const {buildPreparation,savePreparation,loadSavedPreparation,queryReport}=require('../scripts/experiments/prepare-metsera-combined-search.cjs');
function input() {
  const f=fixture();
  f.fact_account.evidence_catalog=f.fact_account.records.map((row,i)=>{
    const unit=f.snapshot.source_units[i?1:0];return {...unit,evidence_span_id:row.selected_evidence_span_ids[0],
      quotation:f.canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString('utf8')};
  });
  f.fact_account=seal('combined-fact-account',f.fact_account,'account_id');
  const fact=f.fact_account.records[2],selection={record_ref:fact.record_ref,evidence_span_ids:fact.selected_evidence_span_ids};
  const event={event_id:fact.record_ref.occurrence_id,anchor:selection,members:[selection],context:[]};
  event.membership_id=contentId('combined-event-membership',{fact_account_id:f.fact_account.account_id,...event});
  event.membership_checks={structural:'PASS',model:{state:'NOT_CHECKED'}};
  event.claims=[];event.presentation={membership:{state:'DRAFT'}};
  f.event_account=seal('combined-event-account',{fact_account_id:f.fact_account.account_id,events:[event]},'event_account_id');
  return f;
}
test('preparation binds exact shared accounts and recorded assessments without changing originals',()=>{
  const f=input(),before=JSON.stringify(f),result=buildPreparation(f);
  assert.equal(JSON.stringify(f),before);
  assert.equal(result.preparation.basis.fact_account_id,f.fact_account.account_id);
  assert.equal(result.preparation.basis.event_account_id,f.event_account.event_account_id);
  assert.equal(result.preparation.basis.source_account_id,f.fact_account.source_account_id);
  assert.equal(result.preparation.provider_calls,0);assert.equal(result.preparation.fact_acceptance,false);
  assert.equal(result.preparation.raw_background_search.state,'AVAILABLE');
  assert.equal(result.preparation.raw_background_search.passage_count,2);
  assert.equal(result.index.records.length,2);assert.equal(result.semantic_review.assessments.length,3);
  assert.equal(queryReport(result.index).find(row=>row.name==='false-deal-jump').hits.length,0);
  assert.deepEqual(buildPreparation(f),result);
});
test('save writes a separate immutable version and recognises only byte-identical existing content',t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'combined-search-save-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const prepared=buildPreparation(input()),first=savePreparation(prepared,folder);
  assert.equal(first.created,true);assert.equal(savePreparation(prepared,folder).created,false);
  assert.deepEqual(fs.readdirSync(first.directory).sort(),['preparation.json','search-index.json','semantic-review.json']);
  const saved=JSON.parse(fs.readFileSync(path.join(first.directory,'search-index.json'),'utf8'));
  assert.equal(saved.index_id,prepared.index.index_id);
  assert.deepEqual(loadSavedPreparation({directory:folder,preparation_id:prepared.preparation.preparation_id}),prepared);
  fs.writeFileSync(path.join(first.directory,'search-index.json'),'corrupt');
  assert.throws(()=>savePreparation(prepared,folder),/SAVED_VERSION_CONFLICT/);
  assert.equal(fs.readFileSync(path.join(first.directory,'search-index.json'),'utf8'),'corrupt');
  assert.throws(()=>loadSavedPreparation({directory:folder,preparation_id:prepared.preparation.preparation_id}));
});
test('changed account data and incomplete prior saves cannot silently replace a version',t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'combined-search-conflict-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const prepared=buildPreparation(input()),changed=structuredClone(prepared);
  changed.index.records[0].value.adviser='Someone else';
  assert.throws(()=>savePreparation(changed,folder),/PREPARATION_INVALID/);
  const version=prepared.preparation.preparation_id.split(':')[1];fs.mkdirSync(path.join(folder,version));
  assert.throws(()=>savePreparation(prepared,folder),/SAVED_VERSION_CONFLICT/);
  assert.deepEqual(fs.readdirSync(path.join(folder,version)),[]);
});
