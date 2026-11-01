'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {rebindClaimPlacement}=require('../scripts/experiments/apply-post-ready-source-text-corrections.cjs');

for(const role of ['NONE','EVENT_POINT','BOARD_POINT','BOARD_DETERMINATION'])test(`text correction preserves ${role} placement`,()=>{
  const layout={title_claim_id:'other',claims:[{claim_id:'old',card_role:role,section:'discussion',order:2}]};
  rebindClaimPlacement(layout,'old','new');
  assert.deepEqual(layout,{title_claim_id:'other',claims:[{claim_id:'new',card_role:role,section:'discussion',order:2}]});
});
test('text correction updates a shared title binding',()=>{
  const layout={title_claim_id:'old',claims:[{claim_id:'old',card_role:'NONE'}]};
  rebindClaimPlacement(layout,'old','new');
  assert.equal(layout.title_claim_id,'new');assert.equal(layout.claims[0].claim_id,'new');
});
test('text correction refuses missing, duplicate and unsupported placements before mutation',()=>{
  for(const claims of [[],[{claim_id:'old',card_role:'NONE'},{claim_id:'old',card_role:'NONE'}],[{claim_id:'old',card_role:'PROPOSAL_PRICE'}]]){
    const layout={title_claim_id:'old',claims},before=structuredClone(layout);
    assert.throws(()=>rebindClaimPlacement(layout,'old','new'));assert.deepEqual(layout,before);
  }
});
