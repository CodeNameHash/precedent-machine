'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerProposalHistory,proposalHistoryGroups,proposalHistoryPresentation,orderedConsiderationTerm}=require('../components/storylines/LawyerProposalHistory');
const h=React.createElement;
function fixture(){return [
  {id:'one',date:{label:'Earlier in May'},card:{kind:'proposal',title:'Non-binding offer',partyLabel:'FROM',party:'Party A',terms:[
    {label:'Consideration',prefix:'Up to',emphasis:'$20',text:'per share in stock, including a contingent right.',previous:'Previously $18',record_ids:['claim-1'],source_units:[1]},
    {label:'Condition',prefix:'',emphasis:'Subject to',text:'financing and confirmatory diligence.',record_ids:['claim-2'],source_units:[1]},
    {label:'Other term',prefix:'',emphasis:'',text:'No commitment to use efforts to reach the milestone.',record_ids:['claim-3'],source_units:[2]}],note:'Not an executed agreement.'}},
  {id:'two',date:{label:'Date not stated'},card:{kind:'proposal',title:'Oral indication',party:'Party B',partyLabel:'FROM',terms:[{label:'Consideration',prefix:'',emphasis:'',text:'Amount not stated.'}],note:null}},
  {id:'three',date:{label:'Later in May'},card:{kind:'proposal',title:'Revised offer',party:'Party A',partyLabel:'FROM',terms:[{label:'Consideration',prefix:'',emphasis:'$21',text:'per share'}],note:null}},
  {id:'four',date:{label:'Later in May'},card:{kind:'proposal',title:'Target counterproposal',party:'Target',partyLabel:'FROM',terms:[{label:'Consideration',prefix:'',emphasis:'$23',text:'per share'}],note:null}},
  {id:'five',date:{label:'May to June'},card:{kind:'proposal',title:'Discuss proposed milestones',party:'Target and Party A',partyLabel:'BETWEEN',terms:[{label:'Other term',prefix:'',emphasis:'',text:'Proposed dates remain conditional.'}],note:null}},
  {id:'other',card:{kind:'event',title:'Not a proposal'}}
];}
function nodes(element,predicate){
  if(!element||typeof element!=='object')return [];
  if(typeof element.type==='function')return nodes(element.type(element.props),predicate);
  return [...(predicate(element)?[element]:[]),...React.Children.toArray(element.props?.children).flatMap(child=>nodes(child,predicate))];
}
function text(element){if(element===null||element===undefined||typeof element==='boolean')return '';
  if(typeof element!=='object')return String(element);
  if(typeof element.type==='function')return text(element.type(element.props));
  return React.Children.toArray(element.props?.children).map(text).join('');}
test('groups literal saved parties without alias merging, inferred bidders or date sorting',()=>{
  const events=fixture(),before=structuredClone(events),groups=proposalHistoryGroups(events);
  assert.deepEqual(groups.map(g=>[g.party,g.events.map(e=>e.id)]),[['Party A',['one','three']],['Party B',['two']],['Target',['four']],['Target and Party A',['five']]]);
  assert.deepEqual(events,before);
  const aliases=[events[0],{...events[2],card:{...events[2].card,party:'party a'}}];
  assert.equal(proposalHistoryGroups(aliases).length,2);
});
test('all saved consideration, conditions, previous values and notes remain visible and source-bound',()=>{
  const tree=h(LawyerProposalHistory,{events:fixture()}),html=renderToStaticMarkup(tree);
  for(const value of ['Up to','financing and confirmatory diligence.','No commitment to use efforts to reach the milestone.',
    'Not an executed agreement.','Previously $18','Amount not stated.','Proposed dates remain conditional.','Earlier in May','Date not stated','BETWEEN'])assert(text(tree).includes(value));
  assert.match(html,/data-record-ids="claim-2" data-source-units="1"/);
  const dls=nodes(tree,n=>n.type==='dl');assert.equal(dls.filter(n=>n.props.className==='consideration').length,4);
  assert.equal(dls.filter(n=>n.props.className==='conditions').length,2);
  assert.doesNotMatch(html,/increased|delta|unchanged terms|distinct bidders/i);
});
test('whole items open the existing event, keyboard activation and panel return IDs remain exact',()=>{
  const events=fixture(),opened=[],tree=h(LawyerProposalHistory,{events,selectedEventId:'three',onOpen:event=>opened.push(event)});
  const rows=nodes(tree,n=>n.type==='article');assert.equal(rows.length,5);
  assert.equal(rows.find(row=>row.props.id==='lawyer-event-three').props['aria-expanded'],true);
  assert(rows.every(row=>row.props['aria-controls']==='lawyer-reading-panel'&&row.props.tabIndex===0));
  const row=rows[0];row.props.onClick();let prevented=0;
  for(const key of ['Enter',' ','Escape'])row.props.onKeyDown({key,preventDefault:()=>prevented++});
  assert.deepEqual(opened,[events[0],events[0],events[0]]);assert.equal(prevented,2);
});
test('unknown party and empty, loading and failed query states remain distinct',()=>{
  const event=fixture()[0];event.card.party=null;
  assert.match(text(h(LawyerProposalHistory,{events:[event]})),/Party not stated/);
  assert.match(text(h(LawyerProposalHistory,{})),/No matching proposals or indications/);
  for(const props of [{loading:true},{error:'Search failed'}])assert.doesNotMatch(text(h(LawyerProposalHistory,props)),/No matching/);
});
test('Account uses compact history below the chart only in Proposals, retaining the same event anchors',()=>{
  const {LawyerReadingAccount}=require('../components/storylines/LawyerReadingAccount');
  const fixture=require('./fixtures/lawyer-reading-account.cjs').readingFixture();
  const props={...fixture,revision:'test',dealName:'Example Company / Bidder',styles:new Proxy({},{get:(_target,key)=>key})};
  const proposal=renderToStaticMarkup(h(LawyerReadingAccount,{...props,view:'proposals'}));
  assert(proposal.indexOf('aria-label="Proposal values"')<proposal.indexOf('aria-label="Proposal history by party"'));
  assert.equal((proposal.match(/id="lawyer-event-proposal"/g)||[]).length,1);
  assert.match(proposal,/cash CVR per share/);assert.doesNotMatch(proposal,/id="lawyer-event-board"/);
  const timeline=renderToStaticMarkup(h(LawyerReadingAccount,{...props,view:'timeline'}));
  assert.doesNotMatch(timeline,/Proposal history by party/);assert.match(timeline,/id="lawyer-event-proposal"/);
});
const file='.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/5da709e4e4675dd48b80faea828eeb3836526c16cd25a71463a52d53dd101b29.json';
test('actual saved proposal cards retain every term and original event ID without chart calculations',{skip:!fs.existsSync(file)},()=>{
  const events=JSON.parse(fs.readFileSync(file)).draft.events.filter(e=>e.card.kind==='proposal'),before=structuredClone(events);
  const tree=h(LawyerProposalHistory,{events}),rows=nodes(tree,n=>n.type==='article');assert.equal(rows.length,events.length);
  for(const event of events){const row=rows.find(n=>n.props.id==='lawyer-event-'+event.id),rendered=text(row);assert(row);
    assert(rendered.includes(event.date.label));assert(rendered.includes(event.card.title));
    for(const term of event.card.terms)for(const field of ['label','prefix','emphasis','text','previous'])if(term[field])assert(rendered.includes(term[field]),field+': '+term[field]);
    if(event.card.note)assert(rendered.includes(event.card.note));
  }
  assert.deepEqual(events,before);assert.equal(proposalHistoryGroups(events).length,5);
});

test('extra history membership requires current exact presentation, never a counterproposal title',()=>{
  const events=fixture(),extra={id:'extra',date:{label:'Day unknown'},card:{kind:'event',title:'Counterproposal',points:[]},reading_limitations:[]};
  events.push(extra);
  const entry={event_id:'extra',party:'Target',party_label:'FROM',values:[],terms:[],note:null};
  const metadata={reading_revision:'current',entries:[entry]};
  assert.equal(proposalHistoryGroups(events).flatMap(g=>g.events).length,5);
  const entries=proposalHistoryPresentation(events,metadata,'current');
  assert.equal(proposalHistoryGroups(events,entries).flatMap(g=>g.events).length,6);
  for(const invalid of [{...metadata,reading_revision:'old'},{...metadata,entries:[entry,entry]},
    {...metadata,entries:[{...entry,event_id:'missing'}]}])assert.equal(proposalHistoryPresentation(events,invalid,'current').size,0);
});

test('typed amounts allow lossless per-share-first order without duplicating or rewriting qualifiers',()=>{
  const term={label:'Consideration',text:'Approximately $4.5 billion aggregate cash, reported as $39.51 per Example common share.',source_units:[2],record_ids:['claim']};
  const values=[{amount:'4500000000',amount_basis:'AGGREGATE',currency:'$',origin:'SOURCE_REPORTED',source_units:[2]},
    {amount:'39.51',amount_basis:'PER_SHARE',currency:'$',origin:'SOURCE_REPORTED',source_units:[2]}];
  const ordered=orderedConsiderationTerm(term,values);
  assert.equal(ordered.text,'$39.51 per Example common share; Approximately $4.5 billion aggregate cash.');
  assert.equal(orderedConsiderationTerm(term,[{...values[0],amount:'4500000001'},values[1]]),term);
  assert.equal(orderedConsiderationTerm(term,values.map(row=>({...row,currency:'£'}))),term);
  assert.equal(orderedConsiderationTerm(term,values.map(row=>({...row,origin:'CALCULATED'}))),term);
  const conditional={...term,text:term.text.replace('aggregate cash','aggregate cash subject to financing')};
  assert(orderedConsiderationTerm(conditional,values).text.includes('subject to financing'));
  const range={...term,text:term.text.replace('$39.51','$39.51–$40')};assert.equal(orderedConsiderationTerm(range,values),range);
  assert.equal(orderedConsiderationTerm(term,[...values,values[0]]),term);
  assert.equal(orderedConsiderationTerm(term,values.map(row=>({...row,source_units:[99]}))),term);
  assert.equal(orderedConsiderationTerm({...term,source_units:[]},values).text,term.text);
  assert.deepEqual(ordered.record_ids,term.record_ids);assert.deepEqual(ordered.source_units,term.source_units);
  for(const text of ['Up to $39 per share: $34 upfront cash plus a CVR for up to $5.',
    '$4.5 billion cash and stock, reported as $39.51 upfront plus $5 CVR per share.',
    '$4.5 billion cash, reported as a $39.51 million fee.']){
    const complex={...term,text};assert.equal(orderedConsiderationTerm(complex,values),complex);
  }
});

test('timeline and proposal history use the same exact source-bound consideration order',()=>{
  const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
  const event=fixture()[0];event.card.terms=[{label:'Consideration',text:'$2 billion cash, representing $21.13/common share.',source_units:[2],record_ids:['claim']}];
  const entry={values:[{amount:'2000000000',amount_basis:'AGGREGATE',currency:'$',origin:'SOURCE_REPORTED',source_units:[2]},
    {amount:'21.13',amount_basis:'PER_SHARE',currency:'$',origin:'SOURCE_REPORTED',source_units:[2]}],terms:[]};
  const expected='$21.13/common share; $2 billion cash.';
  assert(text(h(LawyerEventBody,{card:event.card,proposalEntry:entry,styles:{}})).includes(expected));
  assert(text(h(LawyerProposalHistory,{events:[event],entries:new Map([[event.id,entry]])})).includes(expected));
  assert(text(h(LawyerEventBody,{card:event.card,styles:{}})).includes(event.card.terms[0].text));
});
test('exact defined names appear after consideration in both views, never from stale or foreign entries',()=>{
  const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
  const event=fixture()[0],entry={event_id:event.id,values:[],terms:[],defined_name:{text:'January 23 Party 1 Proposal',record_ids:['proposal'],source_units:[2]}};
  const props={card:event.card,eventId:event.id,proposalEntry:entry,styles:{}};
  const body=text(h(LawyerEventBody,props));assert(body.includes('(“January 23 Party 1 Proposal”)'));
  assert(body.indexOf('contingent right.')<body.indexOf('January 23 Party 1 Proposal'));
  assert(text(h(LawyerProposalHistory,{events:[event],entries:new Map([[event.id,entry]])})).includes('(“January 23 Party 1 Proposal”)'));
  assert(!text(h(LawyerEventBody,{...props,proposalEntry:{...entry,event_id:'foreign'}})).includes('January 23 Party 1 Proposal'));
  assert(!text(h(LawyerEventBody,{...props,proposalEntry:{...entry,defined_name:null}})).includes('January 23 Party 1 Proposal'));
  const duplicate=text(h(LawyerEventBody,{...props,card:{...event.card,title:entry.defined_name.text}}));
  assert.equal(duplicate.split('January 23 Party 1 Proposal').length-1,1);
  const stale=proposalHistoryPresentation([event],{reading_revision:'old',entries:[entry]},'current');
  assert(!text(h(LawyerProposalHistory,{events:[event],entries:stale})).includes('January 23 Party 1 Proposal'));
  const quoted=text(h(LawyerEventBody,{...props,proposalEntry:{...entry,defined_name:{...entry.defined_name,text:'"Exact source name"'}}}));
  assert(quoted.includes('("Exact source name")'));assert(!quoted.includes('“"'));
});

const premiumFile='.extract-runs/metsera-board-premiums-20261018/reading.json';
test('real September9 counterproposal is readable but unknown basis remains unplotted and original event opens',{
  skip:!fs.existsSync(premiumFile)
},()=>{
  const saved=JSON.parse(fs.readFileSync(premiumFile)),before=structuredClone(saved);
  const event=saved.draft.events.find(e=>e.id==='occurrence:7eacaa4069be568c00ac270d0c509cf04425b1c01bb1e178e708b770e20177a6');
  const entry={event_id:event.id,party:'Metsera',party_label:'FROM',values:[],
    terms:event.detail.terms.map(row=>({label:'Disclosed terms',text:row.text,record_ids:[row.id],source_units:row.source_units})),note:null};
  const entries=proposalHistoryPresentation(saved.draft.events,{reading_revision:saved.revision,entries:[entry]},saved.revision);
  const opened=[],tree=h(LawyerProposalHistory,{events:[event],entries,onOpen:e=>opened.push(e)}),rendered=text(tree);
  assert(rendered.includes('risk-adjusted'));
  assert(rendered.includes('not a nominal payment range or payout cap'));
  const row=nodes(tree,n=>n.type==='article')[0];row.props.onClick();assert.equal(opened[0],event);
  assert.equal(row.props['data-event-kind'],'event');
  const {LawyerReadingAccount}=require('../components/storylines/LawyerReadingAccount');
  const props={draft:saved.draft,sourceUnits:[],revision:saved.revision,viewSelections:saved.viewSelections,
    sourceMode:'shared',view:'proposals',dealName:'Metsera / Pfizer',styles:{},
    presentation:{proposal_history:{reading_revision:saved.revision,entries:[entry]}}};
  const cheerio=require('cheerio'),$=cheerio.load(renderToStaticMarkup(h(LawyerReadingAccount,props)));
  assert.equal($('[id="lawyer-event-'+event.id+'"]').length,1);
  assert.equal($('svg [role=button]').length,16);
  assert(!Array.from($('svg [role=button]')).some(node=>$(node).attr('aria-label').includes('9 Sept')));
  assert.deepEqual(saved,before);
});

test('current verified metadata renders21 histories with exact counterterms and each reordered price once',{
  skip:!fs.existsSync(premiumFile)
},async()=>{
  const R=require('../lib/server/registered-combined-reading-runtime');
  const registration=require('../.extract-runs/metsera-board-premiums-20261018/registration.json');
  const runtime=R.createRegisteredCombinedReadingRuntime(),page=await runtime.readPage(R.selectionOf(registration));
  const preview=page.preview,metadata=preview.presentation.proposal_history;
  const entries=proposalHistoryPresentation(preview.draft.events,metadata,preview.revision);
  assert.equal(entries.size,21);
  const tree=h(LawyerProposalHistory,{events:preview.draft.events,entries}),rows=nodes(tree,n=>n.type==='article');
  assert.equal(rows.length,21);
  for(const [date,price,aggregate]of [['2025-01-23','$21.13','$2 billion'],['2025-08-15','$39.51','$4.5 billion']]){
    const event=preview.draft.events.find(e=>e.date.start===date&&e.card.party==='Party 1');
    const row=text(rows.find(row=>row.props.id==='lawyer-event-'+event.id));
    assert(row.indexOf(price)<row.indexOf(aggregate));
    assert.equal(row.split(price).length-1,1);assert.equal(row.split(aggregate).length-1,1);
    assert(row.includes('cash'));if(date==='2025-08-15')assert(row.includes('Approximately'));
  }
  const id='occurrence:7eacaa4069be568c00ac270d0c509cf04425b1c01bb1e178e708b770e20177a6';
  const entry=entries.get(id),rendered=text(rows.find(row=>row.props.id==='lawyer-event-'+id));
  assert(rendered.includes(entry.terms[0].text));assert.equal(rendered.split(entry.terms[0].text).length-1,1);
  assert(rendered.includes(entry.note));assert(rendered.includes('risk-adjusted'));
  assert.equal(rendered.split(entry.note).length-1,1);
  assert(!rendered.includes('See detail for qualifications.'));
  assert(entry.values.every(value=>value.amount_basis===null));
  const {LawyerReadingAccount}=require('../components/storylines/LawyerReadingAccount');
  const cheerio=require('cheerio'),$=cheerio.load(renderToStaticMarkup(h(LawyerReadingAccount,{
    ...preview,sourceUnits:[],presentation:preview.presentation,view:'proposals',sourceMode:'shared',dealName:'Metsera / Pfizer',styles:{}})));
  assert.equal($('[aria-label="Proposal history by party"] article').length,21);
  assert.equal($('svg [role=button]').length,16);
  assert.equal(entry.party,'Metsera');assert.equal(entry.counterparty,'Pfizer');
  const useState=React.useState;
  try{
    React.useState=initial=>useState(initial?.revision===preview.revision&&initial?.view==='proposals'&&initial?.key===''
      ?{...initial,key:'Pfizer'}:initial);
    const filtered=cheerio.load(renderToStaticMarkup(h(LawyerReadingAccount,{
      ...preview,sourceUnits:[],presentation:preview.presentation,view:'proposals',sourceMode:'shared',dealName:'Metsera / Pfizer',styles:{}})));
    const counter=filtered('[id="lawyer-event-'+id+'"]');assert.equal(counter.length,1);
    assert.equal(counter.closest('section').children('header').find('h3').text(),'Metsera');
    assert(counter.text().includes('COUNTERPROPOSAL'));assert(counter.text().includes('risk-adjusted'));
  }finally{React.useState=useState;}
});
