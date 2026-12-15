'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
const fs=require('node:fs');
const path=require('node:path');
const {builtinModules}=require('node:module');
const {readingFixture}=require('./fixtures/lawyer-reading-account.cjs');
const {inspectViewSelections}=require('../lib/storylines/lawyer-reading-selections');
const styles=new Proxy({},{get:(_object,key)=>key});
require.extensions['.css']=module=>{module.exports=styles;};
const {LawyerReadingAccount}=require('../components/storylines/LawyerReadingAccount');
const id=(kind,n)=>`${kind}:${String(n).padStart(64,'0')}`;

function row(overrides={}) {
  return {event_id:'proposal',proposal_record_id:id('candidate',1),
    calculation_record_id:id('candidate',2),metric:'MAXIMUM',value:39,currency:'$',basis:'PER_SHARE',
    qualifier:'UP_TO',label:'Up to $39.00 per share',source_units:[1],...overrides};
}
test('the client proposal chart dependency graph contains no Node-only module',()=>{
  const builtins=new Set(builtinModules.flatMap(name=>[name,name.replace(/^node:/,''),'node:'+name.replace(/^node:/,'')]));
  const visited=new Set(),stack=[require.resolve('../components/storylines/ProposalValueChart')];
  while(stack.length) {
    const filename=stack.pop();if(visited.has(filename))continue;visited.add(filename);
    const source=fs.readFileSync(filename,'utf8');
    for(const match of source.matchAll(/require\((['"])([^'"]+)\1\)/g)) {
      const request=match[2];
      assert.equal(builtins.has(request),false,`${path.relative(process.cwd(),filename)} imports ${request}`);
      if(request.startsWith('.'))stack.push(require.resolve(path.resolve(path.dirname(filename),request)));
    }
  }
});
function selections(draft,rows=[row()]) {
  const record=draft.events[0].detail.terms[0].id;
  return {draft_revision:'shared-revision',process:[],documents:[],advisers:[],proposal_chart:rows};
}
function render(sourceMode,rows) {
  const fixture=readingFixture(),proposal=fixture.draft.events.find(event=>event.id==='proposal');
  proposal.card.terms[0].emphasis='$999.00';proposal.card.terms[0].text='cash per share';
  const viewSelections=selections(fixture.draft,rows);
  return cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{...fixture,
    revision:'shared-revision',dealName:'Example / Bidder',styles,view:'proposals',sourceMode,viewSelections})));
}

test('shared proposal view uses structured chart rows and never parses proposal prose',()=>{
  const $=render('shared',[row()]);
  assert.equal($('section[aria-label="Proposal values"]').length,1);
  assert.match($('svg[aria-label="Dated proposal values"]').html(),/Up to \$39\.00 per share/);
  assert.deepEqual($('svg[aria-label="Dated proposal values"] > g > text').map((_index,node)=>$(node).text()).get(),
    ['$0','$8','$16','$24','$32','$40']);
  const empty=render('shared',[]);
  assert.equal(empty('section[aria-label="Proposal values"]').length,0);
});

test('historical proposal view keeps the explicit display-term fallback',()=>{
  const $=render('historical',undefined);
  assert.equal($('section[aria-label="Proposal values"]').length,1);
  assert.match($('svg[aria-label="Dated proposal values"]').html(),/\$999\.00 cash per share/);
});

test('view validation checks exact chart row shape, proposal event and source coverage',()=>{
  const {draft}=readingFixture(),valid=selections(draft);
  assert.deepEqual(inspectViewSelections(valid,draft,'shared-revision'),[]);
  const changes=[
    value=>{value.proposal_chart[0].extra=true;},
    value=>{value.proposal_chart[0].event_id='nda';},
    value=>{value.proposal_chart[0].source_units=[0];},
    value=>{value.proposal_chart[0].proposal_record_id='proposal';},
    value=>{value.proposal_chart[0].calculation_record_id=value.proposal_chart[0].proposal_record_id;},
    value=>{value.proposal_chart[0].metric='PREMIUM';},
    value=>{value.proposal_chart[0].qualifier='APPROXIMATE';},
    value=>{value.proposal_chart[0].basis='AGGREGATE';},
    value=>{value.proposal_chart.push({...value.proposal_chart[0]});}
  ];
  for(const change of changes) {
    const invalid=structuredClone(valid);change(invalid);
    assert.match(inspectViewSelections(invalid,draft,'shared-revision').join(' '),/proposal chart/i);
  }
});

test('historical view selections may omit chart rows while supplied chart rows are single-currency',()=>{
  const {draft}=readingFixture(),historical=selections(draft);delete historical.proposal_chart;
  assert.deepEqual(inspectViewSelections(historical,draft,'shared-revision'),[]);
  const mixed=selections(draft,[row(),row({event_id:'proposal-2',metric:'INITIAL',qualifier:'STATED',currency:'EUR'})]);
  const second=structuredClone(draft.events.find(event=>event.id==='proposal'));second.id='proposal-2';draft.events.push(second);
  assert.match(inspectViewSelections(mixed,draft,'shared-revision').join(' '),/proposal chart/i);
});

test('optional adviser attendance items match one exact displayed Board attendee',()=>{
  const {draft}=readingFixture(),valid=selections(draft);
  valid.advisers=[{adviser:'Firm',role:'Counsel',client:'Example',timing:'Start not stated',
    record_ids:[draft.events[0].detail.terms[0].id],relationship_record_ids:[draft.events[0].detail.terms[0].id],
    attendance_names:['Present'],attendance_items:[{event_id:'board',name:'Present',role:'Management',source_units:[2]}]}];
  assert.deepEqual(inspectViewSelections(valid,draft,'shared-revision'),[]);
  for(const change of [
    value=>{value.attendance_items=null;},
    value=>{value.attendance_items[0].event_id='proposal';},
    value=>{value.attendance_items[0].name='Other';},
    value=>{value.attendance_items[0].role='Other';},
    value=>{value.attendance_items[0].source_units=[1];},
    value=>{value.attendance_items[0].extra=true;},
    value=>{value.attendance_items.push(structuredClone(value.attendance_items[0]));}
  ]) {
    const invalid=structuredClone(valid.advisers[0]);change(invalid);
    const candidate={...valid,advisers:[invalid]};
    assert.match(inspectViewSelections(candidate,draft,'shared-revision').join(' '),/attendance/i);
  }
  delete valid.advisers[0].attendance_items;
  assert.deepEqual(inspectViewSelections(valid,draft,'shared-revision'),[]);
});
