'use strict';
const React=require('react');
const h=React.createElement;
function ReviewedTopicHistory({history,eventId,claimId,revision,onPin}) {
  const [open,setOpen]=React.useState(false);
  const [position,setPosition]=React.useState({left:8,top:8,width:280});
  const trigger=React.useRef(null);
  const id=React.useId();
  function show(){
    const rect=trigger.current?.getBoundingClientRect();
    if(rect&&typeof window!=='undefined'){
      const width=Math.min(416,window.innerWidth-16);
      const top=Math.max(8,Math.min(rect.bottom,window.innerHeight-208));
      setPosition({width,left:Math.max(8,Math.min(rect.left,window.innerWidth-width-8)),
        top,maxHeight:Math.max(40,Math.min(320,window.innerHeight-top-8))});
    }
    setOpen(true);
  }
  const consideration=['explicit-proposal-value-history/1','earlier-proposal-value-history/1'].includes(history?.schema);
  if(!history||history.event_id!==eventId||history.reading_revision!==revision
    ||!history.rows?.some(row=>row.event_id===eventId&&(consideration||row.claim_id===claimId))
    ||typeof onPin!=='function')return null;
  const prior=history.rows.filter(row=>row.event_id!==eventId);
  if(!prior.length)return null;
  return h('span',{style:{display:'inline-block',position:'relative'},
    onMouseEnter:show,onMouseLeave:()=>setOpen(false),
    onBlur:e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false);},
    onKeyDown:e=>{if(e.key==='Escape'&&open){e.stopPropagation();setOpen(false);}}},
    h('button',{ref:trigger,type:'button','aria-expanded':open,'aria-controls':id,
      onFocus:show,onClick:()=>{setOpen(false);onPin(history);},
      style:{fontSize:'0.8em',color:'#666',background:'#f5f5f5',border:'1px solid #ddd',borderRadius:2}},consideration?'Earlier consideration':'Earlier discussion'),
    open&&h('span',{id,role:'region','aria-label':history.label,
      style:{position:'fixed',boxSizing:'border-box',zIndex:5,display:'block',maxHeight:'min(20rem,calc(100dvh - 16px))',...position,overflow:'auto',padding:'0.75rem',background:'#fff',border:'1px solid #ddd',boxShadow:'0 4px 12px #0002'}},
      h('strong',null,history.label),
      consideration&&h('small',{style:{display:'block'}},'Earlier disclosed values. Payment forms and conditions may differ.'),
      ...prior.map(row=>h('span',{key:row.claim_id||row.event_id,style:{display:'block',marginTop:'0.5rem'}},
        h('small',null,consideration?row.date.label||row.date.start:row.date),
        h('span',{style:{display:'block'}},consideration?'Consideration: '+row.text:'Source excerpt: “'+row.excerpt+'”'),
        !consideration&&h('details',null,h('summary',null,'Full detail'),row.text))),
      h('button',{type:'button',onClick:()=>{setOpen(false);onPin(history);}},'Keep history open')));
}
module.exports={ReviewedTopicHistory};
