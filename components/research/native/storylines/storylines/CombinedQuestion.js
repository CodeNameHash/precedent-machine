'use strict';
const React=require('react'),h=React.createElement;
function CombinedQuestion({revision,indexId,styles:s,initialJob=null,savedQuestions=[],requestContext=null,route=null}){
  const [question,setQuestion]=React.useState(initialJob?.question||''),[job,setJob]=React.useState(initialJob),[error,setError]=React.useState(null),[busy,setBusy]=React.useState(false);
  const generation=React.useRef(0),active=React.useRef(false);
  React.useEffect(()=>{generation.current++;active.current=false;setJob(initialJob);setBusy(false);setError(null);return()=>{generation.current++;};},[revision,indexId,initialJob?.job_id]);
  async function send(method,input){
    if(requestContext){const {revision:ignored,...rest}=input;input={...requestContext,...rest};}
    const response=await fetch((requestContext?'/api/storylines/registered-combined-question':'/api/storylines/local-combined-question')+(method==='GET'?'?'+new URLSearchParams(input):''),
      {method,headers:{'X-Storylines-Local-Search':'1',...(method==='POST'?{'Content-Type':'application/json'}:{})},
       ...(method==='POST'?{body:JSON.stringify(input)}:{}),credentials:'same-origin',cache:'no-store'});
    const text=await response.text();if(new TextEncoder().encode(text).length>1500000)throw Error('Answer exceeds the display limit.');
    const value=JSON.parse(text);if(!response.ok)throw Error(value.error||'Question unavailable.');
    if(value.reading_revision!==revision||value.index_id!==indexId)throw Error('The reading changed. Reload Search.');
    return value;
  }
  React.useEffect(()=>{
    if(!job||!['QUEUED','RUNNING'].includes(job.state)||error)return;
    const turn=generation.current;
    const timer=setTimeout(async()=>{
      try{const value=await send('GET',{revision,index:indexId,job_id:job.job_id});
        if(turn!==generation.current)return;
        if(value.job_id!==job.job_id||value.question!==job.question)throw Error('The saved question changed.');
        setJob(value);
      }catch(e){if(turn===generation.current){setError(e.message);setBusy(false);}}
    },3000);
    return()=>clearTimeout(timer);
  },[job,revision,indexId,error]);
  React.useEffect(()=>{
    if(!requestContext||initialJob||typeof window==='undefined')return;
    const id=new URLSearchParams(window.location.search).get('question_job');
    if(!id)return;
    const turn=generation.current;
    send('GET',{revision,index:indexId,job_id:id}).then(value=>{
      if(turn!==generation.current)return;
      if(value.job_id!==id)throw Error('The saved question changed.');
      setJob(value);setQuestion(value.question);
    }).catch(e=>{if(turn===generation.current)setError(e.message);});
  },[revision,indexId]);
  async function refresh(){
    const turn=generation.current;setError(null);
    try{const value=await send('GET',{revision,index:indexId,job_id:job.job_id});
      if(turn!==generation.current)return;
      if(value.job_id!==job.job_id||value.question!==job.question)throw Error('The saved question changed.');
      setJob(value);
    }catch(e){if(turn===generation.current)setError(e.message);}
  }
  async function submit(event){
    event.preventDefault();if(active.current)return;
    active.current=true;const turn=++generation.current;setBusy(true);setError(null);setJob(null);
    try{const value=await send('POST',{revision,index:indexId,question});
      if(turn===generation.current){
        if(value.question!==question)throw Error('The saved question changed.');
        setJob(value);
        if(typeof window!=='undefined'){
          const url=new URL(window.location.href);if(!requestContext)url.searchParams.set('revision',revision);url.searchParams.set('question_job',value.job_id);
          window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash);
        }
      }
    }catch(e){if(turn===generation.current)setError(e.message);}
    finally{if(turn===generation.current){active.current=false;setBusy(false);}}
  }
  const answer=job?.answer,pending=['QUEUED','RUNNING'].includes(job?.state)&&!error;
  return h('section',{className:s.results},h('h2',null,'Ask about this deal'),
    savedQuestions.length>0&&h('details',null,h('summary',null,'Recent saved questions'),
      h('ul',null,savedQuestions.map(item=>h('li',{key:item.job_id},
        h('a',{href:'?'+new URLSearchParams({revision,question_job:item.job_id})},item.question),
        ' · '+({COMPLETE:'Saved answer',FAILED:'Failed',RUNNING:'Checking sources',PENDING:'Status unknown'}[item.state]||'Status unknown'))))),
    h('form',{onSubmit:submit,className:s.searchLine},h('label',null,'Question',h('input',{value:question,maxLength:512,onChange:e=>setQuestion(e.target.value)})),
      h('button',{type:'submit',disabled:busy||pending||question.trim().length<3},job?.state==='QUEUED'?'Queued':busy||pending?'Checking sources…':'Ask')),
    job?.state==='QUEUED'&&h('p',{role:'status'},'Queued for the local worker. It will run when the worker is available.'),
    job?.state==='RECOVERY_REQUIRED'&&h('p',{role:'alert'},'The run could not be confirmed. It has not been retried.'),
    error&&h('p',{role:'alert'},error),job?.state==='FAILED'&&h('p',{role:'alert'},'The question could not be completed. It has not been retried.'),
    job?.state==='PENDING'&&h('p',{role:'status'},'No completed answer is saved. Current execution status is unknown; no new call has been started.'),
    job&&(error||job.state==='PENDING')&&h('button',{type:'button',onClick:refresh},'Refresh status'),
    answer&&h('div',null,h('h3',null,job.question),h('p',{className:s.notice},answer.enumeration
      ?'Checked against all '+answer.enumeration.examined_passage_count+' supplied Background passages. Not human-reviewed.'
      :answer.scope_review?.scope==='NEEDS_DEFINITION'?'The question needs a clearer counting rule.'
      :'Answer generated from selected Background evidence, not an exhaustive review. Not human-reviewed.'),
      answer.enumeration&&h('section',null,
        h('h4',null,answer.enumeration.total===null?'Count not established':'Count: '+answer.enumeration.total),
        h('p',null,answer.enumeration.unit_definition)),
      answer.claims.map((claim,i)=>h('section',{key:i},
        !claim.supporting_record_refs?.length&&h('small',{className:s.notice},'Source-only finding. Not added to the extracted facts.'),
        h('p',null,claim.text||claim.claim),
        claim.owner_event_ids.map(id=>h('a',{key:id,href:route?route.pathname+'?'+new URLSearchParams({...route.query,view:'timeline',event:id}):'/research/storylines/admin/prototype/lawyer-timeline?'+new URLSearchParams({source:'shared',revision,view:'timeline',event:id})},'Open event')),
        h('details',null,h('summary',null,'Source'),claim.citations.map((citation,j)=>h('blockquote',{key:j},citation.quotation))))),
      answer.limitations.map((text,i)=>h('p',{key:i,className:s.notice},text)),
      answer.candidate_items?.length>0&&h('details',null,h('summary',null,'Items requiring review'),
        h('p',null,'These are not an accepted or complete list.'),
        answer.candidate_items.map(item=>h('section',{key:item.key},h('p',null,item.label),
          item.review_status==='SUPPORT_DISPUTED'&&h('p',null,'Source support disputed.'),
          h('details',null,h('summary',null,'Source'),item.citations.map((citation,i)=>h('blockquote',{key:i},citation.quotation)))))),
      h('details',null,h('summary',null,'Full source context'),answer.sources.map((source,i)=>h('section',{key:i},
        h('h4',null,'Background passage '+(source.source_index+1)),
        h('small',null,source.role==='RECORD_CONTEXT'?'Supporting context':'Quoted source'),h('blockquote',null,source.text))))));
}
module.exports={CombinedQuestion};
