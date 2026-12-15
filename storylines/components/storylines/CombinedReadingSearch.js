'use strict';
const React=require('react');
const {VIEW_NAMES}=require('../../lib/storylines/lawyer-reading-views');
const {SavedMeaningAnswer}=require('./SavedMeaningAnswer');
const {SimilarityMatches}=require('./SimilarityMatches');
const {CombinedQuestion}=require('./CombinedQuestion');
const h=React.createElement;
const EMPTY={q:'',concept:'',party:'',from:'',to:'',value_min:'',value_max:'',value_kind:'',value_unit:'',value_currency:'',value_basis:'',value_timing:''};
const LABELS={source_binding_characterisation:'Binding description',delivery_state:'Opinion delivery',disclosed_conclusion:'Opinion conclusion',
  disclosed_substance:'Advice given',substance_disclosure:'Advice disclosure',disclosed_position:'Disclosed negotiation',decision_action:'Decision or direction'};
const label=key=>LABELS[key]||key.replace(/_/g,' ').replace(/^./,letter=>letter.toUpperCase());
function visible(value){return value!==null&&value!==''&&(!Array.isArray(value)||value.length>0);}
function Value({value}) {
  if(Array.isArray(value))return h('ul',null,value.map((item,index)=>h('li',{key:index},h(Value,{value:item}))));
  if(value&&typeof value==='object')return h('dl',null,Object.entries(value).map(([key,item])=>h('div',{key},h('dt',null,label(key)),h('dd',null,h(Value,{value:item})))));
  if(typeof value==='string'&&(/^[A-Z]+(?:_[A-Z]+)+$/.test(value)||['CONTINGENT','AGGREGATE','CANDIDATE'].includes(value)))return label(value.toLowerCase());
  return String(value??'');
}
function Fields({fields,styles:s}) {
  return h('dl',{className:s.fields},fields.filter(([,value])=>visible(value)).map(([key,value])=>h('div',{key},
    h('dt',null,label(key)),h('dd',null,h(Value,{value})))));
}
function Evidence({sources,styles:s}) {
  return h('details',{className:s.inlineSource},h('summary',{'aria-label':`Source evidence (${sources.length} quotations)`},'Source'),
    sources.map((source,index)=>h('section',{key:source.evidence_span_id||index},
      h('small',null,`Original Background quotation · bytes ${source.start_byte}–${source.end_byte}`),
      h('blockquote',null,source.quotation),h('details',null,h('summary',null,'Source reference'),
        h('code',null,source.source_unit_id),source.evidence_span_id&&h('code',null,source.evidence_span_id)))));
}
function RecordDetail({record,styles:s}) {
  const fields=Object.entries(record.value),referenceFields=fields.filter(([key,value])=>/_references?$/.test(key)&&visible(value));
  return h('section',{className:s.record},h('h4',null,record.coded_search_eligible===false?'Withheld saved record':label(record.record_ref.concept_id.replace(/\./g,' '))),
    record.held_fields?.length>0&&h('p',{className:s.notice},'Some fields are withheld after source review. They have not been substituted.'),
    h(Fields,{fields:fields.filter(([key])=>!/_references?$/.test(key)),styles:s}),h(Evidence,{sources:record.source,styles:s}),
    h(ReferenceWarnings,{record,styles:s}),
    h('details',{className:s.identity},h('summary',null,'Saved record identity'),
      h('code',null,record.record_ref.record_id),h('code',null,record.record_ref.selected_revision_id),
      referenceFields.length>0&&h(Fields,{fields:referenceFields,styles:s})));
}
function ReferenceWarnings({record,styles:s}){
  return record.reference_limitations?.length>0?h('details',{className:s.notice},h('summary',null,'Unresolved references'),
    h('ul',null,record.reference_limitations.map(warning=>h('li',{key:warning.unresolved_reference_id},warning.reference_text)))):null;
}
function EventDetail({detail,styles:s}) {
  const records=detail.event?.members||[detail.record];
  return h('div',null,detail.preview_link&&h('a',{href:detail.preview_link},'Open this event in the timeline'),
    h('h3',null,detail.event?'Complete saved event':'Unassigned saved fact'),
    records.map(record=>h(RecordDetail,{key:record.record_ref.record_id,record,styles:s})),
    detail.event?.context.length>0&&h('section',{className:s.context},h('h3',null,'Related context, not part of this event'),
      detail.event.context.map(record=>h(RecordDetail,{key:record.record_ref.record_id,record,styles:s}))));
}
function ResultCard({result,detail,onExpand,styles:s}) {
  return h('article',{className:s.result},h('header',null,h('h3',null,result.title),
    h('small',null,result.kind==='OWNER_EVENT'?`${result.matched_records.length} matched fact${result.matched_records.length===1?'':'s'} · ${result.record_count} saved event facts`:'Unassigned fact')),
    result.matched_records.map(record=>h('div',{key:record.record_ref.record_id},
      record.value_matches?.length>0&&h('ul',null,record.value_matches.map(item=>h('li',{key:item.path},
        `${item.label}: ${item.currency||''}${item.amount}${item.unit==='PERCENT'?'%':''} · ${label((item.basis||'basis unstated').toLowerCase())}`,
        h('small',null,` (${item.path})`)))),
      record.filter_reference&&h('section',null,h('h4',null,'Referenced proposal'),
        h(Fields,{fields:Object.entries(record.filter_reference.fields),styles:s}),h(Evidence,{sources:record.filter_reference.source,styles:s})),
      h(Fields,{fields:record.fields.filter(([key,value])=>key!=='subject'||typeof value!=='string'
        ||value.replace(/\s+/g,' ').trim()!==String(result.title||'').replace(/\s+/g,' ').trim()),styles:s}),h(ReferenceWarnings,{record,styles:s}))),
    result.withheld_group_refs?.length>0&&h('p',{className:s.notice},'The proposed grouping is held. This fact is shown separately.'),
    h('details',{className:s.expand,onToggle:event=>{if(event.currentTarget.open)onExpand(result.id);}},
      h('summary',null,'Complete event fields and sources'),
      detail?.loading?h('p',{role:'status'},'Loading saved detail…'):detail?.error
        ?h('p',{role:'alert'},detail.error):detail?.value?h(EventDetail,{detail:detail.value,styles:s}):null));
}
function PassageResults({passages,onMore,onSearch,canSearch,loading,styles:s}) {
  return h('section',{className:s.results,'aria-labelledby':'source-search-title'},h('h2',{id:'source-search-title'},'Background text matches'),
    h('p',{className:s.notice},'Original source text only. These matches do not establish an event, classification or answer.'),
    passages?.state!=='AVAILABLE'?h('p',{className:s.notice},passages?.state==='NOT_SEARCHED_TYPED_FILTERS'
      ?h(React.Fragment,null,'Fact filters do not apply to raw Background text. ',canSearch&&h('button',{type:'button',disabled:loading,onClick:onSearch},loading?'Searching…':'Search these words in the Background too'))
      :passages?.limitation||'Enter search words to find Background passages.'):
      h(React.Fragment,null,passages.without_fact_filters&&h('p',{className:s.notice},'Background matches without fact filters'),h('p',{className:s.count},`${passages.matched_passage_count} passage${passages.matched_passage_count===1?'':'s'} match the words.`),
        passages.results.map(passage=>h('details',{className:s.passage,key:passage.passage_id},
          h('summary',null,`Background passage ${passage.source_index+1}`),h('blockquote',null,passage.text),
          h('small',null,`Source bytes ${passage.start_byte}–${passage.end_byte}`),h('details',null,h('summary',null,'Source identity'),h('code',null,passage.source_unit_id),h('code',null,passage.passage_id)))),
        passages.next_cursor&&h('button',{type:'button',disabled:loading,onClick:onMore},loading?'Loading…':'More Background matches')));
}
function readFields() {
  const params=new URLSearchParams(window.location.search);
  return Object.fromEntries(Object.keys(EMPTY).map(key=>[key,params.get(key)||'']));
}
// embedded: rendered inside another page (the research deal page) without the
// deal navigation, moving between results with shallow routing.
// metadata.searchPath: where search links point, when not the current page.
function CombinedReadingSearch({metadata,styles:s,agreementTermsHref=null,embedded=false}) {
  const router=require('next/compat/router').useRouter();
  const [fields,setFields]=React.useState(EMPTY),[answer,setAnswer]=React.useState(null),[loading,setLoading]=React.useState(false);
  const [error,setError]=React.useState(null),[details,setDetails]=React.useState({}),[sourceLoading,setSourceLoading]=React.useState(false);
  const generation=React.useRef(0),pending=React.useRef(new Set()),detailPending=React.useRef(new Map());
  const registered=!!metadata.requestContext;
  function routeHref(view) {
    if(metadata.searchPath && view==='search')return metadata.searchPath+'?'+new URLSearchParams(metadata.route.query);
    return metadata.route?metadata.route.pathname+'?'+new URLSearchParams({...metadata.route.query,view})
      :view==='search'?'/storylines/admin/prototype/combined-search'+(metadata.localRevision?'?'+new URLSearchParams({revision:metadata.localRevision}):'')
        :'/storylines/admin/prototype/lawyer-timeline?'+new URLSearchParams({source:'shared',revision:metadata.readingRevision,view});
  }
  async function request(params,signal) {
    const response=await fetch((metadata.endpoint||'/api/storylines/combined-search')+'?'
      +new URLSearchParams({...metadata.requestContext,...params,index:metadata.indexId,...(!registered&&metadata.localRevision?{revision:metadata.localRevision}:{})}),
    {signal,headers:registered?{}:{'X-Storylines-Local-Search':'1'},cache:'no-store',credentials:'same-origin'});
    const length=Number(response.headers.get('content-length'));
    if(length>250000)throw Error('The response exceeds the display limit.');
    const text=await response.text();if(new TextEncoder().encode(text).length>250000)throw Error('The response exceeds the display limit.');
    const value=JSON.parse(text);if(!response.ok)throw Error(value.error||'Search could not be loaded.');
    if(value.index_id!==metadata.indexId||(!registered&&metadata.localRevision&&value.reading_revision!==metadata.localRevision)||(registered&&(value.registration_id!==metadata.registrationId
      ||value.binding_id!==metadata.bindingId)))throw Error('The search version changed. Reload the page.');return value;
  }
  async function search(next,{history=false,cursor=null}={}) {
    const turn=++generation.current;for(const controller of pending.current)controller.abort();pending.current.clear();detailPending.current.clear();
    const controller=new AbortController();pending.current.add(controller);setLoading(true);setError(null);setDetails({});setAnswer(null);setSourceLoading(false);
    if(history){const params=new URLSearchParams({...metadata.route?.query,...(metadata.route?{view:'search'}:{}),...(!registered&&metadata.localRevision?{revision:metadata.localRevision}:{}),
      ...Object.fromEntries(Object.entries(next).filter(([,value])=>value))});
      const current=new URLSearchParams(window.location.search);
      if(!registered&&current.get('revision')===metadata.localRevision&&current.has('question_job'))params.set('question_job',current.get('question_job'));
      if(registered&&current.get('reading_revision')===metadata.readingRevision&&current.has('question_job'))params.set('question_job',current.get('question_job'));
      const href=(metadata.searchPath||metadata.route?.pathname||window.location.pathname)+(params.size?'?'+params:'');
      if(embedded&&router)router.push(href,undefined,{shallow:true,scroll:false});else window.history.pushState(null,'',href);}
    try {const value=await request({...next,mode:'search',...(cursor?{cursor}:{})},controller.signal);if(turn===generation.current)setAnswer(value);}
    catch(error){if(turn===generation.current&&error.name!=='AbortError')setError(error.message);}
    finally{pending.current.delete(controller);if(turn===generation.current)setLoading(false);}
  }
  React.useEffect(()=>{
    const load=()=>{const next=readFields();setFields(next);if(Object.values(next).some(Boolean))search(next);else{
      generation.current++;for(const controller of pending.current)controller.abort();pending.current.clear();detailPending.current.clear();
      setAnswer(null);setDetails({});setLoading(false);setSourceLoading(false);setError(null);}};
    load();window.addEventListener('popstate',load);
    return()=>{generation.current++;for(const controller of pending.current)controller.abort();window.removeEventListener('popstate',load);};
  },[metadata.indexId,metadata.bindingId,metadata.localRevision]);
  async function expand(id) {
    if(details[id]?.value||detailPending.current.has(id))return;
    const turn=generation.current,controller=new AbortController();pending.current.add(controller);detailPending.current.set(id,controller);
    setDetails(previous=>({...previous,[id]:{loading:true}}));
    try{const value=await request({mode:'detail',id},controller.signal);
      if((value.event?.event_id||value.record?.record_ref.record_id)!==id)throw Error('The saved detail did not match this result.');
      if(turn===generation.current)setDetails(previous=>({...previous,[id]:{value}}));}
    catch(error){if(turn===generation.current&&error.name!=='AbortError')setDetails(previous=>({...previous,[id]:{error:error.message}}));}
    finally{pending.current.delete(controller);if(detailPending.current.get(id)===controller)detailPending.current.delete(id);}
  }
  async function moreSources(first=false) {
    if(sourceLoading||!answer?.query?.text||(!first&&!answer?.background_passages?.next_cursor))return;
    setError(null);
    const turn=generation.current,controller=new AbortController();pending.current.add(controller);setSourceLoading(true);
    try{const value=await request({mode:'passages',q:answer.query.text,...(!first?{cursor:answer.background_passages.next_cursor}:{})},controller.signal);
      if(turn===generation.current)setAnswer(previous=>({...previous,background_passages:{...value,
        without_fact_filters:first||previous.background_passages.without_fact_filters,
        results:[...(first?[]:previous.background_passages.results),...value.results]}}));}
    catch(error){if(turn===generation.current&&error.name!=='AbortError')setError(error.message);}
    finally{pending.current.delete(controller);if(turn===generation.current)setSourceLoading(false);}
  }
  const input=(name,title,type='text')=>h('label',{key:name},h('span',null,title),h('input',{name,type,value:fields[name],maxLength:300,
    onChange:event=>setFields(previous=>({...previous,[name]:event.target.value}))}));
  const select=(name,title,options)=>h('label',{key:name},h('span',null,title),h('select',{name,value:fields[name],onChange:event=>setFields(previous=>({...previous,[name]:event.target.value,
    ...(name==='value_unit'&&event.target.value==='PERCENT'?{value_currency:'',value_basis:'UNSPECIFIED',value_kind:'RESULT',value_timing:'ANY'}:{})}))},
    h('option',{value:''},'Select'),options.map(([value,text])=>h('option',{key:value,value},text))));
  return h('div',{className:s.root},!embedded&&h('aside',{className:s.navigation},h('div',{className:s.dealName},metadata.dealName||'Metsera / Pfizer'),
    h('nav',{className:s.viewNavigation,'aria-label':'Deal views'},metadata.readingRevision&&Object.entries(VIEW_NAMES).map(([key,name])=>h('a',{
      key,href:routeHref(key)},name)),
      h('a',{href:routeHref('search'),className:s.currentNav,'aria-current':'page'},'Search this deal'),
      agreementTermsHref&&h('a',{href:agreementTermsHref},'Agreement terms'))),
    h(embedded?'section':'main',{className:s.main},h('header',{className:s.pageHeader},h('div',null,h(embedded?'h3':'h1',null,embedded?'Search process records':'Search'))),
      h('div',{className:s.searchBody},h('p',{className:s.notice},'Find words in saved facts or the original Background. This is literal search, not an answer by meaning.'),
        (registered&&metadata.savedMeaningAvailable!==false||metadata.savedMeaningExample)&&h(SavedMeaningAnswer,{key:JSON.stringify(metadata.requestContext||metadata.savedMeaningExample.selection)+metadata.indexId,metadata,styles:s}),
        registered&&metadata.similarityAvailable&&h(SimilarityMatches,{metadata,styles:s}),
        registered&&metadata.hostedQuestionsAvailable&&h(CombinedQuestion,{key:metadata.readingRevision+metadata.indexId,revision:metadata.readingRevision,indexId:metadata.indexId,styles:s,requestContext:metadata.requestContext,route:metadata.route}),
        !registered&&metadata.localRevision&&metadata.savedMeaningExample&&h(CombinedQuestion,{key:metadata.localRevision+metadata.indexId,revision:metadata.localRevision,indexId:metadata.indexId,styles:s,initialJob:metadata.savedQuestion||null,savedQuestions:metadata.savedQuestions||[]}),
        h('form',{onSubmit:event=>{event.preventDefault();search(fields,{history:true});},className:s.searchForm},
          h('div',{className:s.searchLine},input('q','Search words'),h('button',{type:'submit',disabled:loading},loading?'Searching…':'Search')),
          h('details',{className:s.filtersPanel},h('summary',null,'Filter saved facts'),h('div',null,
            h('label',null,h('span',null,'Fact type'),h('select',{value:fields.concept,onChange:event=>setFields(previous=>({...previous,concept:event.target.value}))},
              h('option',{value:''},'All fact types'),metadata.concepts.map(concept=>h('option',{key:concept,value:concept},label(concept.replace(/\./g,' ')))))),
            input('party','Party name'),input('from','From date','date'),input('to','To date','date')),
            h('details',null,h('summary',null,'Filter values'),h('div',null,
              input('value_min','Minimum amount'),input('value_max','Maximum amount'),
              select('value_kind','Value type',[['RESULT','Reported or calculated result'],['COMPONENT','Consideration component'],['COMPARISON_PRICE','Comparison price'],['FEE','Adviser fee']]),
              select('value_unit','Unit',[['MONEY','Money'],['PERCENT','Percentage']]),input('value_currency','Currency as disclosed (for example $)'),
              select('value_basis','Amount basis',[['PER_SHARE','Per share'],['AGGREGATE','Total amount'],['UNSPECIFIED','Not stated']]),
              select('value_timing','Payment timing',[['ANY','Any'],['UPFRONT','Upfront'],['CONTINGENT','Contingent'],['MIXED','Mixed'],['UNSPECIFIED','Not stated']])),
              h('p',{className:s.notice},'Use the same minimum and maximum for an exact amount. Money requires its disclosed currency and basis. Party and date filters can use an explicitly linked proposal; that link is shown with the result.'),
              h('button',{type:'button',onClick:()=>setFields(previous=>({...previous,...Object.fromEntries(Object.keys(EMPTY).filter(key=>key.startsWith('value_')).map(key=>[key,'']))}))},'Clear value filters')),
            h('p',{className:s.notice},'These filters apply to explicit saved fields. They do not classify raw Background text.'))),
        error&&h('p',{role:'alert',className:s.error},error),loading&&h('p',{role:'status'},'Searching the saved account…'),
        answer&&h('div',{key:JSON.stringify(answer.query)},h('section',{className:s.results,'aria-labelledby':'fact-search-title'},
          h('h2',{id:'fact-search-title'},'Saved fact matches'),h('p',{className:s.count,role:'status'},
            `${answer.coverage.matched_record_count} matching facts in ${answer.coverage.matched_result_count} results. Showing ${answer.results.length}.`),
          answer.coverage.excluded_unknown_date_count>0&&h('p',{className:s.notice},`${answer.coverage.excluded_unknown_date_count} otherwise matching facts have no explicit event date and were excluded by the date filter.`),
          h('p',{className:s.notice},'Each compact match keeps its disclosed conditions. Expand it for all saved event fields and evidence.'),
          answer.results.map(result=>h(ResultCard,{key:result.id,result,detail:details[result.id],onExpand:expand,styles:s})),
          answer.next_cursor&&h('button',{type:'button',onClick:()=>search({q:answer.query.text||'',concept:answer.query.concept_id||'',party:answer.query.party||'',from:answer.query.date_from||'',to:answer.query.date_to||'',
            ...Object.fromEntries(['min','max','kind','unit','currency','basis','timing'].map(key=>['value_'+key,answer.query.value?.[key]||'']))},{cursor:answer.next_cursor})},'Next fact matches')),
          h(PassageResults,{passages:answer.background_passages,onMore:()=>moreSources(),onSearch:()=>moreSources(true),canSearch:!!answer.query.text,loading:sourceLoading,styles:s})))));
}
module.exports={CombinedReadingSearch,ResultCard,EventDetail,PassageResults,Fields};
