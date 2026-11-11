'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {LawyerDocumentsView,documentFamilies,documentFamilyName,documentHeading,standaloneProposalDocument,mergerPositions,previousDocumentVersion,ndaVersions,documentSendingParty}=require('../components/storylines/LawyerDocumentsView');
test('document family labels merge equivalent agreement names',()=>{
  for(const title of ['Exclusivity agreement','Inphi agreed not to solicit proposals through November 3'])assert.equal(documentFamilyName(title),'Exclusivity agreement');
  for(const title of ['Initial merger agreement draft','Pillsbury revised draft','Termination fee left open'])assert.equal(documentFamilyName(title),'Merger agreement');
  assert.equal(documentFamilyName('Mutual non-disclosure agreement'),'Non-disclosure agreement');
  for(const title of ['voting agreement','Voting Agreement executed','Draft voting agreements'])assert.equal(documentFamilyName(title),'Voting agreement');
  assert.equal(documentFamilyName('Voting and support agreement'),'Voting and support agreements');
});
test('literal checked headings are shortened without inventing document types',()=>{
  assert.equal(documentHeading('The merger agreement'),'Merger agreement');assert.equal(documentHeading('Unclassified exchange'),'Unclassified exchange');
  for(const title of ['Transaction documents','Document negotiations','Documentation of financial adviser engagements']){
    assert.equal(documentHeading(' '+title+' '),title);assert.equal(documentFamilyName(' '+title+' '),title);
  }
});
test('standalone offers remain excluded from document families',()=>{
  assert.equal(standaloneProposalDocument({title:'Non-binding proposal'},[{event:{card:{kind:'proposal'}}}]),true);
  assert.equal(standaloneProposalDocument({title:'Merger agreement'},[{event:{card:{kind:'proposal'}}}]),false);
});
const inphi='.extract-runs/inphi-reviewed-connected-private-20261028-v1/f968922dd8625da134a5ed1d63e3b8473e917777a5b7fa0d272e9c0120f0098b.json';
test('Inphi documents contain one family per instrument and merger draft history',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi)),families=documentFamilies(saved.draft.events,saved.viewSelections.documents,saved.viewSelections.draft_revision,'Inphi');
  assert.equal(families.filter(row=>row.name==='Exclusivity agreement').length,1);
  assert.equal(families.filter(row=>row.name==='Non-disclosure agreement').length,1);
  assert(families.find(row=>row.name==='Merger agreement').rows.length>=4);
});
test('document view is a chronological table with exact evidence controls',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi)),opened=[],sourced=[];
  const tree=React.createElement(LawyerDocumentsView,{draft:saved.draft,selections:saved.viewSelections.documents,
    readingRevision:saved.viewSelections.draft_revision,targetName:'Inphi',onOpen:(...args)=>opened.push(args),onSource:(...args)=>sourced.push(args)});
  const $=cheerio.load(renderToStaticMarkup(tree));assert.equal($('[data-document-family="Exclusivity agreement"]').length,1);
  assert.equal($('[role="tablist"][aria-label="Document instruments"] [role="tab"]').length,5);
  assert.equal($('[role="tabpanel"][hidden]').length,4);
  assert.equal($('.familyHeader,h3').length,0,'instrument tabs serve as the titles directly above each table');
  assert.deepEqual($('[data-document-family="Merger agreement"] .mergerComparison thead th').map((_index,node)=>$(node).text()).get(),['Date / draft from','Inphi fiduciary fee','Marvell fiduciary fee','Marvell regulatory fee','Marvell shareholder rejection fee','Evidence']);
  assert.match($('[data-document-family="Merger agreement"]').text(),/Hogan Lovells.*4%.*Pillsbury.*7\.5%/i);
  assert.match($('[data-document-family="Merger agreement"]').text(),/October 23, 2020.*3%.*6%.*October 27, 2020.*390.*October 28, 2020.*300.*400.*460/i);
  assert.equal($('h2').length,0);assert.equal($('[data-document-family="Engagement letter · Marvell / J.P. Morgan"]').length,1);
  assert.equal($('[data-document-family="Engagement letter · Inphi / Qatalyst Partners"]').length,1);
  const nda=$('[data-document-family="Non-disclosure agreement"]');assert.equal(nda.find('tbody tr').length,2);
  assert.match(nda.text(),/September 20, 2020.*No standstill.*October 10, 2020.*180-day.*mutual employee non-solicitation/);
});
test('document versions consolidate repeated claims and compare only actual drafts',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi));
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft:saved.draft,selections:saved.viewSelections.documents,
    readingRevision:saved.viewSelections.draft_revision,targetName:'Inphi'})));
  const matrix=$('[data-document-family="Merger agreement"] .mergerComparison');
  assert.equal(matrix.find('tbody tr').length,7);
  assert.equal(matrix.find('tbody tr[data-version-change="initial"]').length,1);
  assert(matrix.find('tbody tr[data-version-change="changed"]').length>=1);
  for(const day of [18,20,24,29])assert.doesNotMatch(matrix.text(),new RegExp(`October ${day}, 2020`));
  assert.match(matrix.find('tbody tr').eq(2).text(),/October 22.*300 millionPreviously: Reduced.*300 millionPreviously: Increased/);
  assert.match(matrix.find('tbody tr').eq(4).text(),/October 27.*390 millionPreviously: 3%.*390 millionPreviously: 6%/);
  const activity=$('[data-document-activity]');assert.equal(activity.attr('open'),undefined);
  assert.match(activity.text(),/October 29, 2020/);
  const engagement=$('[data-document-family="Engagement letter · Marvell / J.P. Morgan"]');
  assert.equal(engagement.find('tbody tr').length,1);assert.match(engagement.text(),/formally engage J\.P\. Morgan/);
  assert.doesNotMatch(engagement.text(),/Discussion|After the event/);
  const exclusivity=$('[data-document-family="Exclusivity agreement"]');
  assert.equal(exclusivity.find('tbody tr').length,1);assert.match(exclusivity.text(),/through November 3, 2020/);
});
test('thin generic draft summaries retain Oct 23 and Oct 27 fee positions',{skip:!fs.existsSync(inphi)},()=>{
  const saved=JSON.parse(fs.readFileSync(inphi));const events=saved.draft.events.map(event=>({...event,detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]}}));
  const family=documentFamilies(events,[],saved.revision,'Inphi').find(row=>row.name==='Merger agreement');
  const rows=mergerPositions(family,'Inphi').rows;
  assert.match(rows.find(row=>row.event.date.start==='2020-10-23').values.join(' '),/3%.*6%.*6%.*Removal accepted/);
  assert.match(rows.find(row=>row.event.date.start==='2020-10-27'&&/Hogan/.test(row.event.card.title)).values.join(' '),/390.*390.*390/);
});
test('document tables scroll inside a shrinkable mobile grid',()=>{
  const css=fs.readFileSync(require('node:path').join(__dirname,'../components/storylines/LawyerDocumentsView.module.css'),'utf8');
  assert.match(css,/\.root\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css,/\.family\{min-width:0\}/);
  assert.match(css,/\.tableWrap\{max-width:100%\}/);
  assert.match(css,/\.tableWrap\{overflow-x:auto\}/);
});

test('document comparison needs the same instrument, parties and non-overlapping known dates',()=>{
  const row=(day,identity={instrument:'checked-record:one',parties:['buyer','target']})=>({event:{date:{precision:'DAY',start:day,end:day}},comparisonIdentity:identity});
  const first=row('2023-01-01'),next=row('2023-01-02');
  assert.equal(previousDocumentVersion([first,next],1),first);
  for(const prior of [row('2023-01-01',{instrument:'checked-record:two',parties:['buyer','target']}),
    row('2023-01-01',{instrument:'checked-record:one',parties:['other bidder','target']}),row('2023-01-01',null),
    row('2023-01-02'),row('2023-01-03'),{...first,event:{date:{precision:'UNKNOWN',label:'Earlier'}}},
    {...first,event:{date:{precision:'RANGE',start:'2023-01-01',end:'2023-01-02'}}}])assert.equal(previousDocumentVersion([prior,next],1),null);
  assert.equal(previousDocumentVersion([first,{...next,event:{date:{precision:'RELATIVE',label:'Later'}}}],1),null);
  const uncertain={...row('2023-01-02'),event:{date:{precision:'RANGE',start:'2023-01-02',end:'2023-01-04'}}};
  assert.equal(previousDocumentVersion([first,uncertain,row('2023-01-03')],2),null,'An overlapping version cannot be skipped');
  const fifth=row('2023-01-05'),historical=row('2023-01-02'),tenth=row('2023-01-10');
  assert.equal(previousDocumentVersion([fifth,historical,tenth],2),fifth,'A later array entry is not necessarily a later version');
  assert.equal(previousDocumentVersion([first,next,{...first,event:{date:{precision:'UNKNOWN',label:'Date not stated'}}}],1),null);
  assert.equal(previousDocumentVersion([tenth,historical,fifth],0),fifth,'Comparison follows proved dates, not array order');
});

test('NDA summaries use a neutral label for signing, parties and other non-standstill detail',()=>{
  const {ndaSummaryDisplay}=require('../lib/storylines/nda-summary-display');
  for(const text of ['BMS and Parties A and D.','Mirati and Party B signed the agreement.',
    'Agreement covered preliminary strategic-collaboration discussions.','Proposals could be made in private.']){
    const value=ndaSummaryDisplay(text);assert.equal(value.label,'Recorded detail');assert.equal(value.text,text);
    assert.equal(value.other,text);assert.equal(value.stated,false);assert.equal(value.standstill,'Not stated in this summary');
  }
  for(const text of ['No standstill','Mutual 12-month standstill added, with termination exceptions.','Standstills were absent when signed.']){
    const value=ndaSummaryDisplay(text);assert.equal(value.label,'Standstill');assert.equal(value.standstill,text);assert.equal(value.other,null);
  }
});

test('document sending parties require a source-bound sending actor, not a category or signing parties',()=>{
  const event={card:{party:'Buyer counsel'},card_sources:{party:[4]},source_units:[4]};
  assert.equal(documentSendingParty(event),'Buyer counsel');
  for(const invalid of [{...event,card_sources:{}},{...event,source_units:[5]},
    {...event,card:{kind:'nda',parties:['Buyer','Target']}},
    {card:{title:'Voting Agreement executed'},source_units:[4]},
    {card:{title:'Counsel sent a draft'},source_units:[4],preparedDetail:{process:{contacts:[{fields:{actors:{value:['Counsel','Recipient']}}}]}}}
  ])assert.equal(documentSendingParty(invalid),'Not separately recorded');
});

test('NDA event terms supply standstill text only with exact owned source support',()=>{
  const term={id:'claim-one',text:'Added a standstill provision.',source_units:[4]};
  const claim={claim_id:term.id,text:term.text,owner_event_id:'event-one',references:[
    {owner_event_id:'event-one',evidence_span_ids:['span-one'],source_indices:[4]}]};
  const event={id:'event-one',card:{kind:'event'},source_units:[4],detail:{terms:[term]},preparedDetail:{display_claims:[claim]}};
  const row=input=>ndaVersions({rows:[{event:input,sender:'Not stated',sourceUnits:[4]}]})[0];
  assert.equal(row(event).standstill,term.text);assert.equal(row(event).standstillStated,true);assert.deepEqual(row(event).terms,[]);
  for(const invalid of [
    {...event,source_units:[5]},
    {...event,preparedDetail:{display_claims:[{...claim,text:'Different standstill text.'}]}},
    {...event,preparedDetail:{display_claims:[{...claim,owner_event_id:'other-event'}]}},
    {...event,preparedDetail:{display_claims:[{...claim,references:[{...claim.references[0],owner_event_id:'other-event'}]}]}},
    {...event,preparedDetail:{display_claims:[{...claim,references:[{...claim.references[0],evidence_span_ids:[]}]}]}},
    {...event,preparedDetail:{display_claims:[{...claim,references:[{...claim.references[0],source_indices:[5]}]}]}}
  ]){assert.equal(row(invalid).standstill,'Not stated in this summary');assert.deepEqual(row(invalid).terms,[term.text]);}
});

test('installed Mirati has one voting tab and never compares unrelated confidentiality parties',async t=>{
  const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
  const {readingRuntimeForSelection}=require('../lib/server/registered-combined-reading-page');
  const deal=(await loadCompletedDealCatalogue()).deals.find(row=>row.key==='mirati');
  if(!deal)return t.skip('Mirati package is not installed');
  const runtime=await readingRuntimeForSelection(deal.selection),page=await runtime.readPage(deal.selection);
  const demand=await runtime.demand(deal.selection,{mode:'view',view:'documents',revision:deal.revision,preview_id:page.preview.previewId});
  const selections=page.preview.viewSelections.documents,before=JSON.stringify({events:demand.events,selections});
  const families=documentFamilies(demand.events,selections,deal.revision,'Mirati');
  const voting=families.filter(family=>/voting/i.test(family.name));assert.equal(voting.length,1);assert.equal(voting[0].name,'Voting agreement');
  const selectedVoting=[...new Set(selections.filter(row=>/voting/i.test(row.title)).flatMap(row=>row.record_ids))].sort();
  assert.deepEqual(voting[0].rows.map(row=>row.recordId).sort(),selectedVoting);
  for(const row of voting[0].rows){
    const claim=row.event.detail&&Object.values(row.event.detail).flat().find(claim=>claim.id===row.recordId);
    assert(claim);assert.deepEqual(row.sourceUnits,claim.source_units);
  }
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft:{events:demand.events},selections,
    readingRevision:deal.revision,targetName:'Mirati'})));
  assert.equal($('[role="tab"]').filter((_i,node)=>/Voting/i.test($(node).text())).length,1);
  const votingTable=$('[data-document-family="Voting agreement"]');
  assert.deepEqual(votingTable.find('tbody tr').map((_i,node)=>$(node).find('td').eq(1).text()).get(),['Not separately recorded','Not separately recorded']);
  const nda=$('[data-document-family="Non-disclosure agreement"]');assert.equal(nda.find('.priorPosition').length,0);
  assert.match(nda.text(),/BMS.*Party A.*Party D/);assert.match(nda.text(),/ex-U.S. partnership counterparties/);assert.match(nda.text(),/Party B/);
  const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
  for(const text of ['BMS and Parties A and D.','Mirati and Party B signed the agreement.']){
    const event=demand.events.find(row=>row.card.kind==='nda'&&row.card.standstill===text);assert(event);
    const row=nda.find(`[data-document-version="${event.id}"]`);
    assert.equal(row.find('dl>div').first().find('dd').text(),'Not stated in this summary');
    assert(row.find('dl>div').filter((_i,node)=>$(node).find('dt').text()==='Other provisions').text().includes(text));
    const timeline=cheerio.load(renderToStaticMarkup(React.createElement(LawyerEventBody,{card:event.card,
      styles:new Proxy({},{get:(_target,key)=>key}),eventId:event.id,dealName:deal.label})));
    assert.equal(timeline('.quietStandstill small').text(),'RECORDED DETAIL');assert.equal(timeline('.quietStandstill span').text(),text);
  }
  const amendment=demand.events.find(event=>event.date.start==='2023-02-25');assert(amendment);
  const amendmentRow=nda.find(`[data-document-version="${amendment.id}"]`);
  assert.equal(amendmentRow.find('dl>div').first().find('dd').text(),'Added a standstill provision.');
  assert.match(amendmentRow.text(),/ceased to be effective upon both execution of the Merger Agreement and announcement/);
  assert.doesNotMatch(amendmentRow.text(),/Not stated in this summary/);
  const byId=new Map(demand.events.map(event=>[event.id,event]));
  const hydrated=page.preview.draft.events.map(event=>byId.get(event.id)||event);
  const draftRow=documentFamilies(hydrated,selections,deal.revision,'Mirati').find(family=>family.name==='Merger agreement').rows
    .find(row=>row.event.id==='occurrence:5dd4e67060c6a4e53c142feb95486b79c5262a14d28f722231e00eed33f3c19b');
  assert(draftRow);assert.equal(draftRow.sender,'Not separately recorded');
  assert.equal(draftRow.text,'Kirkland sends revised merger draft');assert.deepEqual(draftRow.sourceUnits,draftRow.event.source_units);
  assert.equal(JSON.stringify({events:demand.events,selections}),before);
});
