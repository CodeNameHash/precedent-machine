'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {OrdinaryLawyerTimeline}=require('../components/storylines/OrdinaryLawyerTimeline');
const {readingGroups}=require('../lib/server/ordinary-reading-pages');
const {lawyerCardForRecords}=require('../lib/storylines/ordinary-lawyer-card');
const styles=new Proxy({},{get:(_target,key)=>key});
const id=(kind,n)=>kind+':'+String(n).padStart(64,'0');
function member(n){return {occurrence_id:id('occurrence',n),concept_id:'bid.proposal',heading:'Proposal',
  reading:{heading:'Proposal',topic:'Terms',lead:'Saved terms',tags:[],bullets:[],derived_values:[]},
  qualifiers:[],record_count:1,evidence_count:1,review_states:['PROPOSED']};}
function group(n){const row=member(n);return {group_id:row.occurrence_id,heading:'Proposal',
  timing:{state:'EXACT_DATE',label:'2025-09-08',sort_key:'2025-09-08'},members:[row],topics:[],
  lawyer_card:{kind:'proposal',title:'Non-binding proposal',partyLabel:'BIDDER',party:'Party 1',
    terms:[{label:'Consideration',text:'Up to $91 per share, subject to milestones'}]}};}

test('saved reader uses distinct whole cards, accessible terms and no date-side controls or eager detail loads',()=>{
  const fail=()=>{throw Error('MUST_NOT_LOAD');};
  const $=cheerio.load(renderToStaticMarkup(React.createElement(OrdinaryLawyerTimeline,{
    groups:[group(1)],styles,cardStyles:styles,detailLoader:fail,evidenceLoader:fail,loadComments:fail
  })));
  const card=$('article[role=button]');
  assert.equal(card.length,1);assert.equal(card.attr('data-event-kind'),'proposal');
  assert.match($('#'+card.attr('aria-describedby')).text(),/Up to \$91.*subject to milestones/);
  assert.equal($('.date button,.date a,aside,textarea').length,0);
});

test('one right panel retains each original occurrence and visited components when switching or closing',()=>{
  const reactPath=require.resolve('react'),componentPath=require.resolve('../components/storylines/OrdinaryLawyerTimeline');
  const originalReact=require.cache[reactPath].exports,originalComponent=require.cache[componentPath];
  const states=[],refs=[];let si=0,ri=0;
  const fake={...React,createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity)}),
    useEffect:()=>{},useState:initial=>{const i=si++;if(!(i in states))states[i]=initial;return [states[i],v=>{states[i]=typeof v==='function'?v(states[i]):v;}];},
    useRef:initial=>{const i=ri++;return refs[i]||(refs[i]={current:initial});}};
  function nodes(root,predicate){return !root||typeof root!=='object'?[]:[...(predicate(root)?[root]:[]),...(root.children||[]).flatMap(c=>nodes(c,predicate))];}
  try{
    require.cache[reactPath].exports=fake;delete require.cache[componentPath];
    const Component=require(componentPath).OrdinaryLawyerTimeline;
    const first=group(1);first.members.push(member(2));const second=group(3);
    const detail=()=>{},evidence=()=>{},comments=()=>{},save=()=>{},readScope={analysis_run_id:id('analysis-run',9)};
    const props={groups:[first,second],styles,cardStyles:styles,detailLoader:detail,evidenceLoader:evidence,
      loadComments:comments,saveComment:save,readScope};
    const render=()=>{si=0;ri=0;return Component(props);};let tree=render();
    let focused=false;const trigger={focus:()=>{focused=true;}};
    nodes(tree,n=>n.type==='article')[0].props.onClick({currentTarget:trigger});tree=render();
    assert.equal(nodes(tree,n=>n.type==='aside').length,1);
    let records=nodes(tree,n=>n.type?.name==='ChronologicalOccurrence');
    assert.deepEqual(records.map(n=>n.props.occurrence.occurrence_id),[id('occurrence',1),id('occurrence',2)]);
    records.forEach(n=>{assert.equal(n.props.loadComments,comments);assert.equal(n.props.saveComment,save);
      assert.equal(n.props.readScope,readScope);assert.equal(n.props.detailLoader,detail);assert.equal(n.props.evidenceLoader,evidence);});
    nodes(tree,n=>n.type==='article')[1].props.onClick({currentTarget:trigger});tree=render();
    records=nodes(tree,n=>n.type?.name==='ChronologicalOccurrence');
    assert.equal(records.length,3);assert.equal(records[0].props.controlledPanel,null);
    nodes(tree,n=>n.type==='button'&&n.children[0]==='Close')[0].props.onClick();tree=render();
    assert.equal(nodes(tree,n=>n.type==='aside')[0].props.hidden,true);assert.equal(focused,true);
    assert.equal(nodes(tree,n=>n.type?.name==='ChronologicalOccurrence').length,3);
  }finally{require.cache[reactPath].exports=originalReact;require.cache[componentPath]=originalComponent;}
});

test('server cards suppress only the existing structural introduction while keeping saved identities',()=>{
  const make=(n,consideration)=>({occurrence_id:id('occurrence',n),timing:{state:'EXACT_DATE',sort_key:'2025-08-11',label:'2025-08-11'},
    records:[{record_id:id('candidate',n),occurrence_id:id('occurrence',n),concept_id:'bid.proposal',
      value:{bidder:'Pfizer',target:'Metsera',source_binding_characterisation:'non-binding proposals',consideration},
      evidence_span_ids:[id('evidence-span',1)],later_revisions:[],review_state:'PROPOSED'}]});
  const source={scope_kind:'ANALYSIS_RUN',dated_occurrences:[make(1,null),make(2,'Up to $39 per share')],uncertain_occurrences:[]};
  const before=JSON.stringify(source),groups=readingGroups(source);
  assert.equal(groups.length,1);assert.equal(groups[0].members.length,2);
  assert.deepEqual(groups[0].lawyer_card.record_ids,[id('candidate',2)]);
  assert.match(JSON.stringify(groups[0].lawyer_card),/Up to \$39/);assert.equal(JSON.stringify(source),before);
});

test('bidder identity does not claim who made a counterproposal, and contacts retain actors',()=>{
  const proposal=lawyerCardForRecords([{record_id:'proposal',concept_id:'bid.proposal',
    value:{bidder:'Pfizer',consideration:'Up to $82.50'}}],{heading:'Proposal'});
  assert.equal(proposal.partyLabel,'BIDDER');
  const contact=lawyerCardForRecords([{record_id:'contact',concept_id:'contact.event',value:{
    actors:['Metsera representatives','Party 2 CEO'],contact_form:'phone conversation',subject:'Transaction status'}}],{heading:'Contact'});
  assert.match(contact.points.map(row=>row.text).join(' '),/phone conversation: Metsera representatives \/ Party 2 CEO Transaction status/);
});

test('fallback cards retain structured values even where the saved plain-text lead is empty',()=>{
  const item=group(4);item.lawyer_card=null;item.heading='Valuation';
  item.members[0].reading={...item.members[0].reading,lead:null,compact:{sections:[{
    kind:'SUMMARY',tokens:[{kind:'VALUE',text:'$54.66 per share'},{kind:'DETAIL',text:'Risk-adjusted value, Goldman Sachs'}]
  }]}};
  const html=renderToStaticMarkup(React.createElement(OrdinaryLawyerTimeline,{groups:[item],styles,cardStyles:styles}));
  assert.match(html,/\$54\.66 per share/);assert.match(html,/Risk-adjusted value, Goldman Sachs/);
});
