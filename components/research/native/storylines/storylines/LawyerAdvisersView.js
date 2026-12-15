'use strict';
const React=require('react');
const styles=require('../../../../../storylines/components/storylines/LawyerAdvisersView.module.css');
const h=React.createElement;
const {attendeeLabel}=require('./LawyerEventBody');
const {presentationPartyName,collapsePresentationParties,dealParties}=require('../../../../../storylines/lib/storylines/presentation-party-name');
const {NAMED_ALIASES}=require('../../../../../lib/research/native-storylines/lib/storylines/company-identity');
const adviserAliases=[
  ['Goldman Sachs','Goldman Sachs & Co. LLC'],
  ['Goodwin','Goodwin Procter','Goodwin Procter LLP'],
  ['Covington','Covington & Burling','Covington & Burling LLP'],
  ['Simpson Thacher','Simpson Thacher & Bartlett','Simpson Thacher & Bartlett LLP'],
  ['Gordon Dyal & Co.','Gordon Dyal & Co. Advisory Group LP','DyalCo'],
  ['Centerview','Centerview Partners','Centerview Partners LLC'],
  ['Jefferies','Jefferies LLC']
];
const targetAliases=[
  ['Karuna Therapeutics','Karuna'],
  ['Mirati Therapeutics','Mirati'],
  ['Cougar Biotechnology','Cougar'],
  ['Intra-Cellular Therapies','ITI']
];
const identityText=value=>String(value||'').toLowerCase().replace(/[.,]/g,'').replace(/\s+/g,' ').trim();
function adviserIdentity(name){
  const aliases=adviserAliases.find(names=>names.some(value=>identityText(value)===identityText(name)));
  return aliases?identityText(aliases[0]):identityText(name);
}
function adviserParty(value,dealName){
  const resolved=presentationPartyName(value,dealName);
  const alias=NAMED_ALIASES.find(row=>row.aliases.some(name=>identityText(name)===identityText(resolved)));
  if(alias)return alias.name;
  const target=dealParties(dealName).target;
  const targetAlias=targetAliases.find(([name,short])=>identityText(name)===identityText(target)
    &&identityText(short)===identityText(resolved));
  if(targetAlias)return target;
  return resolved;
}

function adviserGroups(selections,targetName='Company') {
  const clients=new Map();
  for(const selection of selections) {
    const client=selection.client==='the Company'?targetName:selection.client||null;
    if(!clients.has(client))clients.set(client,new Map());
    const advisers=clients.get(client),key=JSON.stringify([selection.kind==='ATTENDANCE_ONLY'?'ATTENDANCE_ONLY':'ENGAGEMENT',selection.adviser]);
    if(!advisers.has(key))advisers.set(key,[]);
    advisers.get(key).push(selection);
  }
  return [...clients].sort(([left],[right])=>left===null?1:right===null?-1:0)
    .map(([client,advisers])=>({client,advisers:[...advisers].map(([key,roles])=>({key,name:roles[0].adviser,roles}))}));
}
function adviserType(role='') {
  if(/financial advis(?:er|or)/i.test(role))return 'Financial adviser';
  if(/law firm|legal advis(?:er|or)|legal counsel|counsel/i.test(role))return 'Legal adviser';
  if(/underwriter/i.test(role))return 'Underwriter';
  if(/account|audit/i.test(role))return 'Accountant';
  if(/strategic advis(?:er|or)/i.test(role))return 'Strategic adviser';
  return 'Other adviser';
}
function adviserMatrix(selections,targetName,partyNames=[],dealName=`${targetName||''} / ${partyNames.find(name=>name!==targetName)||''}`) {
  const parties=[...new Set(collapsePresentationParties([targetName,...partyNames],dealName).map(name=>adviserParty(name,dealName)))];
  const rows=new Map(),groups=new Map();
  for(const selection of selections){
    if(selection.kind==='ATTENDANCE_ONLY')continue;
    const name=attendeeLabel({name:selection.adviser}).name;
    if(!name||/^(?:(?:.+[’']s?|the)\s+)?(?:legal|financial) advis(?:er|or)s?$/i.test(name)
      ||/^(?:certain|several|various)\s+(?:investment\s+)?banks\b/i.test(name))continue;
    const party=adviserParty(selection.client==='the Company'?targetName:selection.client,dealName);
    if(party&&!parties.includes(party))parties.push(party);
    const type=adviserType(selection.role);
    const key=JSON.stringify([party,adviserIdentity(name)]);
    if(!groups.has(key))groups.set(key,{party,names:[],types:new Set()});
    const group=groups.get(key);group.names.push(name);group.types.add(type);
  }
  for(const group of groups.values()){
    const name=[...group.names].sort((a,b)=>b.length-a.length)[0];
    if(group.types.size>1)group.types.delete('Other adviser');
    for(const type of group.types){
      if(!rows.has(type))rows.set(type,new Map());
      const values=rows.get(type),names=values.get(group.party)||[];
      names.push(name);values.set(group.party,names);
    }
  }
  const order=['Financial adviser','Legal adviser','Accountant','Underwriter'];
  return {parties,rows:[...rows].sort(([left],[right])=>{
    const a=order.indexOf(left),b=order.indexOf(right);return (a<0?99:a)-(b<0?99:b)||left.localeCompare(right);
  }).map(([type,values])=>({type,values}))};
}
function LawyerAdvisersView({selections,targetName,partyNames=[],dealName=`${targetName||''} / ${partyNames.find(name=>name!==targetName)||''}`}) {
  if(!Array.isArray(selections)||!selections.length)return h('section',{className:styles.empty,role:'status'},
    'Adviser selections are unavailable for this draft.');
  const matrix=adviserMatrix(selections,targetName,partyNames,dealName);
  const head=h('thead',null,h('tr',null,h('th',{scope:'col'},'Adviser type'),
    ...matrix.parties.map(party=>h('th',{key:party,scope:'col'},party))));
  const body=h('tbody',null,...matrix.rows.map(row=>h('tr',{key:row.type},h('th',{scope:'row'},row.type),
    ...matrix.parties.map(party=>{
      const names=row.values.get(party)||[];
      return h('td',{key:party},names.length?names.map(name=>h('strong',{key:name},name)):h('span',null,'Not stated'));
    }))));
  return h('section',{className:styles.root,'aria-label':'Advisers by party'},
    h('div',{className:styles.tableWrap},h('table',{className:styles.matrix},head,body)));
}
module.exports={LawyerAdvisersView,adviserGroups,adviserMatrix,adviserType};
