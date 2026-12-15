'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sourceBoundMergerDraft}=require('../lib/storylines/document-draft-identity');
function event(text){return {card:{kind:'proposal',title:'Counsel’s revised draft'},source_units:[2],
  detail:{discussion:[{id:'claim',source_units:[2],text}]}};}

test('a source-bound draft exchange is recognised without relying on its shortened title',()=>{
  assert.equal(sourceBoundMergerDraft(event('Counsel sent the revised Merger Agreement draft to buyer counsel.')),true);
  for(const text of ['Counsel sent a revised NDA draft.','Counsel proposed a 3.5% termination fee.',
    'The board reviewed a draft Merger Agreement.'])assert.equal(sourceBoundMergerDraft(event(text)),false);
});

test('unbound, foreign-source and non-proposal draft mentions cannot join document history',()=>{
  const row=event('Counsel sent a revised Merger Agreement draft.');
  row.detail.discussion[0].source_units=[];assert.equal(sourceBoundMergerDraft(row),false);
  row.detail.discussion[0].source_units=[3];assert.equal(sourceBoundMergerDraft(row),false);
  row.detail.discussion[0].source_units=[2];row.card.kind='board';assert.equal(sourceBoundMergerDraft(row),false);
});

test('hydrated structured subject can prove a shortened draft title when its reference is owned',()=>{
  const row={card:{kind:'proposal',title:'Counsel delivers revised draft proposing different fees'},source_units:[71],
    detail:{discussion:[{id:'claim',source_units:[71],text:'Counsel delivers revised draft proposing different fees'}]},
    id:'occurrence:oct28',preparedDetail:{proposal:{current:{event:{subjects:[{status:'STATED',
      value:'Delivery of a revised draft Merger Agreement containing revised termination fees',references:[{record_ref:{
        occurrence_id:'occurrence:oct28',record_kind:'DRAFT_PROPOSAL',owner_event_id:'occurrence:oct28'},source_indices:[71]}]}]}}}}};
  row.detail.discussion[0].source_units=[71];
  assert.equal(sourceBoundMergerDraft(row),true);
  row.preparedDetail.proposal.current.event.subjects[0].references[0].source_indices=[72];
  assert.equal(sourceBoundMergerDraft(row),false);
  row.preparedDetail.proposal.current.event.subjects[0].references[0].source_indices=[71];
  row.preparedDetail.proposal.current.event.subjects[0].references[0].record_ref.record_kind='OTHER';
  assert.equal(sourceBoundMergerDraft(row),false);
  row.preparedDetail.proposal.current.event.subjects[0].references[0].record_ref.record_kind='DRAFT_PROPOSAL';
  row.preparedDetail.proposal.current.event.subjects[0].value='Open termination fee amounts in the revised draft Merger Agreement';
  assert.equal(sourceBoundMergerDraft(row),true);
});
