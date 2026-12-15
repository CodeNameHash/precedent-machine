'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {requestFor,validateResult}=require('./run-metsera-full-background.cjs');
const {buildSourceEventSkeletonRequest,validateSourceEventSkeleton}=require('./source-event-skeleton.cjs');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {buildSourceDetailComparisonRequest,validateSourceDetailComparison,expandComparisonIssues}=require('./source-detail-comparison.cjs');
const hash=value=>createHash('sha256').update(value).digest('hex');

function readRecordedCall({directory,role,input}) {
  if(role!=='source-outline'&&!input.windows.some(window=>window.id===role))throw Error('EXTRACTION_ROLE_INVALID');
  const bytes=suffix=>fs.readFileSync(path.join(directory,role+suffix));
  const savedInputBytes=fs.readFileSync(path.join(directory,'inputs.json'));
  const savedInput=JSON.parse(savedInputBytes),reservation=JSON.parse(bytes('.reservation.json'));
  assert.equal(hash(savedInputBytes),reservation.source_inputs_sha256,'Saved extraction input changed');
  const requestBytes=bytes('.request.json'),request=JSON.parse(requestBytes);
  assert.equal(hash(requestBytes),reservation.request_sha256,'Saved extraction request changed');
  const build=current=>role==='source-outline'
    ?buildSourceEventSkeletonRequest(current,{expectedUnitCount:input.source_units.length}):requestFor(current,role);
  assert.deepEqual(request,build(savedInput),'Request does not match its recorded input');
  assert.deepEqual(request,build(input),'Request cannot be reused with the selected input');
  for(const key of ['transaction_id','source_bundle_id','source_bundle_sha256','source_units'])
    assert.deepEqual(savedInput[key],input[key],`Changed ${key}`);
  const transport=JSON.parse(bytes('.transport.json'));
  assert.equal(transport.exitCode,0,'Extraction transport did not complete');
  const recovered=fs.existsSync(path.join(directory,role+'.recovery.json'))
    ?require('./recover-extraction-closing-braces.cjs').verifyRecovery({directory,role}):null;
  const quotationRecovered=fs.existsSync(path.join(directory,role+'.quotation-recovery.json'))
    ?require('./recover-extraction-quotation.cjs').verifyRecovery({directory,role}):null;
  const linkRecovered=fs.existsSync(path.join(directory,role+'.link-recovery.json'))
    ?require('./recover-extraction-unresolved-links.cjs').verifyRecovery({directory,role}):null;
  const formatRecovered=fs.existsSync(path.join(directory,role+'.format-recovery.json'))
    ?require('./recover-extraction-format.cjs').verifyRecovery({directory,role}):null;
  assert([recovered,quotationRecovered,linkRecovered,formatRecovered].filter(Boolean).length<=1,'Mixed extraction recoveries require a separately bound successor');
  const parsed=recovered?recovered.parsed:quotationRecovered?quotationRecovered.parsed:linkRecovered?linkRecovered.parsed:formatRecovered?formatRecovered.parsed:parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',
    nativeFinalResponse:bytes('.final.txt').toString('utf8'),nativeFinalRequired:true});
  assert.deepEqual(parsed,JSON.parse(bytes(recovered?'.recovered-parsed.json':quotationRecovered?'.quotation-recovered-parsed.json':linkRecovered?'.link-recovered-parsed.json':formatRecovered?'.format-recovered-parsed.json':'.parsed.json')),'Recorded parsed output changed');
  const resultBytes=bytes('.result.json'),result=JSON.parse(resultBytes);
  const checked=role==='source-outline'
    ?{outline:validateSourceEventSkeleton(parsed.output,input.source_units.length).outline,fact_acceptance:false}
    :validateResult(input,role,parsed.output,request);
  for(const [key,value] of Object.entries({...parsed,...checked}))assert.deepEqual(result[key],value,`Recorded ${key} changed`);
  return {role,result_sha256:hash(resultBytes),request,...checked,
    ...(recovered?{syntax_recovery:recovered.receipt,recovered_parsed:parsed}:{}),
    ...(quotationRecovered?{quotation_recovery:quotationRecovered.receipt,recovered_parsed:parsed}:{}),
    ...(linkRecovered?{link_recovery:linkRecovered.receipt,recovered_parsed:parsed}:{}),
    ...(formatRecovered?{format_recovery:formatRecovered.receipt,recovered_parsed:parsed}:{})};
}

function prepareRecordedComparison({input,outlineCall,detailCalls,owned_indices,includeOutlineScope=false,includeUnresolvedReferences=false}) {
  const outline=readRecordedCall({...outlineCall,input,role:'source-outline'});
  const calls=detailCalls.map(call=>readRecordedCall({...call,input}));
  const seen=new Set();
  for(const call of calls){
    const window=input.windows.find(row=>row.id===call.role);
    if(!window)throw Error('COMPARISON_DETAILED_ROLE_INVALID');
    for(const index of window.owned_indices){if(seen.has(index))throw Error('COMPARISON_DUPLICATE_OWNERSHIP');seen.add(index);}
  }
  if(owned_indices.some(index=>!seen.has(index)))throw Error('COMPARISON_MISSING_DETAILED_SOURCE');
  const ownedIds=new Set(input.source_units.filter(unit=>owned_indices.includes(unit.index)).map(unit=>unit.source_unit_id));
  const members=calls.flatMap(call=>call.normalized.flatMap(group=>Object.entries(group.member_results)
    .filter(([id])=>ownedIds.has(id)).map(([,member])=>member)));
  const candidates=members.flatMap(member=>member.candidates);
  const request=buildSourceDetailComparisonRequest({source_units:input.source_units,outline:outline.outline,
    owned_indices,candidates},{expectedUnitCount:input.source_units.length,includeOutlineScope});
  return {...request,...(includeUnresolvedReferences?{
      unresolved_references:structuredClone(members.flatMap(member=>member.unresolved_references)),
      instructions:request.instructions+'\nThe exact unresolved_references preserve links left open by the first pass. That pass only permitted candidate references within the same structural group, even if later groups were visible in its input. Distinguish an explicitly unresolved cross-group link from a contradicted source assertion. Report necessary link assembly and its supporting source; do not silently resolve the link or assume missing references mean no relationship.'}:{}),
    recorded_result_hashes:calls.map(({role,result_sha256})=>({role,sha256:result_sha256})),
    outline_result_sha256:outline.result_sha256};
}
function readRecordedComparison({directory,role,input,comparison}) {
  const range=/^compare-(\d+)-(\d+)$/.exec(role);
  if(!range||Number(range[1])>Number(range[2])||Number(range[2])>=input.source_units.length)
    throw Error('COMPARISON_ROLE_INVALID');
  const bytes=suffix=>fs.readFileSync(path.join(directory,role+suffix));
  const inputBytes=fs.readFileSync(path.join(directory,'inputs.json'));
  const reservation=JSON.parse(bytes('.reservation.json'));
  assert.equal(hash(inputBytes),reservation.source_inputs_sha256,'Saved comparison input changed');
  assert.deepEqual(JSON.parse(inputBytes),input,'Selected comparison input changed');
  const requestBytes=bytes('.request.json'),request=JSON.parse(requestBytes);
  assert.equal(hash(requestBytes),reservation.request_sha256,'Saved comparison request changed');
  const first=Number(range[1]),last=Number(range[2]);
  assert.deepEqual(request,prepareRecordedComparison({input,...comparison,
    owned_indices:Array.from({length:last-first+1},(_,i)=>first+i)}),'Comparison request changed');
  const transport=JSON.parse(bytes('.transport.json'));
  assert.equal(transport.exitCode,0,'Comparison transport did not complete');
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',
    nativeFinalResponse:bytes('.final.txt').toString('utf8'),nativeFinalRequired:true});
  assert.deepEqual(parsed,JSON.parse(bytes('.parsed.json')),'Recorded comparison output changed');
  const options={expectedUnitCount:input.source_units.length};
  const checked=validateSourceDetailComparison(expandComparisonIssues(parsed.output,options),request,options);
  const resultBytes=bytes('.result.json'),result=JSON.parse(resultBytes);
  for(const [key,value] of Object.entries({...parsed,...checked}))
    assert.deepEqual(result[key],value,`Recorded comparison ${key} changed`);
  return {role,result_sha256:hash(resultBytes),request,...checked};
}
module.exports={readRecordedCall,prepareRecordedComparison,readRecordedComparison};
