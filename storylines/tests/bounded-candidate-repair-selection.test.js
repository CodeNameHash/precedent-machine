'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {selectedSnapshot}=require('../scripts/experiments/run-bounded-candidate-repair.cjs');
test('bounded repair selects only the exact requested saved snapshot',()=>{
 const a={analysis_snapshot_id:'analysis-snapshot:a'},b={analysis_snapshot_id:'analysis-snapshot:b'};
 const store={snapshots:{'analysis-snapshot:a':a,'analysis-snapshot:b':b}};
 assert.equal(selectedSnapshot(store,'analysis-snapshot:b'),b);
 assert.throws(()=>selectedSnapshot(store,'analysis-snapshot:missing'),/SELECTION_MISSING/);
 assert.throws(()=>selectedSnapshot(store,''),/SELECTION_INVALID/);
 assert.throws(()=>selectedSnapshot({snapshots:{'analysis-snapshot:a':b}},'analysis-snapshot:a'),/SELECTION_MISSING/);
});
test('bounded repair preserves direct and source-origin snapshot inputs',()=>{
 const snapshot={analysis_snapshot_id:'analysis-snapshot:a'};
 assert.equal(selectedSnapshot(snapshot),snapshot);
 assert.equal(selectedSnapshot({source_origin_snapshot:snapshot}),snapshot);
});
