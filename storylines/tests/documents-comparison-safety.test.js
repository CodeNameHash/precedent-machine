'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const cheerio=require('cheerio');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};

const {LawyerDocumentsView,documentFamilies}=require('../components/storylines/LawyerDocumentsView');

test('a shortened draft title plus a generic fee does not create a merger family',()=>{
  const event={id:'generic-draft',date:{label:'3 January 2025'},source_units:[22],
    card:{kind:'proposal',title:'Counsel’s initial draft',party:'Counsel',terms:[
      {label:'Other term',text:'Termination fee under the engagement letter: 3% of value.',
        record_ids:['fee'],source_units:[22]}]},detail:{discussion:[]}};
  assert.equal(documentFamilies([event],[],'rev','ITI').some(row=>row.name==='Merger agreement'),false);
});

test('ambiguous repeated current term labels do not claim one prior term twice',()=>{
  const identity={concept_id:'process.signing',record_id:'doc',source_indices:[1]};
  const event=(id,date,records)=>{
    const rows=records.map(record=>({id:record,topic:'Term',
      text:record==='a'?'Initial position':record==='b'?'Current position A':'Current position B',source_units:[1]}));
    return {id,date:{precision:'DAY',start:date,end:date,label:date},source_units:[1],
      card:{kind:'event',title:'Counsel event',party:'A'},detail:{terms:rows},
      preparedDetail:{schema:'combined-event-detail/1',binding:{reading_revision:'rev'},event:{event_id:id},
        documents:{histories:records.map(record=>({claims:[{claim_id:record}],identity:{record_ref:identity}}))},
        fallback:{owned_records:[{record_ref:identity,status:'STATED',
          value:{agreement_name:'Merger agreement',parties:['A','ITI']},references:[{record_ref:identity}]}],context_records:[]}}};
  };
  const events=[event('e1','2025-01-01',['a']),event('e2','2025-01-02',['b','c'])];
  const selections=[{title:'Merger agreement',record_ids:['a']},{title:'Merger agreement',record_ids:['b','c']}];
  const $=cheerio.load(renderToStaticMarkup(React.createElement(LawyerDocumentsView,{draft:{events},selections,
    readingRevision:'rev',targetName:'ITI'})));
  const current=$('[data-document-family="Merger agreement"] [data-document-version="e2"]');
  assert.equal(current.length,2);
  assert.doesNotMatch(current.text(),/Previously: Initial position/);
});
