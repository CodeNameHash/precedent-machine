'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,id}=require('./helpers/combined-event-detail-fixture');
const {createCombinedEventDetailPreparation}=require('../lib/server/combined-event-detail');
const detail=input=>createCombinedEventDetailPreparation(input).getEventDetail(id('occurrence',2));
test('exact unique selected source anchor displays premium without changing its reference or ownership',()=>{
 const input=fixture({calculationSourceAnchor:{}}),before=structuredClone(input);
 const row=detail(input).proposal.calculations.find(row=>row.calculation_kind==='PREMIUM');
 assert.equal(row.value.related_event_references[0].kind,'SOURCE_ANCHOR');
 assert.equal(row.result.amount,'64');assert.deepEqual(input,before);
});
test('ambiguous, missing and foreign calculation anchors stay unassociated without blocking valid proposal details',()=>{
 for(const [options,reason]of [[{calculationSourceAnchor:{},ambiguousCalculationAnchor:true},'AMBIGUOUS_TARGET'],
  [{calculationSourceAnchor:{},ambiguousCalculationAnchor:true,candidateBeforeSourceAnchor:true},'AMBIGUOUS_TARGET'],
  [{calculationSourceAnchor:{evidence_span_id:id('evidence-span',99)}},'EVIDENCE_NOT_SELECTED'],
  [{calculationSourceAnchor:{source_unit_id:id('source-unit',1)}},'SOURCE_BINDING_MISMATCH'],
  [{calculationSourceAnchor:{document_id:'b'.repeat(64)}},'SOURCE_BINDING_MISMATCH']]){
  const input=fixture(options),prepared=createCombinedEventDetailPreparation(input),current=prepared.getEventDetail(id('occurrence',2));
  assert(!current.proposal.calculations.some(row=>row.calculation_kind==='PREMIUM'));
  assert(current.proposal.calculations.some(row=>row.calculation_kind==='CONSIDERATION'));
  assert.equal(current.proposal.calculation_reference_diagnostics.scope,'SELECTED_ACCOUNT_NOT_EVENT_OWNERSHIP');
  assert.equal(current.proposal.calculation_reference_diagnostics.issues[0].reason,reason);
  assert.equal(prepared.getEventDetail(id('occurrence',1)).proposal.current.consideration.value,'$40 per share plus up to $10 CVR.');
 }
});
test('held premium remains excluded and prior candidate reference still displays unchanged',()=>{
 const input=fixture({calculationSourceAnchor:{},heldCalculation:true}),before=structuredClone(input);
 assert(!detail(input).proposal.calculations.some(row=>row.calculation_kind==='PREMIUM'));assert.deepEqual(input,before);
 const prior=detail(fixture()).proposal.calculations.find(row=>row.calculation_kind==='PREMIUM');
 assert.equal(prior.value.related_event_references[0].kind,'CANDIDATE');assert.equal(prior.result.amount,'64');
});
test('public unresolved-reference diagnostic excludes arbitrary raw data and UI does not assign it to the event',()=>{
 const input=fixture({calculationSourceAnchor:{private_source_text:'PRIVATE_SENTINEL',document_id:{raw:'PRIVATE_DOCUMENT'}}});
 const result=detail(input),diagnostic=result.proposal.calculation_reference_diagnostics;
 assert.equal(diagnostic.issues[0].reason,'REFERENCE_SHAPE_INVALID');
 assert(!JSON.stringify(diagnostic).includes('PRIVATE_'));
 assert.deepEqual(Object.keys(diagnostic.issues[0].reference).sort(),['concept_id','evidence_span_id','kind','source_unit_id']);
 assert(!Object.hasOwn(diagnostic.issues[0],'owner_event_id'));
 const adapted=require('../components/storylines/LawyerEventDetails').adaptCombinedEventDetail(result,id('occurrence',2));
 assert(!Object.hasOwn(adapted.proposal,'calculation_reference_diagnostics'));
 assert(!adapted.proposal.calculations.some(row=>row.calculation_kind==='PREMIUM'));
});
