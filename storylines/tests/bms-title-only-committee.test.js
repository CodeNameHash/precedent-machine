'use strict';
const fs=require('node:fs'),path=require('node:path'),test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
const file=path.resolve(__dirname,'../.extract-runs/bms-2seventy-reading-assembled-sol-20261110/basis.json');
const ids=['occurrence:8872b8b2a5092e6a490e9233e77188d8a643e25145a7985572b4e6264b9242df','occurrence:bef6a72258784d4ca74577427ec9559a1c884732e893658b90dd9a5c7ccbb2f8'];
function fixture(t){if(!fs.existsSync(file)){t.skip('Private assembled reading unavailable');return null;}return JSON.parse(fs.readFileSync(file));}
function seal(basis){const {layout_id,...body}=basis.layout;basis.layout={...body,layout_id:contentId('combined-lawyer-reading-layout',body)};}
test('two named committee meetings render only their supported title and source warning',t=>{
  const basis=fixture(t);if(!basis)return;const result=createCombinedLawyerReadingDraft(basis);
  for(const id of ids){const event=result.draft.events.find(row=>row.id===id);assert(event);assert.equal(event.card.kind,'board');
    assert.equal(event.card.title,'Transaction Committee meets');assert.deepEqual(event.card.attendees,[]);assert.deepEqual(event.card.determinations,[]);
    assert.equal(event.reading_limitations.length,1);assert.match(event.reading_limitations[0],/only owned record/);
    const own=basis.event_account.events.find(row=>row.event_id===id);assert.equal(own.members.length,1);assert.equal(own.members[0].record_ref.concept_id,'meeting.occurrence');}
});
test('named committee exception still requires coverage warning and title evidence',t=>{
  const basis=fixture(t);if(!basis)return;
  for(const id of ids){
    const noWarning=structuredClone(basis);noWarning.layout.events.find(row=>row.event_id===id).reading_limitations=[];seal(noWarning);
    assert.throws(()=>createCombinedLawyerReadingDraft(noWarning),/BOARD_CARD_CLAIM_REQUIRED/);
    const noTitle=structuredClone(basis);delete noTitle.layout.events.find(row=>row.event_id===id).title_claim_id;seal(noTitle);
    assert.throws(()=>createCombinedLawyerReadingDraft(noTitle),/BOARD_CARD_CLAIM_REQUIRED/);
  }
});
test('title-only board cards keep their title without offering an empty expansion',()=>{
  const styles=new Proxy({},{get:(_target,key)=>key});
  const card={kind:'board',title:'Transaction Committee meets',attendees:[],determinations:[]};
  const original=structuredClone(card);
  const html=renderToStaticMarkup(React.createElement(LawyerEventBody,{card,styles}));
  assert.match(html,/Transaction Committee meets/);assert.doesNotMatch(html,/<details|See more detail/);
  for(const extra of [{subject:'Discussed strategic alternatives'},
    {determinations:[{text:'Directed management to continue negotiations',record_ids:[],source_units:[]}]},
    {assessment:'Considered the proposal inadequate'}]){
    const detailed=renderToStaticMarkup(React.createElement(LawyerEventBody,{card:{...card,...extra},styles}));
    assert.match(detailed,/<details/);assert.match(detailed,/See more detail/);
  }
  assert.deepEqual(card,original);
});
