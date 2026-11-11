'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {validateCombinedReadingGeneration,readingOutputWords}=require('../../lib/server/combined-reading-generation');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {verifyBatch}=require('./run-reviewed-grouping-reading.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),NAME='generation.owned-consideration-reference-recovery.json';
const sha=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
const APPROVED={
  request_id:'combined-reading-generation-request:775600e21f09997f5b2eb83f40e59b384509f061bab21a74666c229388eb7ad3',
  generation_id:'6837075f-ceeb-4d49-a4a6-bf7b9d1b5b4b',
  event_id:'occurrence:839a80c67dcc18a439060eae5ec1c46cf2102a72be8fd346c464d9868417a859',
  parent_output_sha256:'7ce3dfee53852958211afd1041090bfb162247f5d265beda47c969cfc2e9acd9',
  successor_output_sha256:'1877a27ff33c6ddd8d53587461374ce8f08df085c2b956e5c3cb040ca1b73890'
};
const TWOSEVENTY={
  request_id:'combined-reading-generation-request:02f3689f6e6c27f0dfd755900fdf11edc3c58ccdf833d174b5020eeec15beb97',
  generation_id:'4ad05c37-5c02-4bdf-aa7f-9e25abe69e13',
  event_id:'occurrence:8c051be73c5ed38b5ded2609847c42f539cdcf3cb5802fed578ffb6e73d66cf7',
  parent_output_sha256:'68a312bbefc071fce53b222d10243d4f317c0b92d13a008dec180bf78302a414',
  successor_output_sha256:'451f39a0b2ce11b6ca4cf63a0440459727e8c3c5f7f3a05e6b7f942d6379140b'
};
const MIRATI={
  request_id:'combined-reading-generation-request:c630ac85ce53b563d478cbafad051fe46630dd1cd93b98833b30d8559baa9d66',
  generation_id:'80e37992-29dd-495a-ada5-72266a672226',
  event_id:'occurrence:d98727c490657618ef3fe6b87aa1998fbaa52dc343c67f623caa3b2bd6fa8587',
  parent_output_sha256:'b9bdada44c63dcb6d98aeaea85c9ecbfbdd60762aa1b6dc2b5aae22e988479d3',
  successor_output_sha256:'ee30dab627d587266e08b582404daf35a0fa1ad35b31daebc9068eee8a0ca2e0'
};
function approvedFor(request){
  const found=[APPROVED,TWOSEVENTY,MIRATI].filter(row=>row.request_id===request.request_id);
  assert.equal(found.length,1,'UNAPPROVED_CONSIDERATION_REFERENCE_REQUEST');return found[0];
}
function exactMiratiSuccessor(raw,request){
  assert.equal(raw.request_id,MIRATI.request_id);assert.equal(sha(raw),MIRATI.parent_output_sha256,'CONSIDERATION_REFERENCE_PARENT_CHANGED');
  assert.throws(()=>validateCombinedReadingGeneration(raw,request),error=>error.message==='COMBINED_READING_GENERATION_CONSIDERATION_SUMMARY_REQUIRED');
  const events=request.events.filter(event=>event.event_id===MIRATI.event_id);assert.equal(events.length,1);
  const event=events[0];assert.equal(event.anchor.record_ref.concept_id,'negotiation.event');
  assert.equal(event.anchor.record_ref.record_id,'candidate:6dd7e469529fb1f6f57c7c6951e87db89dc085ee192bb1e0458410462bb40c97');
  const members=event.members.filter(member=>member.record_ref.record_id==='candidate:eb2c3a2637489a1bb1f0d1d77c3a9035adeeb86e9ae12e56f05dbc6b084b27fa');
  assert.equal(members.length,1);const reference=members[0];assert.equal(reference.record_ref.concept_id,'process.consideration_calculation');
  const record=request.records.find(row=>row.record_ref.record_id===reference.record_ref.record_id);assert(record);
  assert.equal(record.value.calculation_kind,'CONSIDERATION');assert.equal(record.value.result_amount,'58.00');
  assert.equal(record.value.result_basis,'PER_SHARE');assert.equal(record.value.result_origin,'SOURCE_REPORTED');
  assert.equal(record.value.subject,'$58.00 per-share component of the September 29 Counterproposal');
  assert(record.value.related_event_references.some(row=>row.kind==='CANDIDATE'&&row.candidate_id===event.anchor.record_ref.record_id));
  const source=request.source_units.find(unit=>unit.index===88);assert(source);
  assert.equal(sha(source.text),'b3c0cd2b5bd258fee7373d5201ee4dcae416074c69216835f833563c95cc8dc8');
  for(const id of reference.evidence_span_ids){
    assert(record.selected_evidence_span_ids.includes(id));const span=request.evidence_bank.find(row=>row.evidence_span_id===id);assert(span);
    assert.equal(span.source_unit_id,source.source_unit_id);assert.equal(span.document_id,source.document_id);
    assert(source.text.includes(span.quotation));assert(span.quotation.includes('$58.00 per share'));
    assert.equal(Buffer.from(source.text).subarray(span.start_byte-source.start_byte,span.end_byte-source.start_byte).toString(),span.quotation);
  }
  const output=structuredClone(raw),claims=output.proposed_claims.filter(row=>row.event_id===event.event_id);assert.equal(claims.length,1);
  const row=claims[0].summary[0];
  assert.equal(row.text,'Mirati proposed $58.00 per share for all outstanding shares plus two $10.00-per-share CVRs tied to MRTX 1719 and KRAZATI, sought nearer-term triggers, and offered alternative CVR constructs.');
  assert.equal(row.card_role,'PROPOSAL_TERM');assert.equal(row.term_label,'CONSIDERATION');assert.equal(row.references.length,1);
  assert.deepEqual(row.references[0],event.anchor);
  assert(claims[0].detail.terms.some(term=>term.references.some(ref=>JSON.stringify(ref)===JSON.stringify(reference))));
  row.references.push(structuredClone(reference));
  assert.equal(sha(output),MIRATI.successor_output_sha256,'CONSIDERATION_REFERENCE_SUCCESSOR_CHANGED');
  assert.deepEqual(readingOutputWords(output,request),readingOutputWords(raw,request));validateCombinedReadingGeneration(output,request);
  return {output,added_reference:structuredClone(reference)};
}
function exact2seventySuccessor(raw,request){
  assert.equal(raw.request_id,TWOSEVENTY.request_id);assert.equal(sha(raw),TWOSEVENTY.parent_output_sha256,'CONSIDERATION_REFERENCE_PARENT_CHANGED');
  assert.throws(()=>validateCombinedReadingGeneration(raw,request),error=>error.message==='COMBINED_READING_GENERATION_CONSIDERATION_SUMMARY_REQUIRED');
  const events=request.events.filter(event=>event.event_id===TWOSEVENTY.event_id);assert.equal(events.length,1);
  const event=events[0];assert.equal(event.anchor.record_ref.concept_id,'contact.event');
  const members=event.members.filter(member=>member.record_ref.record_id==='candidate:5a9c84e528f69be4bc2f8552da1d3998270558b3f7cb1720e71c6f7db2d5567b');
  assert.equal(members.length,1);const reference=members[0];assert.equal(reference.record_ref.concept_id,'process.consideration_calculation');
  const record=request.records.find(row=>row.record_ref.record_id===reference.record_ref.record_id);assert(record);
  assert.equal(record.value.calculation_kind,'PRICE');assert.equal(record.value.result_amount,'5.50');
  assert.equal(record.value.result_basis,'PER_SHARE');assert.equal(record.value.result_origin,'SOURCE_REPORTED');
  assert.equal(record.value.subject,'communicated 2seventy bio counteroffer');
  const source=request.source_units.find(unit=>unit.index===70);assert(source);
  assert(source.text.includes('Later on March 5, 2025'));
  for(const id of reference.evidence_span_ids){
    assert(record.selected_evidence_span_ids.includes(id));const span=request.evidence_bank.find(row=>row.evidence_span_id===id);assert(span);
    assert.equal(span.source_unit_id,source.source_unit_id);assert(source.text.includes(span.quotation));assert(span.quotation.includes('counteroffer of $5.50 per Share'));
    assert.equal(Buffer.from(source.text).subarray(span.start_byte-source.start_byte,span.end_byte-source.start_byte).toString(),span.quotation);
  }
  const output=structuredClone(raw),claims=output.proposed_claims.filter(row=>row.event_id===event.event_id);assert.equal(claims.length,1);
  const row=claims[0].summary[0];
  assert.equal(row.text,'2seventy bio, through Goldman Sachs contacting DyalCo, communicated its $5.50 per Share counteroffer to Bristol-Myers Squibb.');
  assert.equal(row.card_role,'PROPOSAL_TERM');assert.equal(row.term_label,'CONSIDERATION');assert.equal(row.references.length,1);
  assert.equal(row.references[0].record_ref.concept_id,'negotiation.event');
  assert.equal(row.references[0].record_ref.record_id,'candidate:42468a4f1ebce2ad6a04ff322dfeace80ff9310ba317f67e14f7a645fbe8424b');
  assert(claims[0].detail.terms.some(term=>term.references.some(ref=>JSON.stringify(ref)===JSON.stringify(reference))));
  row.references.push(structuredClone(reference));
  assert.equal(sha(output),TWOSEVENTY.successor_output_sha256,'CONSIDERATION_REFERENCE_SUCCESSOR_CHANGED');
  assert.deepEqual(readingOutputWords(output,request),readingOutputWords(raw,request));validateCombinedReadingGeneration(output,request);
  return {output,added_reference:structuredClone(reference)};
}
function files(directory){
  directory=path.resolve(ROOT,directory);
  assert(directory.startsWith(path.join(ROOT,'.extract-runs')+path.sep)&&fs.realpathSync(directory)===directory);
  const pins=new Map();
  const bytes=name=>{const file=path.join(directory,name);assert(fs.statSync(file).isFile()&&fs.realpathSync(file)===file);
    const data=fs.readFileSync(file);pins.set(file,sha(data));return data;};
  return {directory,bytes,read:name=>JSON.parse(bytes(name)),pins,verify:()=>{for(const[file,hash]of pins)assert.equal(sha(fs.readFileSync(file)),hash);}};
}
function exactSuccessor(raw,request){
  if(approvedFor(request)===MIRATI)return exactMiratiSuccessor(raw,request);
  if(approvedFor(request)===TWOSEVENTY)return exact2seventySuccessor(raw,request);
  assert.equal(request.request_id,APPROVED.request_id,'UNAPPROVED_CONSIDERATION_REFERENCE_REQUEST');
  assert.equal(raw.request_id,request.request_id);assert.equal(sha(raw),APPROVED.parent_output_sha256,'CONSIDERATION_REFERENCE_PARENT_CHANGED');
  assert.throws(()=>validateCombinedReadingGeneration(raw,request),error=>error.message==='COMBINED_READING_GENERATION_CONSIDERATION_SUMMARY_REQUIRED');
  const selected=request.events.filter(event=>event.event_id===APPROVED.event_id);assert.equal(selected.length,1);
  const event=selected[0],anchor=event.anchor;
  assert.equal(anchor.record_ref.concept_id,'bid.proposal');assert(event.members.some(member=>JSON.stringify(member)===JSON.stringify(anchor)));
  assert.equal(anchor.record_ref.record_id,'candidate:de4413850293ec6685b4f22e3eabd98f83eb94889fcea313340d2377b9378065');
  const source=request.source_units.find(unit=>unit.index===62);assert(source);
  const record=request.records.find(row=>row.record_ref.record_id===anchor.record_ref.record_id);assert(record);
  assert.equal(record.value.consideration,'$320.00 per share in cash plus a contingent value right instrument, the term of which was extended moderately');
  for(const id of anchor.evidence_span_ids){
    assert(record.selected_evidence_span_ids.includes(id));
    const span=request.evidence_bank.find(row=>row.evidence_span_id===id);assert(span);
    assert.equal(span.source_unit_id,source.source_unit_id);assert(source.text.includes(span.quotation));
    assert(span.quotation.includes(record.value.consideration));
  }
  const output=structuredClone(raw),claims=output.proposed_claims.filter(row=>row.event_id===event.event_id);assert.equal(claims.length,1);
  const row=claims[0].summary[0];
  assert.equal(row.text,'Consideration remained $320.00 per share in cash plus a contingent value right instrument whose term was moderately extended.');
  assert.equal(row.card_role,'PROPOSAL_TERM');assert.equal(row.term_label,'CONSIDERATION');assert.equal(row.references.length,1);
  assert.equal(row.references[0].record_ref.concept_id,'process.consideration_calculation');
  assert.equal(request.records.find(record=>record.record_ref.record_id===row.references[0].record_ref.record_id).value.result_amount,null);
  row.references.push(structuredClone(anchor));
  assert.equal(sha(output),APPROVED.successor_output_sha256,'CONSIDERATION_REFERENCE_SUCCESSOR_CHANGED');
  assert.deepEqual(readingOutputWords(output,request),readingOutputWords(raw,request));validateCombinedReadingGeneration(output,request);
  return {output,added_reference:structuredClone(anchor)};
}
function receiptFor(raw,request){
  const approved=approvedFor(request),selected=exactSuccessor(raw,request),body={schema:'combined-reading-owned-consideration-reference-recovery/1',...approved,
    summary_index:0,added_reference:selected.added_reference,validation_error:'COMBINED_READING_GENERATION_CONSIDERATION_SUMMARY_REQUIRED',
    rationale:approved===MIRATI?'Append only the unchanged owned $58 per-share calculation reference, already cited in this event detail, to the unchanged September 29 target counterproposal summary. Exact selected source 88 spans support the same amount. The original negotiation reference retains the two separate $10 contingent rights, nearer-term triggers and alternative constructs. All text, roles, parties, dates, amounts and event membership remain unchanged. Astra and root independently checked this exact addition.':approved===APPROVED?'Append only the unchanged owned bid anchor to the already correct consideration summary. Its exact selected source 62 spans state the same $320 cash plus unvalued CVR with moderately extended term. The calculation reference, all text, role and membership remain unchanged. Astra and root independently checked this exact addition.':'Append only the unchanged owned price-calculation reference, already cited in this event detail, to its correct $5.50 counteroffer summary. Exact selected source 70 spans state the same communicated counteroffer. The original negotiation reference, all text, roles, parties, amounts and event membership remain unchanged. This remains a target counteroffer, not a BMS bid.',
    reviewer_kind:'AGENT_SOURCE_REVIEW',source_semantics:'AGENT_SOURCE_REVIEWED',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {...body,recovery_id:contentId('combined-reading-owned-consideration-reference-recovery',body)};
}
function verifyReferenceRepair(raw,output,request,receipt){
  assert.deepEqual(output,exactSuccessor(raw,request).output,'Only the approved owned reference may be appended');
  assert.deepEqual(receipt,receiptFor(raw,request),'CONSIDERATION_REFERENCE_RECEIPT_CHANGED');
}
function recover(directory){
  const state=files(directory),request=state.read('request.json'),raw=state.read('generation.decoded.json').output,failure=state.read('generation.failure.json');
  assert.equal(failure.generation_id,approvedFor(request).generation_id);assert.equal(failure.error,'COMBINED_READING_GENERATION_CONSIDERATION_SUMMARY_REQUIRED');
  const {output}=exactSuccessor(raw,request),receipt=receiptFor(raw,request);verifyReferenceRepair(raw,output,request,receipt);state.verify();
  saveExclusive(path.join(state.directory,'generation.successor.json'),output);saveExclusive(path.join(state.directory,NAME),receipt);
  return {recovery_id:receipt.recovery_id,provider_calls:0};
}
function recoveredGeneration(directory,prepared){
  const state=files(directory),{read,bytes}=state;
  const {binding,request,frozen}=verifyBatch(state.directory,prepared),reservation=read('generation.reservation.json');
  assert.equal(frozen.generation_id,approvedFor(request).generation_id);
  assert.equal(reservation.generation_id,frozen.generation_id);assert.equal(reservation.request_id,request.request_id);
  assert.equal(reservation.request_sha256,frozen.request_sha256);assert.equal(reservation.prompt_sha256,frozen.prompt_sha256);
  assert.equal(reservation.frozen_sha256,sha(bytes('frozen.json')));assert.deepEqual(reservation.invocation.settings,frozen.settings);
  const encoded=encodeCombinedModelReferences(request);assert.deepEqual(encoded.model_request,read('model-request.json'));
  assert.deepEqual(encoded.reference_binding,read('model-reference-binding.json'));assert.deepEqual(read('model-validation-findings.json'),[]);
  assert.equal(frozen.reference_encoding.model_request_sha256,sha(encoded.model_request));
  assert.equal(frozen.reference_encoding.reference_binding_sha256,sha(encoded.reference_binding));
  assert.equal(frozen.reference_encoding.model_findings_sha256,sha([]));
  const prompt=bytes('generation.prompt.txt').toString('utf8');
  assert.equal(prompt,require('./run-combined-reading-generation.cjs').promptFor(encoded.model_request));assert.equal(sha(prompt),frozen.prompt_sha256);
  const transport=read('generation.transport.json');assert.equal(transport.exitCode,0);
  assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'));
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalRequired:true,nativeFinalResponse:bytes('generation.final.txt').toString('utf8')});
  assert.deepEqual(parsed,read('generation.parsed.json'));
  const raw=decodeCombinedModelReferences(parsed.output,{request,...encoded});
  assert.deepEqual(read('generation.decoded.json'),{output:raw,raw_output_sha256:sha(parsed.output),reference_binding_sha256:frozen.reference_encoding.reference_binding_sha256,request_sha256:frozen.request_sha256});
  const failure=read('generation.failure.json');assert.equal(failure.generation_id,frozen.generation_id);
  assert.equal(failure.error,'COMBINED_READING_GENERATION_CONSIDERATION_SUMMARY_REQUIRED');
  assert(!fs.existsSync(path.join(state.directory,'generation.result.json')));
  const recoveries=fs.readdirSync(state.directory).filter(name=>name.startsWith('generation.')&&name.endsWith('-recovery.json'));assert.deepEqual(recoveries,[NAME]);
  const output=read('generation.successor.json'),receipt=read(NAME);verifyReferenceRepair(raw,output,request,receipt);state.verify();
  return {request,output,batch_index:binding.batch_index,recorded_run:{directory:path.relative(ROOT,state.directory),generation_id:frozen.generation_id,
    request_sha256:frozen.request_sha256,result_sha256:sha(bytes(NAME)),native_final_sha256:sha(bytes('generation.final.txt')),
    original_output_sha256:sha(raw),selected_output_sha256:sha(output),owned_consideration_reference_recovery:receipt,
    file_sha256:Object.fromEntries([...state.pins].map(([file,hash])=>[path.basename(file),hash]))}};
}
module.exports={recover,verifyReferenceRepair,recoveredGeneration};
if(require.main===module)console.log(JSON.stringify(recover(process.argv[2])));
