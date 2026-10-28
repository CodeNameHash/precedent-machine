'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
const cheerio = require('cheerio');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => key
}); };

const {LawyerAdvisersView} = require('../components/storylines/LawyerAdvisersView');

function fixture() {
  const empty = () => ({discussion:[], advice:[], decisions:[], terms:[], follow_up:[]});
  const engagement = empty();
  engagement.terms.push({id:'engagement',topic:'Fee and other entitlements',
    text:'The letter entitled Bank A to $10 million upon merger closing.',source_units:[0]});
  const opinion = empty();
  opinion.advice.push({id:'opinion',topic:'Qualified fairness opinion',
    text:'Bank B gave a qualified opinion to the Board.',source_units:[1]});
  const work = empty();
  work.discussion.push({id:'analysis',topic:'Financial analysis',
    text:'Bank B reviewed the forecasts. Person One was discussed in the source text.',source_units:[2]});
  return {events:[
    {id:'letter',date:{label:'21 September 2025'},source_units:[0],card:{kind:'event',title:'Engagement letter',points:[]},detail:engagement},
    {id:'meeting',date:{label:'Later on 21 September 2025'},source_units:[1],card:{kind:'board',title:'Board meeting',subject:'Transaction',assessment:null,determinations:[],attendees:[
      {role:'Financial adviser',name:'Person One',source_units:[1]},
      {role:'Financial adviser',name:'Person Two',source_units:[1]}
    ]},detail:opinion},
    {id:'analysis-event',date:{label:'Date not stated'},source_units:[2],card:{kind:'event',title:'Analysis',points:[]},detail:work}
  ]};
}

function selections() {
  return [
    {adviser:'Bank A',role:'Engagement-letter recipient',client:null,
      timing:'Existing role documented on 21 September; start not stated.',record_ids:['engagement'],
      relationship_record_ids:['engagement'],attendance_names:[]},
    {adviser:'Bank B',role:'Financial adviser',client:'Target',timing:'After the IPO; exact start not stated.',
      record_ids:['analysis','opinion'],relationship_record_ids:['analysis'],attendance_names:['Person Two']}
  ];
}

function nodes(root, predicate) {
  if (!root || typeof root !== 'object') return [];
  if (typeof root.type === 'function') return nodes(root.type(root.props), predicate);
  return [...(predicate(root) ? [root] : []), ...React.Children.toArray(root.props?.children)
    .flatMap(child => nodes(child, predicate))];
}

test('generic Company client labels combine without changing saved roles or named clients',()=>{
  const base=selections()[1];
  const rows=['Company','the Company','Buyer','The Buyer','Company Holdings','the Company Holdings']
    .map(client=>({...structuredClone(base),client}));
  const original=structuredClone(rows);
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{draft:fixture(),selections:rows})));
  assert.equal($('[data-client-group]').length,5);
  assert.equal($('[data-adviser-card][data-client="Company"]').length,1);
  assert.deepEqual(rows,original);
});

test('client cards contain compact adviser rows with all extra information beneath closed Details controls',()=>{
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{
    draft:fixture(),selections:selections()})));
  assert.equal($('[data-client-group]').length,2);
  for(const card of $('[data-adviser-card]').toArray()){
    const row=$(card),details=row.children('[data-adviser-details]');
    assert.equal(details.length,1);assert.equal(details.attr('open'),undefined);
    assert.equal(details.children('summary').text(),'Details');
    assert.equal(row.children('dl').length,0);
    assert.equal(details.find('.meta').length,1);
    assert.equal(details.find('.details').length,1);
  }
});

test('adviser cards use explicit client relationships and keep null clients neutral', () => {
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,
    {draft:fixture(),selections:selections(),onOpen() {},onSource() {}})));
  assert.equal($('[data-adviser-card]').length,2);
  assert.equal($('[data-client-group="Target"] [data-adviser-card="Bank B"]').length,1);
  assert.equal($('[data-client-group="undisclosed"] [data-adviser-card="Bank A"]').length,1);
  assert.equal($('[data-client-group]').first().find('h2').text(),'Target');
  assert.equal($('[data-client-group="undisclosed"] h2').text(),'Client not stated');
  assert.equal($('[data-relationship-arrow]').length,0);
});

test('one adviser card combines disclosed roles for the same client without duplicating work or attendance',()=>{
  const rows=selections();rows.push({...rows[1],role:'Underwriter in Target’s initial public offering'});
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,
    {draft:fixture(),selections:rows})));
  const card=$('[data-client-group="Target"] [data-adviser-card="Bank B"]');
  assert.equal(card.length,1);assert.match(card.text(),/Financial adviser/);assert.match(card.text(),/IPO underwriter/);
  assert.match(card.text(),/Underwriter in Target’s initial public offering/);
  assert.equal(card.find('[data-action="open-record"]').length,2);
  assert.equal(card.find('[data-action="open-attendance"]').length,1);
  assert.equal(card.find('details[open]').length,0);
});

test('the same adviser disclosed for different clients remains in each separate client group',()=>{
  const rows=[selections()[1],{...selections()[1],client:'Buyer'}];
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,
    {draft:fixture(),selections:rows})));
  assert.equal($('[data-client-group]').length,2);
  assert.equal($('[data-client-group="Target"] [data-adviser-card="Bank B"]').length,1);
  assert.equal($('[data-client-group="Buyer"] [data-adviser-card="Bank B"]').length,1);
});

test('supplied timing and selected record wording remain verbatim without payment invention', () => {
  const html=renderToStaticMarkup(React.createElement(LawyerAdvisersView,
    {draft:fixture(),selections:selections(),onOpen() {},onSource() {}}));
  assert.match(html,/Existing role documented on 21 September; start not stated\./);
  assert.match(html,/After the IPO; exact start not stated\./);
  assert.match(html,/The letter entitled Bank A to \$10 million upon merger closing\./);
  assert.doesNotMatch(html,/was paid|has received|payment received/i);
  assert.match(html,/Event or discussion date.*21 September 2025/);
  assert.match(html,/Event or discussion date.*Date not stated/);
});

test('attendance uses only supplied names that exactly match structured attendees', () => {
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,
    {draft:fixture(),selections:selections(),onOpen() {},onSource() {}})));
  const attendance=$('[data-attendance]');
  assert.match(attendance.text(),/Person Two/);
  assert.doesNotMatch(attendance.text(),/Person One/);
  assert.match(attendance.text(),/Later on 21 September 2025/);
});

test('role dates do not claim a formal engagement date', () => {
  const selected=selections();
  selected[0].timing='25 June 2024';
  selected[0].role='Providing financial advice at the Company’s request';
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,
    {draft:fixture(),selections:selected,onOpen() {},onSource() {}})));
  assert.match($('dt').text(),/Role timing/);
  assert.doesNotMatch($('dt').text(),/Engagement timing/);
  assert.match($.text(),/25 June 2024/);
  assert.match($.text(),/Providing financial advice/);
});

test('shared attendance selects exact meetings rather than every identical attendee name',()=>{
  const draft=fixture(),later=structuredClone(draft.events[1]);later.id='later';
  later.card.attendees.forEach(row=>{row.source_units=[2];});draft.events.push(later);
  const selected=selections();selected[1].attendance_items=[{event_id:'meeting',name:'Person Two',
    role:'Financial adviser',source_units:[1]}];
  const tree=LawyerAdvisersView({draft,selections:selected});
  assert.equal(nodes(tree,node=>node.props?.['data-action']==='open-attendance').length,1);
  selected[1].attendance_items=[];
  assert.equal(nodes(LawyerAdvisersView({draft,selections:selected}),node=>node.props?.['data-action']==='open-attendance').length,0);
});

test('attendance-only adviser rows preserve exact names and sources without inventing an engagement',()=>{
  const draft=fixture();draft.events[1].card.attendees[0]={name:'Representatives of Counsel A',role:'Legal counsel to the Company',source_units:[1]};
  const selected=[{kind:'ATTENDANCE_ONLY',adviser:'Representatives of Counsel A',client:null,
    role:'Legal counsel to the Company',record_ids:[],relationship_record_ids:[],
    attendance_items:[{event_id:'meeting',name:'Representatives of Counsel A',role:'Legal counsel to the Company',source_units:[1]}]}];
  const opened=[],sourced=[],tree=LawyerAdvisersView({draft,selections:selected,
    onOpen:(...args)=>opened.push(args),onSource:(...args)=>sourced.push(args)});
  const $=cheerio.load(renderToStaticMarkup(tree));
  assert.equal($('[data-adviser-card] h3').text(),'Representatives of Counsel A');
  assert.equal($('[data-client-group] h2').text(),'Client not stated');
  assert.equal($('[data-relationship="attendance-only"]').length,1);
  assert.doesNotMatch($.text(),/Engagement timing|Role and engagement details|Work and opinions/);
  assert.match($.text(),/Legal counsel to the Company/);
  assert.equal($('details[open]').length,0);
  nodes(tree,node=>node.props?.['data-action']==='open-attendance')[0].props.onClick();
  nodes(tree,node=>node.props?.['data-action']==='source-attendance')[0].props.onClick();
  assert.deepEqual(opened,[['meeting']]);assert.deepEqual(sourced,[['meeting',[1]]]);
});

test('attendance-only rows do not attach themselves to an engagement with the same displayed name',()=>{
  const row=selections()[0],rows=[row,{kind:'ATTENDANCE_ONLY',adviser:row.adviser,client:null,
    role:'Financial adviser',attendance_items:[],record_ids:[],relationship_record_ids:[]}];
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerAdvisersView,{draft:fixture(),selections:rows})));
  assert.equal($('[data-adviser-card="Bank A"]').length,2);
  assert.equal($('[data-relationship="attendance-only"] [data-action="open-record"]').length,0);
});

test('typed adviser identity shows exact client, role and source without requiring generated prose',()=>{
  const selected=[{kind:'TYPED_IDENTITY',adviser:'Counsel A LLP',client:'Target',role:'Legal counsel to Target',
    timing:'Exact timing not stated',record_ids:[],relationship_record_ids:[],attendance_names:[],attendance_items:[],
    identity_item:{record_id:'selected-engagement',event_id:'meeting',source_units:[1]}}];
  const opened=[],sourced=[],tree=LawyerAdvisersView({draft:fixture(),selections:selected,
    onOpen:(...args)=>opened.push(args),onSource:(...args)=>sourced.push(args)});
  const $=cheerio.load(renderToStaticMarkup(tree));
  assert.equal($('[data-client-group="Target"] h3').text(),'Counsel A LLP');
  assert.match($.text(),/Legal counsel to Target/);assert.match($.text(),/Exact timing not stated/);
  assert.doesNotMatch($.text(),/Work and opinions|21 September|Client not stated/);
  nodes(tree,node=>node.props?.['data-action']==='open-record')[0].props.onClick();
  nodes(tree,node=>node.props?.['data-action']==='source-record')[0].props.onClick();
  assert.deepEqual(opened,[['meeting']]);assert.deepEqual(sourced,[['meeting',[1]]]);
});

test('record and attendance controls retain exact event, record and source identities', () => {
  const opened=[],sourced=[];
  const tree=LawyerAdvisersView({draft:fixture(),selections:[selections()[1]],
    onOpen:(...args)=>opened.push(args),onSource:(...args)=>sourced.push(args)});
  nodes(tree,node=>node.props?.['data-action']==='open-record')[0].props.onClick();
  nodes(tree,node=>node.props?.['data-action']==='source-record')[0].props.onClick();
  nodes(tree,node=>node.props?.['data-action']==='open-attendance')[0].props.onClick();
  nodes(tree,node=>node.props?.['data-action']==='source-attendance')[0].props.onClick();
  assert.deepEqual(opened,[['analysis-event','analysis'],['meeting']]);
  assert.deepEqual(sourced,[['analysis-event',[2]],['meeting',[1]]]);
});

test('missing selections do not infer advisers, opinions or attendance from draft text', () => {
  const html=renderToStaticMarkup(React.createElement(LawyerAdvisersView,
    {draft:fixture(),selections:null,onOpen() {},onSource() {}}));
  assert.match(html,/Adviser selections are unavailable/);
  assert.doesNotMatch(html,/Bank A|Bank B|Person One|Person Two|fairness opinion/i);
});

test('the dedicated layout has a 390-pixel containment rule', () => {
  const css=fs.readFileSync(path.join(__dirname,'../components/storylines/LawyerAdvisersView.module.css'),'utf8');
  assert.match(css,/@media\(max-width:430px\)/);
  assert.match(css,/max-width:100%/);
  assert.match(css,/overflow-wrap:anywhere/);
});

const savedTopics=path.join(__dirname,'../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/20b7de5b91f8f6b55af6bf70df6182d896d6223a644f2c24adb6650c9f06ab82.json');
test('saved20b7 adviser cards retain qualified work, exact attendance and unknown appointment dates',{skip:!fs.existsSync(savedTopics)},()=>{
  const saved=JSON.parse(fs.readFileSync(savedTopics)),opened=[],sourced=[];
  const tree=LawyerAdvisersView({draft:saved.draft,selections:saved.viewSelections.advisers,
    onOpen:(...args)=>opened.push(args),onSource:(...args)=>sourced.push(args)});
  const $=cheerio.load(renderToStaticMarkup(tree));
  const cases=[['Goldman Sachs','Metsera',3],['Guggenheim Securities','Metsera',1],
    ['Paul, Weiss, Rifkind, Wharton & Garrison LLP','Metsera',15],['Wachtell, Lipton, Rosen & Katz','Pfizer',0]];
  for(const [adviser,client,count] of cases){
    const card=$('[data-client-group="'+client+'"] [data-adviser-card="'+adviser+'"]');
    assert.equal(card.length,1,adviser);assert.equal(card.find('[data-action="open-attendance"]').length,count);
    assert.equal(card.find('details[open]').length,0);assert.match(card.text(),/Exact timing not stated/);
  }
  const works=[['Goldman Sachs','9f452cb448c2d0688e5488d02b2434bc295e06460ae935f8e6b3b1c423f325b0',22],
    ['Goldman Sachs','cc2a01627943dc81e4fc794ece7b43bd98dafa335581445b8000642282895ca2',91],
    ['Guggenheim Securities','cc2a01627943dc81e4fc794ece7b43bd98dafa335581445b8000642282895ca2',91],
    ['Goldman Sachs','f0e0d9945511dd1f035783fc065aa2b2fe5240747d54924c15dec8d01103fa69',91],
    ['Guggenheim Securities','5a1dcb94eed9567bcc615ced84d6947067789198d1312cf9360b0d538be8b0e9',91],
    ['Paul, Weiss, Rifkind, Wharton & Garrison LLP','ab3051bfb63ef4995adfdbf3dd2ec912f0b58a646700935ec63ce794f085da3b',61]];
  for(const [adviser,suffix,index] of works){
    const id='combined-event-claim:'+suffix;
    const event=saved.draft.events.find(event=>Object.values(event.detail).some(rows=>Array.isArray(rows)&&rows.some(row=>row.id===id)));
    const record=Object.values(event.detail).flat().find(row=>row?.id===id);
    assert(saved.viewSelections.advisers.some(row=>row.adviser===adviser&&row.record_ids.includes(id)));
    assert($('[data-adviser-card="'+adviser+'"]').text().includes(record.text));
    assert(record.source_units.includes(index));
  }
  for(const control of nodes(tree,node=>['open-record','open-attendance'].includes(node.props?.['data-action'])))control.props.onClick();
  for(const control of nodes(tree,node=>['source-record','source-attendance'].includes(node.props?.['data-action'])))control.props.onClick();
  for(const [,suffix] of works){
    const id='combined-event-claim:'+suffix,event=saved.draft.events.find(event=>Object.values(event.detail).flat().some(row=>row?.id===id));
    const record=Object.values(event.detail).flat().find(row=>row?.id===id);
    assert(opened.some(args=>JSON.stringify(args)===JSON.stringify([event.id,id])));
    assert(sourced.some(args=>JSON.stringify(args)===JSON.stringify([event.id,record.source_units])));
  }
  for(const adviser of saved.viewSelections.advisers)for(const item of adviser.attendance_items||[]){
    assert(opened.some(args=>JSON.stringify(args)===JSON.stringify([item.event_id])));
    assert(sourced.some(args=>JSON.stringify(args)===JSON.stringify([item.event_id,item.source_units])));
  }
  const recordBySuffix=suffix=>saved.draft.events.flatMap(event=>Object.values(event.detail).flat()).find(row=>row?.id==='combined-event-claim:'+suffix);
  assert(!$('[data-adviser-card="Goldman Sachs"]').text().includes(recordBySuffix('5a1dcb94eed9567bcc615ced84d6947067789198d1312cf9360b0d538be8b0e9').text));
  assert(!$('[data-adviser-card="Guggenheim Securities"]').text().includes(recordBySuffix('f0e0d9945511dd1f035783fc065aa2b2fe5240747d54924c15dec8d01103fa69').text));
  for(const [eventId,recordId] of opened){const event=saved.draft.events.find(row=>row.id===eventId);assert(event);
    if(recordId)assert(Object.values(event.detail).flat().some(row=>row?.id===recordId));}
  for(const [eventId,indices] of sourced){assert(saved.draft.events.some(row=>row.id===eventId));assert(indices.every(index=>saved.sourceUnits.some(row=>row.index===index)));}
  assert.equal($('[data-adviser-card*="BofA"]').length,0);
  const docs=saved.viewSelections.documents.flatMap(row=>row.record_ids);
  assert(docs.includes('combined-event-claim:18fb9d7c8f7ca3818b653d44fce66c2257b0bdd72b36ef70531eb8d1423af93b'));
  const {LawyerDocumentsView}=require('../components/storylines/LawyerDocumentsView');
  const documents=cheerio.load(renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft:saved.draft,selections:saved.viewSelections.documents})));
  const negative=recordBySuffix('18fb9d7c8f7ca3818b653d44fce66c2257b0bdd72b36ef70531eb8d1423af93b');
  assert(documents.text().includes(negative.text));assert.match(negative.text,/not engaged to, and did not/);
});
