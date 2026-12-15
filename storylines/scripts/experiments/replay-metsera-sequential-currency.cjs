'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../../lib/storylines/phase1a-analysis');
const {createModelProvider}=require('../../lib/storylines/phase1a-model-provider');
const read=file=>JSON.parse(fs.readFileSync(file));
async function replay(party2Output){
  const loaded=loadLocalSourceBundle({directory:'.extract-runs/metsera-phase2-development-g79B5n'}),bundle=loaded.bundle;
  const packet='.extract-runs/metsera-currency-development-20261018/';
  const outputs='.extract-runs/metsera-currency-development-execution-20261018/';
  const original=read(packet+'pfizer.input.json'),profile=read(packet+'pfizer.request.json').extraction_profile;
  const units=bundle.source_units.slice(16,19),requests=[];
  assert.equal(units[1].text,'•');
  const provider=createModelProvider({provider:'offline-saved-output-replay',model:'none',parameters:{live_call:false},complete:async request=>{
    requests.push(structuredClone(request));
    if(request.purpose!=='source-unit-extraction')throw Error('NO_SYNTHETIC_RECONCILIATION');
    const index=units.findIndex(unit=>unit.source_unit_id===request.source_unit.source_unit_id);
    assert(index>=0);
    if(index===1)return {candidates:[],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[]}};
    if(index===0)assert(!JSON.stringify(request.section_context).includes(units[2].text));
    if(index===2 && party2Output)return structuredClone(party2Output);
    return read(outputs+(index===0?'pfizer':'party2')+'/response.json').output;
  }});
  const store=createMemoryPhase1AStore();
  const analysis=createPhase1AAnalysis({sourceCore:loaded.sourceCore,provider,store,extractionProfile:profile});
  const start=await analysis.startStorylineAnalysis({...original,idempotency_key:'metsera-currency-offline-link-replay',
    ordered_section:{...original.ordered_section,section_id:'metsera-currency-offline-link-replay',
      end_byte:units[2].end_byte,source_unit_ids:units.map(unit=>unit.source_unit_id),
      structural_segments:bundle.ordered_section.structural_segments.filter(segment=>segment.start_byte>=units[0].start_byte&&segment.end_byte<=units[2].end_byte)}});
  const result=await analysis.resumeStorylineAnalysis(start.analysis_run_id);
  const run=store.getRun(start.analysis_run_id);
  return {result,run,requests,live_model_calls:0,acceptance:false,publication:false,
    limitation:'Saved outputs replayed under sequential context. Bullet-only intervening source gets an explicitly empty offline fixture, not an AI extraction. No generated reconciliation response.'};
}
module.exports={replay};
if(require.main===module)replay().then(value=>console.log(JSON.stringify(value,null,2))).catch(error=>{console.error(error.stack);process.exitCode=1;});
