'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {matchesCandidateParty,prepareCombinedSearchCandidates}=require('../lib/server/combined-search-candidates');
const {buildCombinedSearchMeaningRequest}=require('../lib/server/combined-search-meaning');

function fixture(){
  const passages=['The Board found the Party 1 proposal insufficient unless improved. Management conveyed its message.',
    'The following paragraph preserves surrounding context.', 'Party 1 proposed conditional cash consideration.',
    'The preceding paragraph preserves surrounding context.', 'Routine Party 9 diligence.',
    'Another surrounding paragraph.', 'Party 7 explained regulatory risks.', 'Final unrelated paragraph.'];
  const source=passages.map((text,i)=>({source_index:i,source_unit_id:'unit'+i,document_id:'doc',start_byte:i*500,end_byte:i*500+Buffer.byteLength(text),text}));
  const record=(id,concept,value,i,owner)=>({record_ref:{record_id:id,concept_id:concept,record_kind:'DRAFT_PROPOSAL',occurrence_id:owner,selected_revision_id:'revision-'+id},
    value,held_fields:[],coded_search_eligible:true,owner_event_id:owner,context_event_ids:[],explicit_dates:[],party_values:[],literal_text:JSON.stringify(value),
    source:[{evidence_span_id:'span-'+id,source_unit_id:'unit'+i,document_id:'doc',start_byte:i*500,end_byte:i*500+Buffer.byteLength(passages[i]),quotation:passages[i]}]});
  const meeting=record('meeting','meeting.occurrence',{meeting_label:'Board meeting'},0,'board');
  const decision=record('decision','governance.decision',{decision_body:'Metsera Board',subject:'Party 1 proposal',decision_action:'Insufficient',conditions:['Unless improved.']},0,'board');
  const communication=record('communication','contact.event',{actors:['Management','Party 1'],subject:'Conveyed the directed message.'},0,'message');
  const proposal=record('proposal','bid.proposal',{bidder:'Party 1',consideration:'Conditional cash'},2,'bid');
  const terms=record('terms','process.material_event',{actors:['Party 1'],description:'Cash is conditional.'},2,'bid');
  const unrelated=record('unrelated','contact.event',{actors:['Party 9'],subject:'Routine diligence.'},4,'routine');
  const risk=record('risk','negotiation.event',{position_owner:'Party 7',actors:['Party 7','Management'],disclosed_position:'Regulatory risks.'},6,'risk-event');
  const event=(id,members,context=[])=>({event_id:id,anchor:{record_ref:members[0].record_ref},members,context,claims:[{text:'AUTHOR SUMMARY MUST NOT LEAK'}]});
  const body={schema:'storylines-combined-search-index/1.0.0',fact_account_id:'facts',event_account_id:'events',source_account_id:'source',semantic_review_id:'review',
    records:[meeting,decision,communication,proposal,terms,unrelated,risk],events:[event('board',[meeting,decision],[proposal]),event('message',[communication]),event('bid',[proposal,terms]),event('routine',[unrelated]),event('risk-event',[risk])],excluded_record_refs:[],background_passages:source};
  return {...body,index_id:contentId('combined-search-index',body)};
}

test('coded narrowing preserves complete seed owners, explicit context, conditions and nearby original source',()=>{
  const index=fixture(),p=prepareCombinedSearchCandidates({index});
  assert.deepEqual(p.primary.events.map(e=>e.event_id),['board','message']);
  assert(p.primary.records.some(r=>r.record_ref.record_id==='proposal'));
  assert(!p.primary.records.some(r=>r.record_ref.record_id==='terms'));
  assert(!p.primary.records.some(r=>r.record_ref.record_id==='unrelated'));
  assert.deepEqual(p.primary.records.find(r=>r.record_ref.record_id==='decision').value.conditions,['Unless improved.']);
  assert.deepEqual(p.primary.source_units.map(s=>s.index),[0,1,2,3]);
  for(const s of p.primary.source_units)assert.equal(s.text,index.background_passages[s.index].text);
  assert.equal(p.fallback.source_units.length,8);assert.equal(p.fallback.source_units[4].text,'Routine Party 9 diligence.');
  assert(!JSON.stringify(p).includes('AUTHOR SUMMARY MUST NOT LEAK'));
  assert.equal(p.provider_calls,0);assert.equal(p.semantic_check,'NOT_RUN');assert.equal(p.fact_acceptance,false);
});

test('explicit complete Background fallback preserves candidate permissions and legacy defaults',()=>{
  const index=fixture(),selection=prepareCombinedSearchCandidates({index});
  const original=buildCombinedSearchMeaningRequest({index,candidate_selection:selection});
  assert.deepEqual(original,buildCombinedSearchMeaningRequest({index,candidate_selection:selection,include_raw_background_fallback:false}));
  const complete=buildCombinedSearchMeaningRequest({index,candidate_selection:selection,include_raw_background_fallback:true});
  assert.deepEqual(complete.events,original.events);assert.deepEqual(complete.records,original.records);assert.deepEqual(complete.evidence,original.evidence);
  assert.deepEqual(complete.source_units,selection.fallback.source_units);assert.equal(complete.source_units.length,8);
  assert.equal(complete.retrieval.coverage.provided_source_units,8);assert.deepEqual(complete.retrieval.coverage.unprovided_source_indices,[]);
  assert.equal(complete.retrieval.coverage.complete_source_examination,false);assert.equal(complete.retrieval.coverage.raw_background_fallback_examined,false);
  assert.equal(complete.retrieval.source_context,'COMPLETE_BACKGROUND_FALLBACK');
  assert(!complete.instructions.includes('fallback is NOT supplied'));assert(complete.instructions.includes('does not establish examination or expand selected event'));
  assert.throws(()=>buildCombinedSearchMeaningRequest({index,include_raw_background_fallback:true}),/BACKGROUND_FALLBACK_OPTION_INVALID/);
  assert.throws(()=>buildCombinedSearchMeaningRequest({index,candidate_selection:selection,include_raw_background_fallback:'true'}),/BACKGROUND_FALLBACK_OPTION_INVALID/);
});

test('actor filters do not confuse a Board subject with the actor or Party 1 with Party 10',()=>{
  const index=fixture(),decision=index.records.find(r=>r.record_ref.record_id==='decision');
  assert.equal(matchesCandidateParty(decision,{mode:'EXACT_ACTOR',value:'Party 1'}),false);
  assert.equal(matchesCandidateParty(decision,{mode:'EXACT_ACTOR',value:'Metsera Board'}),true);
  assert.equal(matchesCandidateParty(decision,{mode:'SUBJECT_OR_PARTICIPANT',value:'Party 1'}),true);
  assert.equal(matchesCandidateParty({...decision,value:{decision_body:'Party 10',subject:'Party 10 proposal'}},{mode:'SUBJECT_OR_PARTICIPANT',value:'Party 1'}),false);
  assert.equal(matchesCandidateParty({...decision,value:{decision_body:'representatives of Pfizer'}},{mode:'EXACT_ACTOR',value:'Pfizer'}),false);
  const filtered=prepareCombinedSearchCandidates({index,party_filter:{mode:'EXACT_ACTOR',value:'Party 1'}});
  assert.deepEqual(filtered.primary.selection.seed_matches.map(r=>r.record_id),['communication']);
  const topic=prepareCombinedSearchCandidates({index,party_filter:{mode:'SUBJECT_OR_PARTICIPANT',value:'Party 1'}});
  assert(topic.primary.selection.seed_matches.some(r=>r.record_id==='decision'));
  assert(!topic.primary.selection.seed_matches.some(r=>r.record_id==='risk'));
});

test('wrong-party absence retains raw fallback and never means not disclosed',()=>{
  const p=prepareCombinedSearchCandidates({index:fixture(),party_filter:{mode:'EXACT_ACTOR',value:'Absent Buyer'}});
  assert.equal(p.primary.records.length,0);assert.equal(p.primary.events.length,0);
  assert.equal(p.fallback.source_units.length,8);assert.equal(p.primary.selection.completeness,'NOT_ESTABLISHED');
  assert.equal(p.primary.source_examination,'NOT_RUN');
});

test('selection has a declared generic profile, not answer hints or inferred query meaning',()=>{
  const index=fixture(),a=prepareCombinedSearchCandidates({index}),b=prepareCombinedSearchCandidates({index,question:'A differently worded question.'});
  assert.deepEqual(a.primary.selection.seed_matches,b.primary.selection.seed_matches);
  assert.equal(Object.hasOwn(a,'findings'),false);
  assert.throws(()=>prepareCombinedSearchCandidates({index,profile:'EXPECTED_SEVEN_CASES'}),/PROFILE_INVALID/);
  assert.throws(()=>prepareCombinedSearchCandidates({index,party_filter:{mode:'FUZZY',value:'Party 1'}}),/PARTY_FILTER_INVALID/);
  assert.throws(()=>prepareCombinedSearchCandidates({index,neighbour_radius:3}),/PROFILE_INVALID/);
  index.records[0].value.meeting_label='Changed';assert.throws(()=>prepareCombinedSearchCandidates({index}),/INDEX_VERSION_MISMATCH/);
});

test('Board assessments and joint advice are candidates without converting other speakers into Board decisions',()=>{
  const original=fixture(),{index_id,...body}=original;
  const add=(id,concept,value)=>{
    const row={...structuredClone(body.records.find(r=>r.record_ref.record_id==='decision')),
      record_ref:{record_id:id,concept_id:concept,record_kind:'DRAFT_PROPOSAL',occurrence_id:'board',selected_revision_id:'revision-'+id},value};
    body.records.push(row);body.events.find(e=>e.event_id==='board').members.push(row);
  };
  add('board-assessment','process.material_event',{actors:['The Board'],description:'Considered regulatory risk and the possibility of improving the proposal.'});
  add('joint-assessment','adviser.advice',{adviser:'Counsel, jointly with management and the Board',
    disclosed_substance:'Insufficient compensation for regulatory risk, but continue discussions.',substance_disclosure:'SUBSTANCE_STATED'});
  add('counsel-only','adviser.advice',{adviser:'Counsel',recipient:'The Board',
    disclosed_substance:null,substance_disclosure:'ADVICE_REPORTED_ONLY',subject:'Regulatory risk.'});
  add('buyer-assessment','process.material_event',{actors:['Party 1'],description:'The Board might improve its position.'});
  const index={...body,index_id:contentId('combined-search-index',body)},p=prepareCombinedSearchCandidates({index});
  const seeds=new Map(p.primary.selection.seed_matches.map(row=>[row.record_id,row.basis]));
  for(const id of ['board-assessment','joint-assessment','counsel-only'])assert(seeds.has(id));
  assert(!seeds.has('buyer-assessment'));
  assert(seeds.get('communication').every(reason=>!reason.startsWith('CODED_DECISION')));
  const counsel=p.primary.records.find(row=>row.record_ref.record_id==='counsel-only');
  assert.equal(counsel.value.adviser,'Counsel');
  assert.equal(counsel.value.disclosed_substance,null);
  assert.equal(counsel.value.substance_disclosure,'ADVICE_REPORTED_ONLY');
  assert(!Object.hasOwn(p,'findings'));
  assert.equal(p.primary.selection.completeness,'NOT_ESTABLISHED');
});

const reviewedDirectory=process.env.STORYLINES_REVIEWED_GROUPING_DIRECTORY||path.resolve(__dirname,
  '../.extract-runs/metsera-grouping-packets-20260913/combined-event-grouping-request:2e07149e9a7c015ac2aae21a9b61fd1f1d7bc506fc017c47a830c543fc2f8cea');
const productDirectory=path.resolve(__dirname,'../.extract-runs/combined-product-metsera-20260913');
const hasReviewedData=['fact-account.json','source-account.json','semantic-review.json','reviewed-preparation.json']
  .every(name=>fs.existsSync(path.join(reviewedDirectory,name)))&&fs.existsSync(path.join(productDirectory,'analysis'));
let savedCandidates;
function actualCandidates(){
  if(savedCandidates)return savedCandidates;
  const read=name=>JSON.parse(fs.readFileSync(path.join(reviewedDirectory,name),'utf8'));
  const facts=read('fact-account.json'),source=read('source-account.json'),review=read('semantic-review.json');
  const preparation=read('reviewed-preparation.json');
  const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
  const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
  const snapshot=createFilePhase1AStore({directory:path.join(productDirectory,'analysis'),readOnly:true})
    .getSnapshot(facts.source_binding.analysis_snapshot_id);
  const {createCombinedSearchIndex}=require('../lib/server/combined-search');
  const index=createCombinedSearchIndex({fact_account:facts,source_account:source,event_account:preparation.event_account,
    semantic_review:review,background_source:{snapshot,canonical_bytes:loadLocalSourceBundle({directory:productDirectory}).readCanonicalBytes()}});
  const question='What reasons did the Board give for rejecting or seeking improvements to a bid?';
  const candidates=prepareCombinedSearchCandidates({index,question});
  const request=buildCombinedSearchMeaningRequest({index,question,candidate_selection:candidates});
  savedCandidates={index,candidates,request,facts,preparation};
  return savedCandidates;
}

test('current source-checked Metsera reasons survive candidate narrowing across all three record kinds',{skip:!hasReviewedData},()=>{
  const {candidates,request,facts,preparation}=actualCandidates();
  const seeds=new Map(candidates.primary.selection.seed_matches.map(row=>[row.record_id,row]));
  const expected=[
    ['candidate:681f012c324793bf3ac3ddc44dcb4d4b0096326f455603030ebc648777cae5db',4,'governance.decision'],
    ['candidate:b732aea5c25bb1f2131caa17430ae038742aee3afdca3a26de67175396eb6e2b',10,'governance.decision'],
    ['candidate:7e710a70ac38d6248a829de46ded8dfd34aeccd022f0eb7a54dd134cae2138cb',22,'governance.decision'],
    ['candidate:6b076c1282cd40e0b100466a12dd4329f52b3d9894305e022151f20b108887b6',22,'governance.decision'],
    ['candidate:77ea485d0c8ee3d63ba251f18603af1aabd1b7f472e4b43cc7ac8474c34bb25c',22,'governance.decision'],
    ['candidate:8f8e5e7d936c39e045a0d6251ff4bbd76b12b95a6c8e7ca7b496a9d1804ea19d',26,'governance.decision'],
    ['candidate:81162b172e63c9cab7e603bc50c0218e9491dbd4e7d6efa458b964692ed6da7b',32,'process.material_event'],
    ['candidate:f4c030b794892f0687a7ec664c254da76d80c173f792cb05c117336d8aadfcc0',33,'governance.decision'],
    ['candidate:d406a9ceaef6184f6d7d44fa929666b9d8f0b63364cc9702be595e1e6b142405',50,'governance.decision'],
    ['candidate:b1700f5b316b0feec826a31f382446775fe56bafa10bbb80ee22fa739025e279',62,'governance.decision'],
    ['candidate:d64db5d6200e7663faa81154efbb878839dd2b5ea1a1975d0f062cb6c84eb844',67,'adviser.advice'],
    ['candidate:245a33cb4e2289dca955713f909ac1a86472abb4abc8ee05e3555893e4660bc2',72,'governance.decision'],
    ['candidate:566212de2190601992187d16d6242cef36b0549734021b5b07e4581602912034',74,'governance.decision'],
    ['candidate:7a8260ca459bd9d8a1e89f89a652762131742850b2805e64fdf1bfc8e3f8617e',86,'process.material_event'],
    ['candidate:fe1754bb853a972cb381c8906cb4855fb0a8ab2e95d8873c66946092fe616dbb',87,'governance.decision'],
    ['candidate:bdc02a0de7481e80f0bbea14179e4d3ac7d7f6967a5bead7ae8530528edea321',90,'governance.decision'],
  ];
  for(const [id,sourceIndex,concept]of expected){
    assert(seeds.has(id),`Missing candidate ${id}`);
    const record=request.records.find(row=>row.record_ref.record_id===id);
    assert(record,`Missing request record ${id}`);
    assert.equal(record.record_ref.concept_id,concept);
    assert(record.source_indices.includes(sourceIndex));
    assert.deepEqual(record.value,facts.records.find(row=>row.record_ref.record_id===id).record.value);
  }
  assert.equal(request.bindings.event_account_id,preparation.event_account.event_account_id);
  assert.equal(request.retrieval.authored_claims_included,false);
  assert.equal(candidates.fallback.source_units.length,95);
  assert.equal(candidates.primary.selection.completeness,'NOT_ESTABLISHED');
  assert.equal(candidates.provider_calls,0);
  assert.equal(candidates.semantic_check,'NOT_RUN');
  assert(!Object.hasOwn(candidates,'findings'));
});

test('Metsera later messages, adviser-only views and conditional continuation retain their actual attribution',{skip:!hasReviewedData},()=>{
  const {request,candidates}=actualCandidates(),records=new Map(request.records.map(row=>[row.record_ref.record_id,row]));
  const letterId='candidate:33531378568e2c45a6983205859ac5dcf9da19a35fea1a5bb01a073cbb0f4167';
  const decisionId='candidate:b732aea5c25bb1f2131caa17430ae038742aee3afdca3a26de67175396eb6e2b';
  const letter=records.get(letterId),decision=records.get(decisionId);
  assert.equal(letter.record_ref.concept_id,'negotiation.event');
  assert.equal(letter.value.position_owner,'Metsera');
  assert.match(letter.value.disclosed_position,/significantly undervalued/);
  assert(!decision.value.decision_action.includes('significantly undervalued'));
  assert.match(decision.value.decision_action,/continue to engage with Pfizer/);
  const meeting=request.events.find(event=>event.member_record_ids.includes(decisionId));
  const communication=request.events.find(event=>event.member_record_ids.includes(letterId));
  assert(meeting&&communication);assert.notEqual(meeting.event_id,communication.event_id);
  assert(!meeting.member_record_ids.includes(letterId));
  assert(candidates.primary.selection.seed_matches.find(row=>row.record_id===letterId).basis
    .every(reason=>!reason.startsWith('CODED_DECISION')));
  for(const id of ['candidate:4cb5c11d9fc9307b3a046c3714ec2218c5a53bd875a6a10f7c294ddc1470c54d',
    'candidate:37bbce5423d0383d4468ecc33c9bff1dc2a558449f072aafbba36cd1f32b2165']){
    const advice=records.get(id).value;
    assert.equal(advice.substance_disclosure,'ADVICE_REPORTED_ONLY');
    assert.equal(advice.disclosed_substance,null);
    assert(!/Board/.test(advice.adviser));
  }
  const joint=records.get('candidate:d64db5d6200e7663faa81154efbb878839dd2b5ea1a1975d0f062cb6c84eb844').value;
  assert.match(joint.adviser,/jointly with members of Metsera management and the Board/);
  assert.match(joint.disclosed_substance,/insufficient compensation for potential regulatory risk/);
  const continuation=records.get('candidate:77ea485d0c8ee3d63ba251f18603af1aabd1b7f472e4b43cc7ac8474c34bb25c').value;
  assert.match(continuation.decision_action,/inadequate but Metsera should continue discussions/);
  const exclusivity=records.get('candidate:d3c76cdef35bddf70319eded8a35c78689dce31932a116119a467066fd3c6914').value;
  assert.deepEqual(exclusivity.conditions,['On the assumption that satisfactory resolution could be achieved on the August 11 Party 2 Open Items','If no superior proposal emerged']);
  assert.match(exclusivity.decision_action,/negotiate the terms/);
  assert.equal(request.fact_acceptance,false);
  assert.equal(request.retrieval.coverage.complete_source_examination,false);
});
