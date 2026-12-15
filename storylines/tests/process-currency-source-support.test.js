'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict');
const {validateCurrencySourceSupport:validate,CURRENCY_SOURCE_VALIDATION_VERSION:version}=require('../lib/storylines/process-currency-source-support');
const {assertCandidateProposalProvenance}=require('../lib/storylines/phase1a-candidate-exclusion');
const {verifyQuotation}=require('../lib/storylines/phase1a-analysis');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {getProcessProfileDefinition}=require('../lib/storylines/process-profile-runtime');
const read=file=>require('../'+file);
test('real saved Metsera calculations pass, every unsupported USD mutation fails',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-currency-development-20261018')) return;
  for(const id of ['pfizer','party2']){
    const request=read('.extract-runs/metsera-currency-development-20261018/'+id+'.request.json');
    const output=read('.extract-runs/metsera-currency-development-execution-20261018/'+id+'/response.json').output;
    const proposal=output.candidates.find(row=>row.concept_id==='process.consideration_calculation');
    const check=proposal=>validate({proposal,unit:request.source_unit,verifyQuotation,
      allowedEvidence:assertCandidateProposalProvenance({proposal,context_packet:request.section_context})});
    check(proposal);
    for(const index of [-1,0,1]){
      const changed=structuredClone(proposal);
      if(index<0)changed.value.result_currency='USD';else changed.value.inputs[index].currency='USD';
      assert.throws(()=>check(changed),/CURRENCY_SOURCE_SUPPORT_UNPROVED/);
    }
    const selected={...request.extraction_profile,currency_source_validation_version:version};
    getProcessProfileDefinition(selected);
    assert.notEqual(contentId('extraction-profile',selected),contentId('extraction-profile',request.extraction_profile));
    assert.throws(()=>getProcessProfileDefinition({...selected,currency_source_validation_version:'unknown'}));
  }
});
function check(text,currency='USD',{prior,extra,current=true,amount='34.00'}={}){
  const evidence={evidence_span_id:'cited',quotation:prior||text,verification_state:'EXACT_UNIQUE_MATCH'};
  const proposal={concept_id:'adviser.fee',quotation:text,value:{amount,currency},
    field_evidence:{currency:{origin:current?'CURRENT_EVIDENCE':'PRIOR_CONTEXT',evidence_span_ids:current?[]:['cited']}}};
  return validate({proposal,unit:{},verifyQuotation:()=>({...evidence,quotation:text}),
    allowedEvidence:new Map([['cited',[evidence,...(extra?[{...evidence,evidence_span_id:'uncited',quotation:extra}]:[])]],
      ['uncited',[{...evidence,evidence_span_id:'uncited',quotation:extra||''}]]])});
}
test('only directly stated amount/currency pairs qualify',()=>{
  for(const text of ['USD 34','US$34.00','34 U.S. dollars','34 United States dollars'])check(text);
  for(const text of ['$34','CAD 34','34 dollars','U.S. dollars were discussed. The price was $34.',
    'All dollar amounts are in U.S. dollars. Price $34.','USD 35 and $34','USD 34 and CAD 34'])
    assert.throws(()=>check(text),/UNPROVED/);
  check('$34','$');
  assert.throws(()=>check('US$34','$'),/UNPROVED/);
  check('$34',null);
});
test('direct currency notation respects punctuation, decimals, grouping and scale',()=>{
  for(const text of ['USD 34.','USD 34, payable on completion','34 USD.','34 U.S. dollars, payable later'])check(text);
  for(const [text,amount]of [['USD 34 million','34000000'],['34 million USD','34000000'],
    ['USD 1,234.50.','1234.5'],['1,234.50 U.S. dollars','1234.50'],
    ['USD 0.034 million','34000'],['USD 34 Million','34000000'],['34 Million USD','34000000'],
    ['USD 34-million fee','34000000'],['34-million USD','34000000'],['34.125 million U.S. dollars','34125000']]){
    check(text,'USD',{amount});
    assert.throws(()=>check(text,'USD',{amount:'34'}),/UNPROVED/);
  }
  for(const text of ['USD 34 million','34 million USD','USD 34m','USD 34 mm','USD 34,00','USD 34.00.5'])
    assert.throws(()=>check(text),/UNPROVED/);
  check('$34-million fee','$',{amount:'34000000'});
  assert.throws(()=>check('$34-million fee','$',{amount:'34'}),/UNPROVED/);
  for(const separator of ['\u2010','\u2011','\u2012','\u2013','\u2014','\u2015','\u2212',' \u2013 ']){
    for(const text of [`USD 34${separator}million fee`,`34${separator}Million USD`]){
      check(text,'USD',{amount:'34000000'});
      assert.throws(()=>check(text,'USD',{amount:'34'}),/UNPROVED/);
    }
    assert.throws(()=>check(`USD 34${separator}mm fee`),/UNPROVED/);
  }
});
test('only exact cited spans support a prior currency field, never adjacent or current text',()=>{
  check('Current unrelated passage','USD',{current:false,prior:'USD 34'});
  assert.throws(()=>check('USD 34','USD',{current:false,prior:'$34',extra:'USD 34'}),/UNPROVED/);
  assert.throws(()=>check('$34','USD',{current:true,prior:'USD 34'}),/UNPROVED/);
});
test('opt-in API blocks unsupported currency before candidate IDs while historical default still replays',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-phase2-development-g79B5n')) return;
  const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
  const {createPhase1AAnalysis,createMemoryPhase1AStore}=require('../lib/storylines/phase1a-analysis');
  const {createModelProvider}=require('../lib/storylines/phase1a-model-provider');
  const loaded=loadLocalSourceBundle({directory:'.extract-runs/metsera-phase2-development-g79B5n'});
  const request=read('.extract-runs/metsera-currency-development-20261018/pfizer.request.json');
  const input=read('.extract-runs/metsera-currency-development-20261018/pfizer.input.json');
  const original=read('.extract-runs/metsera-currency-development-execution-20261018/pfizer/response.json').output;
  for(const enabled of [false,true]){
    const output=structuredClone(original);
    const calc=output.candidates.find(row=>row.concept_id==='process.consideration_calculation');
    calc.value.result_currency='USD';calc.value.inputs.forEach(row=>row.currency='USD');
    const store=createMemoryPhase1AStore();
    const profile={...request.extraction_profile,...(enabled?{currency_source_validation_version:version}:{})};
    const provider=createModelProvider({provider:'offline',model:'none',parameters:{live_call:false},complete:async()=>structuredClone(output)});
    const analysis=createPhase1AAnalysis({sourceCore:loaded.sourceCore,store,provider,extractionProfile:profile});
    const start=await analysis.startStorylineAnalysis({...input,idempotency_key:'currency-source-guard-'+enabled});
    const result=await analysis.resumeStorylineAnalysis(start.analysis_run_id);
    const run=store.getRun(start.analysis_run_id);
    if(enabled){
      assert.equal(result.status,'partial');assert.match(run.failure.message,/CURRENCY_SOURCE_SUPPORT_UNPROVED/);
      assert.equal(Object.keys(run.unit_results).length,0);
    }else assert.equal(result.status,'ready');
  }
});
