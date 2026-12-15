'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {rebind}=require('../scripts/experiments/rebind-metsera-reading-support.cjs');
const {loadLawyerReadingPreview}=require('../lib/server/lawyer-reading-preview');
const {loadLocalCombinedSearch,runLocalSearch,previewLink}=require('../lib/server/combined-reading-search');
const {draftNoteKey}=require('../components/storylines/DraftNoteEditor');

const root=path.resolve(__dirname,'..');
const folder=path.join(root,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews');
const oldRevision='7bbd3bb8db593de101e4c6376e87db9214604a345b5d30384ee56062ae165d6e';
const newRevision='e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12';
const available=fs.existsSync(path.join(folder,newRevision+'.basis.json'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

test('recorded fact correction propagates to bound reading and search without changing prior versions or comment targets',
  {skip:available?false:'Private recorded account is not present.'},async()=>{
    const oldPaths=[path.join(folder,oldRevision+'.json'),path.join(folder,oldRevision+'.basis.json')];
    const before=oldPaths.map(file=>sha(fs.readFileSync(file)));
    const rebound=await rebind();
    assert.equal(rebound.saved,false);
    assert.equal(rebound.changed_records.length,1);
    for(const [name,expected] of Object.entries(rebound.files)) {
      assert.equal(sha(fs.readFileSync(path.join(root,'.extract-runs/extraction-full-background-20260913',name))),expected);
    }
    const old=await loadLawyerReadingPreview({directory:root,source:'shared',revision:oldRevision});
    const current=await loadLawyerReadingPreview({directory:root,source:'shared',revision:newRevision});
    assert.deepEqual(old.issues,[]);assert.deepEqual(current.issues,[]);
    assert.equal(old.factAccountId,rebound.from_fact_account_id);
    assert.equal(current.factAccountId,rebound.to_fact_account_id);
    assert.deepEqual(current.sourceUnits,old.sourceUnits);
    assert.deepEqual(current.draft.events.map(row=>row.id),old.draft.events.map(row=>row.id));
    const prepared=loadLocalCombinedSearch();
    for(const [indexKey,previewKey] of [['fact_account_id','factAccountId'],['source_account_id','sourceAccountId'],['event_account_id','eventAccountId']]) {
      assert.equal(prepared.index[indexKey],current[previewKey]);
    }
    const result=await runLocalSearch({index:prepared.index.index_id,q:'CVRs would not be paid'},{prepared,preview:current});
    const target=rebound.changed_records[0].after;
    const match=result.results.find(row=>row.matched_records.some(record=>record.record_ref.record_id===target.record_id));
    assert.ok(match);
    assert.equal(match.matched_records.find(record=>record.record_ref.record_id===target.record_id).record_ref.selected_revision_id,target.selected_revision_id);
    assert.ok(match.preview_link.includes('revision='+newRevision));
    const event=prepared.index.events.find(row=>row.event_id===match.id);
    assert.equal(previewLink(prepared.index,event,old),null);
    assert.notEqual(draftNoteKey(oldRevision,event.event_id,'shared'),draftNoteKey(newRevision,event.event_id,'shared'));
    assert.deepEqual(oldPaths.map(file=>sha(fs.readFileSync(file))),before);
  });
