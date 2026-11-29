'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedReadingGenerationRequest}=require('../lib/server/combined-reading-generation');
const {inspectCombinedReadingAcceptance}=require('../lib/server/combined-reading-acceptance');
const sha=value=>createHash('sha256').update(value).digest('hex');
const clone=value=>structuredClone(value);
function seal(value,key,kind){const body=clone(value);delete body[key];return {...body,[key]:contentId(kind,body)};}
function wordingCheck(event_id,id,expectation_indices,source_indices,term_label,reference_concepts,all_of) {
  return {id,event_id,expectation_indices,source_indices,layer:'SUMMARY',term_label,reference_concepts,all_of};
}
function fixture() {
  const source=['Party A proposed $10 per share in stock plus a CVR for up to $5 in stock upon milestones.\n',
    'Party A requested exclusivity through February 20, 2025 at 9:00 a.m. Eastern Time.\n'];
  const bytes=Buffer.from(source.join(''));let offset=0;
  const source_units=source.map((text,index)=>{const start_byte=offset;offset+=Buffer.byteLength(text);return {
    source_unit_id:`source:${index}`,document_id:'document:1',text,text_sha256:sha(text),start_byte,end_byte:offset};});
  const records=source_units.map((unit,index)=>({record_ref:{occurrence_id:index?'occurrence:request':'occurrence:proposal',
    concept_id:index?'exclusivity.request':'bid.proposal',record_kind:'DRAFT_PROPOSAL',record_id:`candidate:${index}`,selected_revision_id:`revision:${index}`},
    record:{value:index?{requester:'Party A',scheduled_end_at:'February 20, 2025 at 9:00 a.m. Eastern Time'}:
      {bidder:'Party A',consideration:'$10 per share in stock plus a CVR for up to $5 in stock upon milestones.'}},
    selected_evidence_span_ids:[`evidence:${index}`],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}}));
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',dated_occurrences:[{
    occurrence_id:'occurrence:proposal',timing:{state:'EXACT_DATE',label:'2025-02-01',sort_key:'2025-02-01'}}],uncertain_occurrences:[]};
  const fact_account=seal({schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),
    source_binding:{document_id:'document:1',canonical_sha256:sha(bytes),background_range:{start_byte:0,end_byte:bytes.length,text_sha256:sha(bytes),
      source_unit_ids:source_units.map(row=>row.source_unit_id)}},records,evidence_catalog:source_units.map((unit,index)=>({
      evidence_span_id:`evidence:${index}`,document_id:unit.document_id,source_unit_id:unit.source_unit_id,start_byte:unit.start_byte,end_byte:unit.end_byte,quotation:unit.text}))},
  'account_id','combined-fact-account');
  const refs=records.map(record=>({record_ref:record.record_ref,evidence_span_ids:record.selected_evidence_span_ids}));
  const event_account=seal({schema:'storylines-combined-event-account/1.0.0',fact_account_id:fact_account.account_id,
    events:[{event_id:'occurrence:proposal',membership_id:'membership:1',anchor:refs[0],members:refs,context:[],membership_checks:{},
      presentation:{membership:{state:'DRAFT'}}}]},'event_account_id','combined-event-account');
  const request=buildCombinedReadingGenerationRequest({source_account,fact_account,event_account,source_units,canonical_bytes:bytes,event_ids:['occurrence:proposal']});
  const output={schema:request.output_contract.schema,request_id:request.request_id,proposed_claims:[{event_id:'occurrence:proposal',
    title:{text:'Party A proposal',references:[refs[0]]},summary:[
      {text:'$10 per share in stock plus a CVR for up to $5 upon milestones.',references:[refs[0]],detail_section:'terms',card_role:'PROPOSAL_TERM',term_label:'CONSIDERATION'},
      {text:'Exclusivity requested through February 20, 2025 at 9:00 a.m. Eastern Time.',references:[refs[1]],detail_section:'terms',card_role:'PROPOSAL_TERM',term_label:'EXCLUSIVITY'}],
    detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},limitations:[]}]};
  const expectations={schema:'combined-reading-generation-manual-source-expectations/1',request_id:request.request_id,fact_acceptance:false,
    human_review_state:'NOT_REVIEWED',events:[{event_id:'occurrence:proposal',source_indices:[0,1],expected:[
      'Preserve the distinction between upfront stock and a contingent upper bound.',
      'Preserve the proposed exclusivity deadline without asserting execution.']}]};
  const wording_checks=[wordingCheck('occurrence:proposal','consideration_presence',[0],[0],'CONSIDERATION',['bid.proposal'],[['$10'],['per share'],['stock'],['up to $5']]),
    wordingCheck('occurrence:proposal','deadline_presence',[1],[1],'EXCLUSIVITY',['exclusivity.request'],[['February 20, 2025'],['9:00 a.m. Eastern Time']])];
  return {request,output,expectations,wording_checks};
}

test('passing literal checks never become source comparison or human acceptance',()=>{
  const args=fixture(),before=clone(args),result=inspectCombinedReadingAcceptance(args);
  assert.deepEqual(args,before);
  assert.equal(result.presentation.state,'PASS');
  assert(result.presentation.checks.every(row=>row.state==='PASS'&&row.matches.length===1));
  assert.equal(result.source_comparison.state,'NOT_RUN');
  assert(result.source_comparison.checks.every(row=>row.state==='NOT_RUN'));
  assert.equal(result.acceptance.state,'NOT_ESTABLISHED');
  assert.equal(result.fact_acceptance,false);
  assert.equal(result.human.state,'NOT_REVIEWED');
});

test('a negated but lexically matching statement does not acquire meaning acceptance',()=>{
  const args=fixture();args.output.proposed_claims[0].summary[0].text='Not $10 per share in stock; not up to $5.';
  const result=inspectCombinedReadingAcceptance(args);
  assert.equal(result.presentation.state,'PASS');
  assert.equal(result.source_comparison.state,'NOT_RUN');
  assert.equal(result.acceptance.state,'NOT_ESTABLISHED');
});

test('detail wording cannot repair a summary omission, and a lost qualifier is a presence failure',()=>{
  const args=fixture(),event=args.output.proposed_claims[0],original=event.summary[0];
  event.detail.terms.push({text:original.text,references:clone(original.references)});
  original.text='$10 per share in stock plus a $5 CVR.';
  const result=inspectCombinedReadingAcceptance(args);
  assert.equal(result.format_validation.state,'PASS');
  assert.equal(result.presentation.checks[0].state,'FAIL');
  assert.equal(result.presentation.checks[0].reason,'REQUIRED_WORDING_NOT_PRESENT_TOGETHER');
  assert.deepEqual(result.presentation.checks[0].missing,[{group:3,alternatives:['up to $5']}]);
  assert.equal(result.acceptance.next_action,'CORRECT_PRESENTATION');
});

test('unknown or missing checks remain NOT_RUN, and corrupt outputs do not run wording checks',()=>{
  const args=fixture();args.wording_checks=[];
  assert.equal(inspectCombinedReadingAcceptance(args).presentation.state,'NOT_RUN');
  const invalid=fixture();invalid.output.proposed_claims[0].summary[0].references[0].record_ref.record_id='candidate:invented';
  const result=inspectCombinedReadingAcceptance(invalid);
  assert.equal(result.format_validation.state,'FAIL');
  assert.equal(result.presentation.state,'NOT_RUN');
  assert(result.presentation.checks.every(row=>row.reason==='FORMAT_VALIDATION_FAILED'));
});

test('changed fixed source, baseline identity, ungrounded wording and duplicate check IDs are refused',()=>{
  for(const mutate of [
    args=>{args.expectations.request_id='request:other';},
    args=>{args.request.source_units[0].text='Changed source';},
    args=>{args.wording_checks[0].all_of=[['guaranteed payment']];},
    args=>args.wording_checks.push(clone(args.wording_checks[0]))
  ]) {const args=fixture();mutate(args);assert.throws(()=>inspectCombinedReadingAcceptance(args),/COMBINED_READING_ACCEPTANCE_/);}
  const changed=fixture();changed.baseline_request=clone(changed.request);
  changed.request.source_units[0].text=changed.request.source_units[0].text.replace('$10','$11');
  changed.request.source_units[0].text_sha256=sha(changed.request.source_units[0].text);
  changed.request=seal(changed.request,'request_id','combined-reading-generation-request');
  changed.output.request_id=changed.request.request_id;
  assert.throws(()=>inspectCombinedReadingAcceptance(changed),/SOURCE_CHANGED/);
});

const recordedDirectory=path.resolve(__dirname,'../.extract-runs/combined-reading-generation-20260913');
const targetedDirectory=path.resolve(__dirname,'../.extract-runs/combined-reading-generation-aug17-20260913');
const available=[path.join(recordedDirectory,'generation.result.json'),path.join(targetedDirectory,'generation.result.json'),
  path.join(recordedDirectory,'source-expectations.json')].every(file=>fs.existsSync(file));
function recordedArgs(targeted) {
  const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
  const baseline_request=read(path.join(recordedDirectory,'request.json'));
  const directory=targeted?targetedDirectory:recordedDirectory;
  const request=read(path.join(directory,'request.json')),output=read(path.join(directory,'generation.result.json')).output;
  const expectations=read(path.join(recordedDirectory,'source-expectations.json'));
  const event_id=expectations.events[3].event_id;
  return {request,output,expectations,baseline_request,wording_checks:[
    wordingCheck(event_id,'aug17_consideration_wording_present',[1],[27,30,35],'CONSIDERATION',
      ['bid.proposal','process.consideration_calculation'],[['$47.50'],['per share'],['Party 2 stock'],['non-tradeable'],['up to $47.50']]),
    wordingCheck(event_id,'aug17_deadline_wording_present',[3],[35],'EXCLUSIVITY',['exclusivity.request'],
      [['September 8, 2025'],['9:00 a.m. Eastern Time']])
  ]};
}

test('recorded first August 17 summary fails despite correct wording retained in detail',{skip:!available},()=>{
  const args=recordedArgs(false),before=clone(args),result=inspectCombinedReadingAcceptance(args);
  assert.equal(result.format_validation.state,'PASS');
  assert.equal(result.presentation.state,'FAIL');
  assert.deepEqual(result.presentation.checks.map(row=>row.state),['FAIL','FAIL']);
  assert(result.presentation.checks.every(row=>row.reason==='REQUIRED_SOURCE_LINKED_ROW_MISSING'));
  assert.equal(result.source_comparison.state,'NOT_RUN');
  assert.deepEqual(args,before);
});

test('recorded targeted result passes only the two wording checks, with all 19 meaning checks NOT_RUN',{skip:!available},()=>{
  const args=recordedArgs(true),result=inspectCombinedReadingAcceptance(args);
  assert.equal(result.format_validation.state,'PASS');
  assert.deepEqual(result.presentation.checks.map(row=>row.state),['PASS','PASS']);
  assert.equal(result.source_comparison.checks.length,19);
  assert(result.source_comparison.checks.every(row=>row.state==='NOT_RUN'));
  assert.equal(result.source_comparison.checks.filter(row=>row.reason==='EVENT_NOT_REQUESTED').length,12);
  assert.equal(result.source_comparison.checks.filter(row=>row.reason==='REQUIRES_SOURCE_MEANING_COMPARISON').length,7);
  assert.equal(result.acceptance.state,'NOT_ESTABLISHED');
});

test('recorded matching terms with incomplete carried-forward citations do not pass presence checks',{skip:!available},()=>{
  const args=recordedArgs(true),evidence=args.request.evidence_bank;
  const unit35=args.request.source_units.find(unit=>unit.index===35).source_unit_id;
  const row=args.output.proposed_claims[0].summary[0];
  row.references[0].evidence_span_ids=row.references[0].evidence_span_ids.filter(id=>evidence.find(span=>span.evidence_span_id===id).source_unit_id===unit35);
  const result=inspectCombinedReadingAcceptance(args);
  assert.equal(result.format_validation.state,'PASS');
  assert.equal(result.presentation.checks[0].state,'FAIL');
  assert.equal(result.source_comparison.state,'NOT_RUN');
});

test('checks for an event outside the targeted call are explicitly NOT_RUN, not included in a blanket pass',{skip:!available},()=>{
  const args=recordedArgs(true),nda=args.expectations.events[0];
  args.wording_checks.push(wordingCheck(nda.event_id,'nda_presence',[1],[1],null,['process.signing'],[['standstill provisions']]));
  const result=inspectCombinedReadingAcceptance(args);
  assert.equal(result.presentation.state,'PARTIAL');
  assert.equal(result.presentation.checks[2].state,'NOT_RUN');
  assert.equal(result.presentation.checks[2].reason,'EVENT_NOT_REQUESTED');
  assert.equal(result.acceptance.state,'NOT_ESTABLISHED');
});

for(const [name,passes,failures,meaningCount] of [
  ['combined-reading-generation-boards-repair-20260913',12,0,18],
  ['combined-reading-generation-first-board-corrected-20260913',5,2,7]]) {
  const directory=path.resolve(__dirname,'../.extract-runs',name);
  const present=fs.existsSync(path.join(directory,'acceptance-inspection.json'));
  test(`${name}: recorded inspection is reproducible without semantic acceptance`,{skip:!present},()=>{
    const read=file=>JSON.parse(fs.readFileSync(path.join(directory,file)));
    const inspection=inspectCombinedReadingAcceptance({request:read('request.json'),output:read('generation.result.json').output,
      expectations:read('source-expectations.json'),wording_checks:read('wording-checks.json')});
    assert.deepEqual(inspection,read('acceptance-inspection.json'));
    assert.equal(inspection.presentation.checks.filter(row=>row.state==='PASS').length,passes);
    assert.equal(inspection.presentation.checks.filter(row=>row.state==='FAIL').length,failures);
    assert.equal(inspection.source_comparison.checks.length,meaningCount);
    assert(inspection.source_comparison.checks.every(row=>row.state==='NOT_RUN'));
    assert.equal(inspection.acceptance.state,'NOT_ESTABLISHED');
    assert.equal(inspection.human.state,'NOT_REVIEWED');
  });
}
