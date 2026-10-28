'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');

require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => key
}); };

const {LawyerDocumentsView,documentSections,duplicateNdaField,standaloneProposalDocument} = require('../components/storylines/LawyerDocumentsView');

test('Taleo NDA histories include later exact-document references without duplicate fallback cards',{
  skip:!require('node:fs').existsSync(require('node:path').join(__dirname,
    '../.extract-runs/taleo-background-descendant-compiled-20261019/compiled.json'))
},()=>{
  const compiled=require('../.extract-runs/taleo-background-descendant-compiled-20261019/compiled.json');
  const draft=structuredClone(compiled.preview.draft);
  for(const event of draft.events)event.preparedDetail=compiled.event_details.find(detail=>detail.event.event_id===event.id);
  const selections=compiled.preview.viewSelections.documents,before=JSON.stringify({draft,selections});
  const sections=documentSections(draft.events,selections,compiled.registration.reading_revision,'Taleo');
  const documents=sections.flatMap(party=>party.documents);
  assert.equal(documents.length,4);
  assert.equal(documents.filter(document=>document.nda).length,3);
  for(const name of ['Party B','Party D']){
    const party=sections.find(row=>row.party===name);
    assert.equal(party.documents.length,1);
    assert.equal(party.documents[0].selected.length,4);
    assert.equal(party.documents[0].nda.card.kind,'nda');
  }
  assert.equal(JSON.stringify({draft,selections}),before);
  const stale=documentSections(draft.events,selections,'stale','Taleo');
  assert.equal(stale.flatMap(party=>party.documents).length,6);
});

test('current document inventory keeps compact NDA/signing facts and every other selected row under exact Details',{
  skip:!require('node:fs').existsSync(require('node:path').join(__dirname,
    '../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json'))
},()=>{
  const compiled=require('../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
  const draft=structuredClone(compiled.preview.draft);
  for(const event of draft.events)event.preparedDetail=compiled.event_details.find(detail=>detail.event.event_id===event.id);
  const selections=compiled.preview.viewSelections.documents,before=JSON.stringify(draft);
  const sections=documentSections(draft.events,selections,compiled.registration.reading_revision,'Metsera');
  const $=require('cheerio').load(renderToStaticMarkup(React.createElement(LawyerDocumentsView,{
    draft,selections,readingRevision:compiled.registration.reading_revision,targetName:'Metsera'})));
  assert.equal($('[data-document-kind="nda"]').length,7);
  let retained=0,signings=0,negotiations=0;
  for(const group of sections.flatMap(party=>party.documents)){
    const section=$('[data-document-section="'+group.key+'"]');
    if(group.signing&&!group.nda){
      signings++;assert.equal(section.find('[data-document-signing]').length,1);
      const signed=section.find('[data-document-signing] dd').eq(1).text();
      assert.equal(signed,group.signing.signingDate||group.signing.relativeTime||'Date not stated');
      assert.equal(section.find('[data-document-signing]').parents('[data-document-details]').length,0);
    }
    for(const entry of group.selected){
      if(duplicateNdaField(entry,group.nda))continue;
      retained++;
      const row=section.find('[data-document-record-id="'+entry.row.id+'"]');
      assert.equal(row.length,1);assert(row.text().includes(entry.row.text));
      assert.equal(row.parents('[data-document-details]').length,group.nda||group.signing?1:0);
      if(!group.nda&&!group.signing)negotiations++;
    }
  }
  assert.equal(signings,3);assert(negotiations>0);assert(retained>20);
  const exclusive=sections.flatMap(party=>party.documents).filter(group=>group.title==='Exclusivity');
  assert.equal(exclusive.length,1);assert.equal(exclusive[0].party,'Party 2');
  assert.equal($('[data-document-details][open]').length,0);
  assert.equal(JSON.stringify(draft),before);
});

test('compact signing dates use only checked date/relative fields, with stale and held fallback',()=>{
  const {documentIdentity}=require('../components/storylines/LawyerDocumentsView');
  const draft=fixture(),event=draft.events[2];addDocumentIdentity(event,'term-1');
  const record=event.preparedDetail.fallback.owned_records[0];
  record.value.signing_date=null;record.value.relative_time='After the final Board meeting.';
  const selected=[{event,row:event.detail.terms[0]}];
  let identity=documentIdentity(selected,'current');assert.equal(identity.signingDate,null);
  assert.equal(identity.relativeTime,'After the final Board meeting.');
  record.held_fields=[{field:'relative_time'}];identity=documentIdentity(selected,'current');
  assert.equal(identity.relativeTime,null);assert.equal(identity.signingDate,null);
  assert.equal(documentIdentity(selected,'old'),null);
  record.held_fields=[{field:'signing_date'}];record.value.signing_date='2025-09-22';
  assert.equal(documentIdentity(selected,'current').signingDate,null);
});

test('one checked document history can show both counterpart signers without inventing a joint signing date',()=>{
  const {documentIdentity}=require('../components/storylines/LawyerDocumentsView');
  const first=fixture().events[2],second=structuredClone(first);second.id='counterpart-event';second.detail.terms[0].id='counterpart-claim';
  addDocumentIdentity(first,'term-1',{party:'KCS'});addDocumentIdentity(second,'counterpart-claim',{party:'CN'});
  const identity=structuredClone(first.preparedDetail.documents.histories[0].identity);
  identity.source_indices=[73];
  for(const [event,claimId]of [[first,'term-1'],[second,'counterpart-claim']]){
    const record=event.preparedDetail.fallback.owned_records[0];record.references[0].evidence_span_ids=['source-proof'];record.references[0].source_indices=[73];
    event.preparedDetail.documents.histories=[{identity:structuredClone(identity),identity_basis:'EXPLICIT_DOCUMENT_VIEW_SELECTION',claims:[{claim_id:claimId,references:structuredClone(record.references)}]}];
  }
  const selected=[{event:first,row:first.detail.terms[0]},{event:second,row:second.detail.terms[0]}],before=JSON.stringify(selected);
  assert.deepEqual(documentIdentity(selected,'current').parties,['KCS','CN']);
  assert.equal(documentIdentity(selected,'current').signingDate,null);
  assert.equal(JSON.stringify(selected),before);
  const unrelated=structuredClone(second.preparedDetail.fallback.owned_records[0]);
  unrelated.references[0].record_ref.record_id='unrelated-signing';unrelated.value.parties=['Unrelated party'];
  second.preparedDetail.fallback.owned_records.push(unrelated);
  assert.deepEqual(documentIdentity(selected,'current').parties,['KCS','CN']);
  first.preparedDetail.fallback.owned_records[0].value.signing_date='2021-05-21';
  first.preparedDetail.fallback.owned_records[0].value.relative_time='Shortly thereafter';
  second.preparedDetail.fallback.owned_records[0].value.signing_date='2021-05-20';
  assert.equal(documentIdentity(selected,'current').signingDate,null);
  assert.equal(documentIdentity(selected,'current').relativeTime,null);
  second.preparedDetail.fallback.owned_records[0].value.signing_date=null;
  assert.equal(documentIdentity(selected,'current').signingDate,null);
  second.preparedDetail.fallback.owned_records[0].held_fields=[{field:'parties'}];
  assert.deepEqual(documentIdentity(selected,'current').parties,['KCS']);
  second.preparedDetail.fallback.owned_records[0].held_fields=[];
  second.preparedDetail.documents.histories[0].claims[0].references[0].source_indices=[98];
  assert.deepEqual(documentIdentity(selected,'current').parties,['KCS']);
});

test('a signing party row is suppressed only when the exact parties and source are retained in its header',()=>{
  const {duplicateSigningField}=require('../components/storylines/LawyerDocumentsView');
  const entry={row:{text:'KCS and CPRL.',source_units:[45]}},signing={parties:['KCS','CPRL'],sourceUnits:[45]};
  assert.equal(duplicateSigningField(entry,signing),true);
  assert.equal(duplicateSigningField({row:{...entry.row,text:'KCS and CPRL, subject to approval.'}},signing),false);
  assert.equal(duplicateSigningField(entry,{...signing,sourceUnits:[98]}),false);
  assert.equal(duplicateSigningField(entry,{...signing,parties:['KCS']}),false);
  assert.equal(duplicateSigningField(entry,null),false);
});

test('exclusivity heading needs exact current typed selected records, not a title or held value',()=>{
  const draft=fixture(),event=draft.events[2];addDocumentIdentity(event,'term-1');
  const detail=event.preparedDetail,ref=detail.documents.histories[0].identity.record_ref;
  ref.concept_id='exclusivity.entered';detail.fallback.owned_records[0].value={parties:['Party A','Target']};
  const selection=[{title:'Original heading',record_ids:['term-1']}];
  const title=revision=>documentSections(draft.events,selection,revision).flatMap(p=>p.documents).find(d=>d.selected.length).title;
  assert.equal(title('current'),'Exclusivity');assert.equal(title('old'),'Original heading');
  detail.fallback.owned_records[0].held_fields=[{field:'parties'}];assert.equal(title('current'),'Original heading');
  detail.fallback.owned_records[0].held_fields=[];ref.concept_id='negotiation.event';assert.equal(title('current'),'Original heading');
});

function addDocumentIdentity(event,claimId,{name='Merger agreement',party='Party A',revision='current',held=[]}={}) {
  const record_ref={record_id:'document-'+party,concept_id:'process.signing',selected_revision_id:'selected-'+party};
  event.preparedDetail={schema:'combined-event-detail/1',binding:{reading_revision:revision},event:{event_id:event.id},
    documents:{histories:[{identity:{record_ref},claims:[{claim_id:claimId}]}]},
    fallback:{owned_records:[{status:'STATED',value:{agreement_name:name,parties:[party]},held_fields:held,
      references:[{record_ref}]}],context_records:[]}};
}

test('checked document names replace signing sentences without merging different parties or changing evidence',()=>{
  const draft=fixture(),selections=[{title:'Party A signs the merger agreement',record_ids:['term-1']},
    {title:'Party B signs the merger agreement',record_ids:['draft-1']}];
  addDocumentIdentity(draft.events[2],'term-1');addDocumentIdentity(draft.events[3],'draft-1',{party:'Party B'});
  const before=structuredClone({draft,selections}),groups=documentSections(draft.events,selections,'current');
  for(const [party,id]of [['Party A','term-1'],['Party B','draft-1']]) {
    const document=groups.find(group=>group.party===party).documents.find(row=>row.selected.length);
    assert.equal(document.title,'Merger agreement');assert.deepEqual(document.selected.map(row=>row.row.id),[id]);
  }
  const html=renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft,selections,readingRevision:'current'}));
  assert.doesNotMatch(html,/signs the merger agreement/);assert.match(html,/Key terms and negotiation points/);
  assert.match(html,/Party A requested exclusivity/);assert.match(html,/Counsel exchanged successive drafts/);
  assert.deepEqual({draft,selections},before);
});

test('stale, foreign, held or ambiguous document identities cannot rename a selected history',()=>{
  for(const change of [event=>{event.preparedDetail.binding.reading_revision='old';},
    event=>{event.preparedDetail.event.event_id='foreign';},
    event=>{event.preparedDetail.fallback.owned_records[0].held_fields=[{field:'agreement_name'}];},
    event=>{event.preparedDetail.documents.histories.push(structuredClone(event.preparedDetail.documents.histories[0]));}]) {
    const draft=fixture();addDocumentIdentity(draft.events[2],'term-1');change(draft.events[2]);
    const groups=documentSections(draft.events,[{title:'Original heading',record_ids:['term-1']}],'current');
    assert.equal(groups.flatMap(group=>group.documents).find(row=>row.selected.length).title,'Original heading');
  }
});

test('reviewed party labels take priority over joint signatories and source names do not imply document types',()=>{
  const draft=fixture();addDocumentIdentity(draft.events[2],'term-1',{name:'Customary joinder',party:'Dell'});
  const groups=documentSections(draft.events,[{title:'Dell joins Party C confidentiality',record_ids:['term-1'],
    identity_labels:[{record_id:'term-1',label:'Party C'}]}],'current');
  assert.equal(groups.find(group=>group.party==='Party C').documents[0].title,'Customary joinder');
  assert.equal(groups.some(group=>group.party==='Dell'),false);
});

test('NDA headings exclude the shared target and signing headings use one exact known bidder',()=>{
  const draft=fixture();
  draft.events.push({id:'bid',card:{kind:'proposal',party:'Party A'},detail:{}});
  draft.events[0].detail.terms=[{id:'nda-term',topic:'Term',text:'No standstill.',source_units:[0]}];
  addDocumentIdentity(draft.events[0],'nda-term',{name:'Confidentiality agreement',party:'nda-party'});
  draft.events[0].preparedDetail.fallback.owned_records[0].value.parties=['Target','Party A'];
  addDocumentIdentity(draft.events[2],'term-1');
  draft.events[2].preparedDetail.fallback.owned_records[0].value.parties=['Target','Party A','Merger Sub'];
  const groups=documentSections(draft.events,[{title:'NDA signed',record_ids:['nda-term']},
    {title:'Agreement signed',record_ids:['term-1']}],'current','Target');
  const party=groups.find(group=>group.party==='Party A');
  assert(party.documents.some(doc=>doc.nda));assert(party.documents.some(doc=>doc.title==='Merger agreement'));
  assert.equal(groups.some(group=>group.party.includes(' / ')),false);
});

test('document headings shorten only literal checked names and preserve complete negotiation wording',()=>{
  const {documentHeading}=require('../components/storylines/LawyerDocumentsView');
  for(const [text,expected]of [['Parties negotiated the Merger Agreement and revised its termination fee.','Merger agreement'],
    ['Draft CVR Agreement circulated.','CVR agreement'],['Voting and Support Agreements required at signing.','Voting and support agreements'],
    ['Exchanged definitive transaction documents.','Transaction documents']]) {
    assert.equal(documentHeading(text),expected);
    const draft=fixture();addDocumentIdentity(draft.events[2],'term-1',{name:text});
    const html=renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft,readingRevision:'current',
      selections:[{title:'Signed',record_ids:['term-1']}]}));
    assert.match(html,new RegExp('<h3>'+expected+'</h3>'));assert(html.includes(text));
    assert(html.includes('Party A requested exclusivity through 9:00 a.m. Eastern.'));
  }
  assert.equal(documentHeading('Stock plus contingent value rights'),'Stock plus contingent value rights');
  assert.equal(documentHeading('Merger Agreement and CVR Agreement drafts'),'Merger agreement / CVR agreement');
  assert.equal(documentHeading('Due diligence information and definitive transaction document exchanges.'),'Transaction documents');
  assert.equal(documentHeading('Confidentiality agreement without standstill provisions'),'Confidentiality agreement');
  assert.equal(documentHeading('Exchange of several drafts and numerous discussions and negotiations concerning the terms of the definitive transactions required to implement the proposed alternative transaction structure.'),'Document negotiations');
});

function fixture() {
  const empty = () => ({discussion:[], advice:[], decisions:[], terms:[], follow_up:[]});
  const first = empty();
  first.terms.push({id:'term-1', topic:'Exclusivity request', text:'Party A requested exclusivity through 9:00 a.m. Eastern.', source_units:[2]});
  const second = empty();
  second.discussion.push({id:'draft-1', topic:'Draft exchanges', text:'Counsel exchanged successive drafts.', source_units:[3,4]});
  return {events:[
    {id:'nda-a', date:{label:'1 January 2025'}, source_units:[0], card:{kind:'nda', title:'NDA signed', parties:['Target','Party A'], standstill:'None'}, detail:empty()},
    {id:'nda-b', date:{label:'Date not stated'}, source_units:[1], card:{kind:'nda', title:'NDA signed', parties:['Target','Party B'], standstill:'Not stated'}, detail:empty()},
    {id:'terms', date:{label:'11 through 13 April 2025'}, source_units:[2], card:{kind:'event', title:'Negotiations', points:[{text:'Terms were discussed.'}]}, detail:first},
    {id:'drafts', date:{label:'Later in April 2025'}, source_units:[3,4], card:{kind:'event', title:'Draft exchanges', points:[{text:'Drafts were exchanged.'}]}, detail:second},
    {id:'other', date:{label:'1 May 2025'}, source_units:[5], card:{kind:'event', title:'Agreement mentioned', points:[{text:'Not selected.'}]}, detail:empty()}
  ]};
}

function nodes(root, predicate) {
  if (!root || typeof root !== 'object') return [];
  if (typeof root.type === 'function') return nodes(root.type(root.props), predicate);
  return [...(predicate(root) ? [root] : []), ...React.Children.toArray(root.props?.children)
    .flatMap(child => nodes(child, predicate))];
}
test('demand-loaded documents do not flash false empty groups before their records arrive',()=>{
  const props={draft:fixture(),selections:[{title:'Agreement',record_ids:['draft-1']}],detailRequired:true};
  assert.equal(LawyerDocumentsView({...props,detailReady:false}),null);
  assert.match(renderToStaticMarkup(LawyerDocumentsView({...props,detailReady:true})),/Counsel exchanged successive drafts/);
});
test('separate engagement letters retain their exact adviser labels beside unchanged text',()=>{
  const draft=fixture(),text='The engagement was later documented in a separate engagement letter on September 21, 2025.';
  draft.events[2].detail.terms=[{id:'letter-gs',topic:'Term',text,source_units:[2]},{id:'letter-guggenheim',topic:'Term',text,source_units:[2]}];
  const html=renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft,selections:[{title:'Documentation of financial adviser engagements',
    record_ids:['letter-gs','letter-guggenheim'],identity_labels:[{record_id:'letter-gs',label:'Goldman Sachs'},{record_id:'letter-guggenheim',label:'Guggenheim Securities'}]}]}));
  assert.match(html,/Goldman Sachs<\/strong>The engagement/);assert.match(html,/Guggenheim Securities<\/strong>The engagement/);
  assert.match(html,/data-document-party="Goldman Sachs"/);assert.match(html,/data-document-party="Guggenheim Securities"/);
  assert.equal(html.split(text).length-1,2);assert.doesNotMatch(html,/joint engagement letter/);
});

test('checked identities split separate documents without changing records, dates or evidence',()=>{
  const draft=fixture(),selections=[{title:'Engagement documentation',record_ids:['draft-1','term-1'],
    identity_labels:[{record_id:'draft-1',label:'Goldman Sachs'},{record_id:'term-1',label:'Guggenheim Securities'}],
    document_dates:[{record_id:'draft-1',label:'2025-09-21',purpose:'DOCUMENTATION',source_units:[3]}]}];
  const before=structuredClone({draft,selections}),groups=documentSections(draft.events,selections);
  assert.deepEqual(groups.find(group=>group.party==='Goldman Sachs').documents[0].selected.map(entry=>entry.row.id),['draft-1']);
  assert.deepEqual(groups.find(group=>group.party==='Guggenheim Securities').documents[0].selected.map(entry=>entry.row.id),['term-1']);
  const opened=[],sourced=[],tree=LawyerDocumentsView({draft,selections,onOpen:(...args)=>opened.push(args),onSource:(...args)=>sourced.push(args)});
  for(const node of nodes(tree,node=>node.props?.['data-action']==='open-record'))node.props.onClick();
  for(const node of nodes(tree,node=>node.props?.['data-action']==='source-record'))node.props.onClick();
  assert.deepEqual(opened,[['drafts','draft-1'],['terms','term-1']]);
  assert.deepEqual(sourced,[['drafts',[3,4]],['terms',[2]]]);
  assert.deepEqual({draft,selections},before);
  selections[0].identity_labels.pop();
  const incomplete=documentSections(draft.events,selections);
  assert.equal(incomplete.some(group=>group.party==='Goldman Sachs'),false);
  assert.deepEqual(incomplete.find(group=>group.party==='Other documents').documents[0].selected.map(entry=>entry.row.id),['draft-1','term-1']);
});

test('documents keep every NDA separate and retain exact selected record text', () => {
  const html = renderToStaticMarkup(React.createElement(LawyerDocumentsView, {
    draft:fixture(), selections:[{title:'Negotiating documents', record_ids:['draft-1','term-1']}],
    onOpen() {}, onSource() {}
  }));
  assert.equal((html.match(/data-document-kind="nda"/g) || []).length, 2);
  assert.match(html, /Target.*Party A/);
  assert.match(html, /Target.*Party B/);
  assert.match(html, /Standstill.*None/);
  assert.match(html, /Standstill.*Not stated/);
  assert.match(html, /Counsel exchanged successive drafts/);
  assert.match(html, /Party A requested exclusivity through 9:00 a\.m\. Eastern/);
  assert.doesNotMatch(html, /Agreement mentioned|Not selected/);
});

test('document records label the associated date without inventing an execution date', () => {
  const html = renderToStaticMarkup(React.createElement(LawyerDocumentsView, {
    draft:fixture(), selections:[{title:'Negotiating documents', record_ids:['term-1']}],
    onOpen() {}, onSource() {}
  }));
  assert.match(html, /Event or discussion date/);
  assert.match(html, /11 through 13 April 2025/);
  assert.doesNotMatch(html, /Execution date|Executed on/);
});

test('a checked documentation date does not replace the unknown adviser appointment date',()=>{
  const draft=fixture();draft.events[2].date.label='Exact timing not stated';
  draft.events[2].detail.terms[0].text='The engagement was documented in a separate letter.';
  const before=structuredClone(draft);
  const html=renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft,selections:[{
    title:'Engagement documentation',record_ids:['term-1'],document_dates:[{
      record_id:'term-1',label:'2025-09-21',purpose:'DOCUMENTATION',source_units:[2]
    }]
  }]}));
  assert.match(html,/Documented/);assert.match(html,/<time[^>]*>2025-09-21<\/time>/);
  assert.doesNotMatch(html,/Signed|Executed|Exact timing not stated/);
  assert.deepEqual(draft,before);
});

test('document detail and source controls retain event, record and citation identities', () => {
  const opened = [], sourced = [];
  const tree = LawyerDocumentsView({draft:fixture(),
    selections:[{title:'Negotiating documents', record_ids:['draft-1']}],
    onOpen:(...args) => opened.push(args), onSource:(...args) => sourced.push(args)});
  nodes(tree, node => node.props?.['data-action'] === 'open-record')[0].props.onClick();
  nodes(tree, node => node.props?.['data-action'] === 'source-record')[0].props.onClick();
  assert.deepEqual(opened, [['drafts','draft-1']]);
  assert.deepEqual(sourced, [['drafts',[3,4]]]);
});

test('missing document selections retain NDAs and do not infer agreement groups', () => {
  const html = renderToStaticMarkup(React.createElement(LawyerDocumentsView, {
    draft:fixture(), selections:null, onOpen() {}, onSource() {}
  }));
  assert.match(html, /Nondisclosure agreement/);
  assert.match(html, /Document selections are unavailable/);
  assert.doesNotMatch(html, /Counsel exchanged successive drafts|Agreement mentioned/);
});

test('a confidentiality selection and its exact NDA event share one collapsible document without dropping detail',()=>{
  const draft=fixture();draft.events[0].detail.terms=[{id:'nda-term',topic:'Confidentiality',text:'Exact confidentiality terms.',source_units:[0]}];
  const selections=[{title:'Confidentiality agreement: Target and Party A',record_ids:['nda-term']},
    {title:'Party A Exclusivity Agreement',record_ids:['term-1']}];
  const before=structuredClone({draft,selections}),groups=documentSections(draft.events,selections);
  const party=groups.find(group=>group.party==='Party A');assert.equal(party.documents.length,2);
  assert.equal(groups.flatMap(group=>group.documents).filter(doc=>doc.nda?.id==='nda-a').length,1);
  const tree=LawyerDocumentsView({draft,selections}),documents=nodes(tree,node=>node.props?.['data-document-section']);
  assert.equal(documents.length,3);assert(documents.every(node=>node.type==='details'&&!node.props.open));
  assert.equal(nodes(tree,node=>node.props?.['data-document-event-id']==='nda-a').length,1);
  assert.equal(nodes(tree,node=>node.props?.['data-document-record-id']==='nda-term').length,1);
  assert.deepEqual({draft,selections},before);
});

test('party organisation uses only explicit document labels and leaves jointly reported letters together',()=>{
  const draft=fixture(),selections=[
    {title:'Goldman Sachs and Guggenheim Securities engagement letters',record_ids:['draft-1']},
    {title:'Party A transaction documents',record_ids:['term-1']},
    {title:'Unnamed agreement',record_ids:['term-1']}
  ];
  const groups=documentSections(draft.events,selections);
  assert.equal(groups.find(group=>group.party==='Goldman Sachs and Guggenheim Securities').documents.length,1);
  assert.equal(groups.some(group=>group.party==='Goldman Sachs'),false);
  assert.equal(groups.find(group=>group.party==='Other documents').documents[0].title,'Unnamed agreement');
  assert.equal(groups.find(group=>group.party==='Party A').documents[0].selected[0].row.id,'term-1');
});

test('expand and collapse all affect only this document view and retain all rendered records',()=>{
  const tree=LawyerDocumentsView({draft:fixture(),selections:[{title:'Documents',record_ids:['draft-1','term-1']}]}),
    sections=[{open:false},{open:false},{open:false}],queries=[];
  const event={currentTarget:{closest(selector){assert.equal(selector,'[data-documents-view]');return {
    querySelectorAll(query){queries.push(query);return sections;}};}}};
  const buttons=nodes(tree,node=>node.type==='button');
  buttons.find(node=>node.props.children==='Expand all').props.onClick(event);
  assert(sections.every(section=>section.open));
  buttons.find(node=>node.props.children==='Collapse all').props.onClick(event);
  assert(sections.every(section=>!section.open));
  assert.deepEqual(queries,Array(2).fill('details[data-document-section], details[data-document-party], details[data-document-details]'));
  assert.equal(nodes(tree,node=>node.props?.['data-document-kind']==='selected-record').length,2);
});

test('NDA duplicate suppression requires exact complete wording and matching field source, preserving distinct provisions',()=>{
  const nda=fixture().events[0];nda.card.standstill='No standstill.';
  nda.card_sources={title:[0],parties:[0],standstill:[0]};
  const entry=text=>({event:nda,row:{id:text,text,source_units:[0]}});
  for(const text of ['NDA signed','Parties: Target and Party A.','Confidentiality agreement: Target and Party A',
    'No standstill.','The confidentiality agreement contained no standstill provisions.'])assert(duplicateNdaField(entry(text),nda),text);
  for(const text of ['No standstill, except for six months.','The agreement contained a standstill.',
    'Parties: Target and Party B.','NDA signed subject to approval.'])assert.equal(duplicateNdaField(entry(text),nda),false,text);
  const foreign=entry('No standstill.');foreign.row.source_units=[99];assert.equal(duplicateNdaField(foreign,nda),false);
  const noProof=structuredClone(nda);delete noProof.card_sources;assert.equal(duplicateNdaField(entry('No standstill.'),noProof),false);
});

test('party groups collapse independently and provisions use compact table rows without generic purple headers',()=>{
  const tree=LawyerDocumentsView({draft:fixture(),selections:[{title:'Party A agreement',record_ids:['term-1']}]});
  const parties=nodes(tree,node=>node.props?.['data-document-party']);
  assert(parties.length>0);assert(parties.every(node=>node.type==='details'));
  const rows=nodes(tree,node=>node.props?.['data-document-kind']==='selected-record');assert(rows.every(node=>node.type==='tr'));
  const html=renderToStaticMarkup(tree);assert.doesNotMatch(html,/class="recordCard"|<small>TERMS<\/small>|Recorded detail/);
});

const savedRevision='e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12';
test('saved Metsera documents exclude standalone offers but retain agreement histories and exact citations',{
  skip:require('node:fs').existsSync(require('node:path').join(__dirname,
    '../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews',savedRevision+'.json'))?false:'Private saved reading is not present.'
},async()=>{
  const preview=await require('../lib/server/lawyer-reading-preview').loadLawyerReadingPreview({source:'shared',revision:savedRevision,
    directory:require('node:path').resolve(__dirname,'..')});
  const selections=preview.viewSelections.documents,groups=documentSections(preview.draft.events,selections),
    documents=groups.flatMap(group=>group.documents);
  assert.equal(documents.length,selections.length-2);assert.equal(documents.filter(doc=>doc.nda).length,7);
  const excluded=['Metsera’s September 20 Party 1 Term Sheet','Metsera’s September 14 written counterproposal'];
  assert.deepEqual(selections.filter((selection,index)=>!documents.some(doc=>doc.groupIndex===index)).map(group=>group.title),excluded);
  for(const [index,selection]of selections.entries()) {
    if(excluded.includes(selection.title))continue;
    const document=documents.find(doc=>doc.groupIndex===index);assert(document);
    assert.equal(document.title,selection.title);assert.deepEqual(document.selected.map(entry=>entry.row.id),selection.record_ids);
  }
  const opened=[],sourced=[],tree=LawyerDocumentsView({draft:preview.draft,selections,
    onOpen:(...args)=>opened.push(args),onSource:(...args)=>sourced.push(args)});
  assert.equal(nodes(tree,node=>node.props?.['data-document-kind']==='nda').length,7);
  assert(groups.find(group=>group.party==='Pfizer').documents.length>=4);
  for(const article of nodes(tree,node=>node.props?.['data-document-kind']==='selected-record')) {
    const entry=documents.flatMap(doc=>doc.selected).find(entry=>entry.row.id===article.props['data-document-record-id']);
    nodes(article,node=>node.props?.['data-action']==='open-record')[0].props.onClick();
    nodes(article,node=>node.props?.['data-action']==='source-record')[0].props.onClick();
    assert.deepEqual(opened.at(-1),[entry.event.id,entry.row.id]);assert.deepEqual(sourced.at(-1),[entry.event.id,entry.row.source_units]);
  }
});

test('standalone offer documents are display-only exclusions, not removal of terms from actual instruments',()=>{
  const proposal={event:{id:'offer',card:{kind:'proposal'}},row:{id:'term'}};
  for(const title of ['Written counterproposal','Party A proposal','Target Term Sheet'])assert(standaloneProposalDocument({title},[proposal]));
  for(const title of ['Party A Merger Agreement proposal history','CVR Agreement drafts and terms',
    'Party A transaction documents and proposed terms','Pfizer rejection letter','Willingness letter'])
    assert.equal(standaloneProposalDocument({title},[proposal]),false,title);
  assert.equal(standaloneProposalDocument({title:'Term Sheet'},[{event:{card:{kind:'event'}}}]),false);
  const draft=fixture();draft.events[2].card.kind='proposal';
  const selections=[{title:'Written counterproposal',record_ids:['term-1']},
    {title:'Party A transaction documents and proposed terms',record_ids:['term-1']}];
  const before=structuredClone({draft,selections});
  const html=renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft,selections}));
  assert.doesNotMatch(html,/Written counterproposal|Documents by stated party/);
  assert.match(html,/Party A transaction documents and proposed terms|Party A requested exclusivity/);
  assert.deepEqual({draft,selections},before);
});
