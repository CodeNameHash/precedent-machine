'use strict';
const React=require('react');
const {ReadScopeView}=require('./ReadScopeView');
const h=React.createElement;

function checkResponse(body,key,prior=null) {
  const e=body?.evaluation,p=body?.page?.result;
  if(e?.key!==key||e.review_mode!=='READ_ONLY_INITIAL_RUN'||e.complete_deal_result!==false
    ||e.unseen_deal_hold!=='UNCHANGED'||e.source_check_status!=='INCOMPLETE'
    ||e.independent_lawyer_inventory!=='NOT_COMPLETED'||!['FAILED','RECOVERY_REQUIRED'].includes(e.terminal_status)
    ||p?.scope_kind!=='ANALYSIS_RUN'||p.schema!=='storylines-ordinary-analysis-draft-page/1.0.0'
    ||!Array.isArray(p.proposals)||!Array.isArray(p.facts)||p.facts.length||p.release!==null
    ||!Array.isArray(p.candidate_ids)||p.candidate_ids.length!==p.proposals.length
    ||p.candidate_ids.some((id,index)=>id!==p.proposals[index].candidate_id)
    ||!Number.isSafeInteger(p.start_ordinal)||p.start_ordinal<0||!Number.isSafeInteger(p.total_proposals)
    ||p.start_ordinal+p.proposals.length>p.total_proposals
    ||(prior&&(p.page_set_id!==prior.page_set_id||p.analysis_snapshot_id!==prior.analysis_snapshot_id
      ||p.read_scope.analysis_run_id!==prior.read_scope.analysis_run_id)))throw Error('Saved review response could not be verified.');
  return body;
}

function InitialRunReviewContent({body,evidenceLoader}) {
  const e=body.evaluation,p=body.page.result;
  return h('div',null,h('h1',null,e.label),h('h2',null,'Initial-run review'),
    h('p',{role:'status'},`${e.terminal_status==='FAILED'?'Extraction stopped during validation':'Source review did not finish'}. ${e.processed_source_units} of ${e.total_source_units} source units processed.`),
    h('p',null,'Partial diagnostic review, not a completed deal result. Source checks and the independent lawyer inventory are incomplete. Taleo and Tiffany remain on hold.'),
    e.measurements&&h(RunMeasurements,{measurements:e.measurements}),
    h('p',null,`Showing records ${p.proposals.length?p.start_ordinal+1:0}–${p.start_ordinal+p.proposals.length} of ${p.total_proposals} retained records. This is not a count of deal events or complete source coverage.`),
    h(ReadScopeView,{key:p.page_set_id+':'+p.start_ordinal,scopeView:p,displayTitle:e.label,navigation:null,
      selectedReview:null,evidenceLoader}));
}

function RunMeasurements({measurements:m}) {
  const number=value=>value.toLocaleString('en-US');
  const duration=value=>`${number(value)} ms (${(value/60000).toFixed(1)} minutes)`;
  const rows=[
    ['Source-check batches',m.source_checks.total_batches===null?'Not started. Planned batch count unavailable.':`${m.source_checks.completed_batches} of ${m.source_checks.total_batches} completed`],
    ['Calls with a saved response',number(m.received_calls)],
    ['Attempts without a final response',number(m.unreceived_attempts)],
    ['Completed-call time',duration(m.completed_call_time_ms)],
    ['Recorded analysis elapsed time',duration(m.recorded_analysis_elapsed_ms)],
    ['Input tokens',number(m.input_tokens)],
    ['Cached input tokens',number(m.cached_input_tokens)],
    ['Output tokens',number(m.output_tokens)],
    ['Reasoning output tokens',number(m.reasoning_output_tokens)],
    ['Dollar cost','Unknown. Not reported by the saved calls.'],
    ['Independent lawyer inventory','Unavailable. Not completed.'],
    ['Lawyer review time','Unavailable. Not measured.']
  ];
  return h('section',{'aria-label':'Recorded run measurements',style:{border:'1px solid #ddd',padding:16,marginBottom:20}},
    h('h2',null,'Recorded run measurements'),
    h('dl',null,rows.map(([label,value])=>h('div',{key:label,style:{display:'flex',flexWrap:'wrap',gap:'4px 16px',padding:'5px 0'}},
      h('dt',{style:{flex:'1 1 220px',fontWeight:600}},label),h('dd',{style:{flex:'2 1 220px',margin:0}},value)))),
    h('p',null,'Completed-call time adds the durations of calls with saved responses. Recorded analysis elapsed time can include pauses. Neither is the time for a completed deal review.',m.unreceived_attempts>0?' The failed source-check attempt has no final usage figures.':''),
    h('p',null,'Tokens are units of model input and output text. Cached input tokens are included in input tokens. Reasoning output tokens are reported separately here, not added to output tokens. These figures cover saved responses only. Local pause markers are not counted as calls.'),
    h('p',null,'Source checks compare extracted records with the source. They are separate from the independent lawyer inventory. Accuracy and missing facts have not been measured against that inventory.'));
}

function InitialRunReview({evaluationKey,unavailable}) {
  const [body,setBody]=React.useState(null),[error,setError]=React.useState(''),[busy,setBusy]=React.useState(false);
  const [cursors,setCursors]=React.useState([null]),[position,setPosition]=React.useState(0);
  const binding=React.useRef(null);
  React.useEffect(()=>{
    if(unavailable)return;
    const controller=new AbortController();setBusy(true);setError('');setBody(null);
    const query=new URLSearchParams({evaluation:evaluationKey});if(cursors[position])query.set('cursor',cursors[position]);
    fetch('/api/storylines/initial-run-review?'+query,{credentials:'same-origin',signal:controller.signal})
      .then(async response=>{if(!response.ok)throw Error('The saved initial run is unavailable. No run was started.');
        const next=checkResponse(await response.json(),evaluationKey,binding.current);
        if(next.page.result.cursor!==cursors[position])throw Error('The saved page does not match this request.');
        if(!controller.signal.aborted){binding.current=next.page.result;setBody(next);}})
      .catch(failure=>{if(!controller.signal.aborted)setError(failure.message);})
      .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return ()=>controller.abort();
  },[evaluationKey,unavailable,cursors,position]);
  async function evidenceLoader({readScope,evidenceSpanId}) {
    const query=new URLSearchParams({evaluation:evaluationKey,evidence_span_id:evidenceSpanId});
    const response=await fetch('/api/storylines/initial-run-review?'+query,{credentials:'same-origin'}),value=await response.json();
    if(!response.ok||value.evaluation?.key!==evaluationKey||value.evidence?.evidence_span_id!==evidenceSpanId
      ||value.evidence.read_scope?.analysis_run_id!==readScope.analysis_run_id)throw Error('Source could not be verified.');
    return value.evidence;
  }
  if(unavailable)return h('p',{role:'status'},unavailable);
  return h('section',{'aria-label':'Initial-run diagnostic review',style:{minWidth:0,overflowWrap:'anywhere'}},busy&&h('p',{role:'status'},'Loading saved records…'),error&&h('p',{role:'alert'},error),
    body&&h(InitialRunReviewContent,{body,evidenceLoader}),h('nav',{'aria-label':'Initial-run record pages'},
      h('button',{disabled:busy||position===0,onClick:()=>setPosition(position-1)},'Previous'),
      h('button',{disabled:busy||!body?.page.result.next_cursor,onClick:()=>{
        setCursors([...cursors.slice(0,position+1),body.page.result.next_cursor]);setPosition(position+1);}},'Next')));
}
module.exports={InitialRunReview,InitialRunReviewContent,RunMeasurements,checkResponse};
