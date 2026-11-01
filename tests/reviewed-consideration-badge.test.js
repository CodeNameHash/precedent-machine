'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {reviewedConsiderationBadge:prepare,considerationBadgeParts:parts}=require('../lib/storylines/reviewed-consideration-badge');
const review=require('../server-data/metsera-jan23-cash-word-review.json');
const fixture=()=>({review:structuredClone(review),term:structuredClone(review.term),detail:{detail_id:review.detail_id,
  event:{event_id:review.event_id},binding:{reading_revision:review.reading_revision},display_claims:[structuredClone(review.claim)],
  evidence_bank:[structuredClone(review.evidence)],fallback:{owned_records:[{concept_id:'bid.proposal',status:'STATED',
    value:structuredClone(review.record_value),references:structuredClone(review.claim.references)}]}}});
test('existing cash token is styled without replacing text or classifying mixed consideration',()=>{
  const i=fixture(),badge=prepare(i);assert(badge);
  const actual=parts({original:i.term,badge,eventId:review.event_id,revision:review.reading_revision});
  assert.equal(actual.before+actual.word+actual.after,i.term.text);
  const moved={...i.term,text:'$21.13/common share; $2 billion cash.'};
  const ordered=parts({original:i.term,rendered:moved,badge,eventId:review.event_id,revision:review.reading_revision});
  assert.equal(ordered.before+ordered.word+ordered.after,moved.text);
  assert.equal(badge.word,'cash');assert(!Object.hasOwn(badge,'payment_type'));
});
test('held, changed, missing and foreign fields do not create cash badges',()=>{
  for(const change of [i=>i.detail.binding.reading_revision='old',i=>i.detail.detail_id='old',
    i=>i.detail.fallback.owned_records[0].status='UNKNOWN',i=>i.detail.fallback.owned_records[0].held_fields=['consideration'],
    i=>i.detail.fallback.owned_records[0].references[0].owner_event_id='foreign',
    i=>i.detail.evidence_bank[0].quotation+=' changed',i=>i.term.text='Cash and stock',
    i=>i.term.text='Cash plus a contingent CVR',i=>i.detail.fallback.owned_records[0].value.consideration='unknown']){
    const i=fixture();change(i);assert.equal(prepare(i),null);
  }
  const i=fixture(),badge=prepare(i);
  assert.equal(parts({original:i.term,badge,eventId:'other',revision:review.reading_revision}),null);
  assert.equal(parts({original:i.term,badge,eventId:review.event_id,revision:'old'}),null);
});
test('timeline and history wrap only the reviewed cash word and retain the whole sentence',()=>{
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const css=require.extensions['.css'];require.extensions['.css']=m=>{m.exports=new Proxy({},{get:(_o,key)=>key});};
  try{
    const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
    const {LawyerProposalHistory}=require('../components/storylines/LawyerProposalHistory');
    const i=fixture(),badge=prepare(i),entry={event_id:review.event_id,reading_revision:review.reading_revision,
      consideration_badge:badge,values:[
        {amount:'2000000000',amount_basis:'AGGREGATE',currency:'$',origin:'SOURCE_REPORTED',source_units:[2]},
        {amount:'21.13',amount_basis:'PER_SHARE',currency:'$',origin:'SOURCE_REPORTED',source_units:[2]}],terms:[i.term]};
    const card={kind:'proposal',title:'Proposal',party:'Party 1',partyLabel:'FROM',terms:[i.term]};
    const event={id:review.event_id,date:{label:'2025-01-23'},card};
    const render=e=>renderToStaticMarkup(e);
    for(const html of [render(React.createElement(LawyerEventBody,{card,eventId:event.id,proposalEntry:entry,styles:{}})),
      render(React.createElement(LawyerProposalHistory,{events:[event],entries:new Map([[event.id,entry]])}))]){
      assert.match(html,/<span class="badge" data-consideration-word="true">cash<\/span>/);
      const plain=html.replace(/<[^>]+>/g,'');assert(plain.includes('$21.13'));assert(plain.includes('$2 billion cash.'));
      assert.equal((html.match(/>cash<\/span>/g)||[]).length,1);
    }
    entry.reading_revision='old';
    assert(!render(React.createElement(LawyerEventBody,{card,eventId:event.id,proposalEntry:entry,styles:{}})).includes('data-consideration-word'));
  }finally{if(css)require.extensions['.css']=css;else delete require.extensions['.css'];}
});
const fs=require('node:fs'),path=require('node:path');
const currentPath=path.join(__dirname,'../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
test('actual Jan23 card and history retain per-share order with one cash badge',{skip:!fs.existsSync(currentPath)},async()=>{
  const R=require('../lib/server/registered-combined-reading-runtime');
  const preview=(await R.createRegisteredCombinedReadingRuntime().readPage(R.selectionOf(R.METSERA_BOARD_VALUATIONS_20261018))).preview;
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const css=require.extensions['.css'];require.extensions['.css']=m=>{m.exports=new Proxy({},{get:(_o,key)=>key});};
  try{
    const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
    const {LawyerProposalHistory}=require('../components/storylines/LawyerProposalHistory');
    const entries=new Map(preview.presentation.proposal_history.entries.map(e=>[e.event_id,e]));
    const event=preview.draft.events.find(e=>e.id===review.event_id);
    for(const element of [React.createElement(LawyerEventBody,{card:event.card,eventId:event.id,proposalEntry:entries.get(event.id),styles:{}}),
      React.createElement(LawyerProposalHistory,{events:[event],entries})]){
      const html=renderToStaticMarkup(element);
      assert.equal((html.match(/data-consideration-word/g)||[]).length,1);
      const plain=html.replace(/<[^>]+>/g,'');assert(plain.includes('$21.13'));assert(plain.includes('$2 billion cash.'));
    }
    assert.equal([...entries.values()].filter(e=>e.consideration_badge).length,1);
    for(const e of preview.draft.events.filter(e=>entries.has(e.id)&&e.id!==event.id)){
      const html=renderToStaticMarkup(React.createElement(LawyerProposalHistory,{events:[e],entries}));
      assert(!html.includes('data-consideration-word'));
    }
  }finally{if(css)require.extensions['.css']=css;else delete require.extensions['.css'];}
});
