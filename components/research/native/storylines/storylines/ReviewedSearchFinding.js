'use strict';
const React=require('react'),h=React.createElement;
const {loadReviewedSearchFinding}=require('../../../../../storylines/lib/client/reviewed-search-finding');
const {NegativeDisclosurePanel}=require('../../../../../storylines/components/storylines/NegativeDisclosurePanel');
function ReviewedSearchFinding({scope,fetcher,styles={}}){
  const [state,setState]=React.useState({status:'IDLE'}),generation=React.useRef(0);
  React.useEffect(()=>()=>{generation.current++;},[]);
  async function load(){
    if(state.status==='LOADING')return;
    const request=++generation.current;setState({status:'LOADING'});
    try{const result=await loadReviewedSearchFinding({scope,fetcher,dealsBase:'/research/storylines/deals'});if(generation.current===request)setState({status:'READY',result});}
    catch{if(generation.current===request)setState({status:'ERROR'});}
  }
  return h('section',{className:styles.notice,'aria-label':'Reviewed exclusivity finding'},
    h('h2',null,'Reviewed exclusivity finding'),h('p',null,scope.label),
    state.status!=='READY'&&h('button',{type:'button',disabled:state.status==='LOADING',onClick:load},state.status==='LOADING'?'Loading saved finding…':'Show reviewed finding'),
    state.status==='ERROR'&&h('p',{role:'alert'},'The reviewed finding could not be verified. No absence conclusion is shown.'),
    state.status==='READY'&&(state.result.finding?h(React.Fragment,null,
      h(NegativeDisclosurePanel,{status:'PUBLISHED',examinedPassageCount:state.result.finding.source_scope.examined_source_unit_ids.length,sourceLabel:scope.label,styles}),
      h('a',{href:state.result.href},'Open reviewed deal'),
      h('details',null,h('summary',null,'Examined source references'),h('p',null,state.result.finding.source_scope.section_id),
        h('p',null,'Source bytes '+state.result.finding.source_scope.start_byte+'–'+state.result.finding.source_scope.end_byte),
        h('ul',null,state.result.finding.source_scope.examined_source_unit_ids.map(id=>h('li',{key:id},id)))))
      :h('p',null,'This reviewed version has no saved exclusivity absence finding. Empty search results do not establish absence.')));
}
module.exports={ReviewedSearchFinding};
