'use strict';

const {measure}=require('../measure-prompt-bytes');
const {REQUEST_PROFILES}=require('../../../../lib/product/product-model-config');
const baseline=REQUEST_PROFILES.DEFAULT_CLI;
const profiles=[
  ['route-by-rule','Decide high-confidence family routes from provenance-tagged rules',{routing_mode:'deterministic_first'},'ablation-only','A family match against the specified family is an input sanity check, not a recall audit of other families. Persisting deterministic routes requires a supported storage representation.'],
  ['merge-residual','Ask for paragraph disposition in an unsplit extraction call',{residual_mode:'in_extraction'},'ablation-only','Counted actual outgoing calls. Coverage and accepted facts require response comparisons.'],
  ['derived-statement','Have the compiler derive legal statements from the owned components',{statement_mode:'derived'},'ablation-only','Captures the change in request contract. Any output-byte saving requires answers.'],
  ['fact-guidance','Tell the extractor an advisory fact budget based on operative bytes',{fact_budget:true},'ablation-only','Additional input could improve recall or anchor a model on the wrong count.'],
  ['fact-lines','Stream completed proposals as JSON Lines so a cap can preserve a prefix',{answer_mode:'lines'},'ablation-only','Changes output protocol; recovery separately tested as a control with truncated lines.'],
  ['output-offsets','Ask the extractor to emit character offsets in place of quotation anchors',{quote_mode:'offsets'},'ablation-only','Tested request emission; production model coordinate accuracy remains unmeasured.'],
  ['all-family-extraction','Include all extractable families and table shapes in a common stable block',{contracts_scope:'all'},'provider-dependent','Expands the CLI request. Provider cache hits and cross-family recall need separate measurement.'],
];
async function profileTrials(dir){
  const configs=Object.fromEntries(profiles.map(([id,,flag])=>[id,{...baseline,...flag}]));
  const emitted=new Map();
  const metrics=await measure(dir,true,(m,p)=>{
    if (p.call_kind!=='EXTRACTION') return;
    emitted.set(m.deal+'|'+m.variant,{family_contracts:p.family_contracts.map(x=>x.family_key),answer_mode:p.answer_mode||'json',
      source_role_counts:[p.source_closure.operative.length,p.source_closure.definitions.length,p.source_closure.cross_references.length]});
  },configs);
  return profiles.map(([id,hypothesis,,decision,reason])=>({id,hypothesis,domain:'registered pipeline behavior',test:'Real request builder, fixed upstream family where a model is requested, intercepted before an extraction answer.',decision,reason,
    cases:metrics.filter(m=>m.variant===id).map(m=>({deal:m.deal,section:m.section,stage_bytes:m.bytes,emitted:emitted.get(m.deal+'|'+id)||null,holds:m.held||[]}))}));
}
module.exports={profileTrials};
if (require.main===module) profileTrials(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e);process.exitCode=1;});
