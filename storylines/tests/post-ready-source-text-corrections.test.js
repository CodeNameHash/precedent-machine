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
test('reviewed partnership-scope wording changes no proposal role or consideration binding',()=>{
  const finding={event_id:'occurrence:cf46d510698de46fe7d365faa31be84c3268553554d1684211ee52dc7e780889',section:'detail.terms',source_indices:[8],
    original_text:'The proposed consideration was a potential partnership with RayzeBio on a global basis, specifically involving RYZ101.',
    safe_replacement:'Potential global partnership involving RYZ101; financial consideration is not stated in the cited passage.'};
  const layout={event_id:finding.event_id,claims:[{claim_id:'old',card_role:'PROPOSAL_TERM',term_label:'CONSIDERATION',section:'terms',order:0}]};
  const updated=structuredClone(layout);rebindClaimPlacement(updated,'old','new',finding);
  assert.deepEqual(updated,{...layout,claims:[{...layout.claims[0],claim_id:'new'}]});
  for(const change of [x=>x.safe_replacement='The price is $40.',x=>x.event_id='other',x=>x.source_indices=[9],
    x=>x.original_text+=' changed',x=>x.section='detail.discussion']){
    const bad=structuredClone(finding);change(bad);const target=structuredClone(layout);
    assert.throws(()=>rebindClaimPlacement(target,'old','new',bad));assert.deepEqual(target,layout);
  }
  assert.throws(()=>rebindClaimPlacement(structuredClone(layout),'old','new'));
});
test('reviewed standstill trigger keeps the signing event and refuses a new release claim',()=>{
  const finding={event_id:'occurrence:e9f13ab9392b7eb632beadc5263d9fff242cff0bce0d5884c6999546575de177',section:'detail.terms',source_indices:[30],
    original_text:'Standstill ended upon announcement of a proposed transaction.',safe_replacement:'Standstill falls away upon proposed-transaction announcement.'};
  const layout={event_id:finding.event_id,claims:[{claim_id:'old',card_role:'NDA_STANDSTILL',term_label:null,section:'terms',order:0}]};
  const updated=structuredClone(layout);rebindClaimPlacement(updated,'old','new',finding);assert.equal(updated.claims[0].card_role,'NDA_STANDSTILL');
  assert.throws(()=>rebindClaimPlacement(structuredClone(layout),'old','new',{...finding,safe_replacement:'Standstill released on signing.'}));
});
