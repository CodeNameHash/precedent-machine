'use strict';
const React=require('react');
const {LawyerEventBody}=require('./LawyerEventBody');
const h=React.createElement;

function LawyerBackgroundView({sourceUnits,sourceCount,selectedIndex,onSelect,loading,error,styles:s}){
  const rows=[...sourceUnits].sort((a,b)=>a.index-b.index);
  return h('div',{className:s.backgroundText},
    h('p',{className:s.backgroundNote},'Original source text, in source order. Select a passage to inspect its linked events and extracted records.'),
    loading&&h('p',{role:'status'},'Loading original Background…'),error&&h('p',{role:'alert'},error),
    !loading&&!error&&rows.length!==sourceCount&&h('p',{role:'status'},'Some source passages are not yet available.'),
    rows.map(unit=>h('button',{type:'button',key:unit.index,className:s.backgroundPassage,
      'data-source-index':unit.index,'aria-label':`Inspect passage ${unit.index+1}`,
      'aria-pressed':selectedIndex===unit.index,onClick:()=>onSelect(unit.index)},
      h('span',{className:s.backgroundPassageNumber,'aria-hidden':true},unit.index+1),
      h('span',{className:s.backgroundPassageText},unit.text))));
}
const label=key=>key.replace(/_/g,' ').replace(/^./,letter=>letter.toUpperCase());
function Value({value}){
  if(value===null)return h('span',null,'No extracted value');
  if(typeof value!=='object')return h('span',null,String(value));
  if(Array.isArray(value)&&value.every(item=>typeof item!=='object'))return h('span',null,value.length?value.join(', '):'None recorded');
  return h('details',null,h('summary',null,'Recorded structure'),h('pre',null,JSON.stringify(value,null,2)));
}
function BackgroundTimelineItem({row,onOpen,onOpenGroup,styles:s}){
  const grouped=row.type==='group',event=row.event,group=row.group;
  const title=grouped?group.title:event.card.title,date=grouped?group.date_label:event.date.label;
  const open=()=>grouped?onOpenGroup(group):onOpen(event.id);
  return h('div',{className:s.backgroundTimelineItem},h('time',null,date),
    h('article',{className:s.eventBox,role:'button',tabIndex:0,
      'data-background-timeline-id':grouped?group.group_id:event.id,
      'aria-label':`${date}: ${title}. Open detail`,onClick:open,
      onKeyDown:key=>{if(key.key==='Enter'||key.key===' '){key.preventDefault();open();}}},
      h('span',{className:s.openCue,'aria-hidden':true},'›'),
      grouped?h(LawyerEventBody,{card:{kind:'event',title:group.title,points:[{text:group.summary}]},styles:s})
        :h(LawyerEventBody,{card:event.card,styles:s})));
}
function ParagraphLinks({paragraph,onOpen,onOpenGroup,timelineItems=[],styles:s}){
  if(!paragraph)return h('p',null,'Detailed extraction records are not available for this saved reading.');
  const owned=new Set(paragraph.events.filter(event=>event.owned_record_ids.length).map(event=>event.event_id));
  const cards=timelineItems.filter(row=>row.type==='group'?row.members.some(event=>owned.has(event.id)):owned.has(row.event.id));
  const represented=new Set(cards.flatMap(row=>row.type==='group'?row.members.map(event=>event.id):[row.event.id]));
  const linked=paragraph.events.filter(event=>!represented.has(event.event_id));
  return h('div',{className:s.backgroundLinks},
    h('section',{className:s.backgroundTimeline},h('h3',null,'Timeline'),
      cards.length?cards.map(row=>h(BackgroundTimelineItem,{key:row.type==='group'?row.group.group_id:row.event.id,
        row,onOpen,onOpenGroup,styles:s})):h('p',{className:s.backgroundNote},'No timeline item is based on this passage.')),
    h('section',null,h('h3',null,'Linked events'),
      linked.length?linked.map(event=>h('button',{type:'button',key:event.event_id,onClick:()=>onOpen(event.event_id)},
        h('small',null,event.date.label),h('strong',null,event.title),
        h('span',null,event.owned_record_ids.length?'Includes records supported by this passage':'Uses this passage as context')))
        :h('p',{className:s.backgroundNote},'No other linked events.')),
    h('section',{className:s.backgroundRecords},h('h3',null,'Extracted records'),
      paragraph.records.length?paragraph.records.map(record=>h('details',{key:record.record_ref.record_id,'data-record-id':record.record_ref.record_id},
        h('summary',null,label(record.record_ref.concept_id.replace(/\./g,' '))),
        record.held_fields?.length>0&&h('p',{className:s.backgroundNote},'Original extraction. Fields marked Withheld are not used in the current detail.'),
        h('dl',null,Object.entries(record.value).map(([key,value])=>h('div',{key},h('dt',null,label(key),
          record.held_fields?.some(hold=>hold.field===key||hold.field==='concept_id')&&h('small',null,' · Withheld')),
          h('dd',null,h(Value,{value}))))),
        h('details',null,h('summary',null,'Exact supporting text'),record.evidence.map(e=>h('blockquote',{key:e.evidence_span_id},e.quotation)))))
        :h('p',null,'No selected extraction records cite this passage.')),
    h('section',null,h('h3',null,'Recorded issues'),paragraph.issues.map(issue=>h('details',{key:issue.record_ref.record_id},
      h('summary',null,label(issue.record_ref.concept_id.replace(/\./g,' '))),
      issue.held_fields?.length>0&&h('ul',null,issue.held_fields.map(hold=>h('li',{key:hold.field},
        `${label(hold.field)}: withheld after source review (${hold.state.toLowerCase()}).`))),
      h('pre',null,JSON.stringify(issue.checks,null,2)))),
      h('p',{className:s.backgroundNote},'Saved record checks and any supplied field-review results are shown here. The saved reading does not include the complete unresolved-reference list.')));
}
function LawyerBackgroundDetails({index,client,onOpen,onOpenGroup,timelineItems,styles:s}){
  const [result,setResult]=React.useState({client:null,index:null,paragraph:null,loading:false,error:null});
  React.useEffect(()=>{
    if(!client)return undefined;
    const controller=new AbortController();let active=true;
    setResult({client,index,paragraph:null,loading:true,error:null});
    client.background(index,{signal:controller.signal}).then(paragraph=>{
      if(active)setResult({client,index,paragraph,loading:false,error:null});
    }).catch(error=>{if(active&&error.name!=='AbortError')setResult({client,index,paragraph:null,loading:false,error:error.message});});
    return()=>{active=false;controller.abort();};
  },[index,client]);
  if(!client)return h(ParagraphLinks,{paragraph:null,onOpen,onOpenGroup,timelineItems,styles:s});
  if(result.client!==client||result.index!==index||result.loading)return h('p',{role:'status'},'Loading source-linked records…');
  if(result.error)return h('p',{role:'alert'},result.error);
  return h(ParagraphLinks,{paragraph:result.paragraph,onOpen,onOpenGroup,timelineItems,styles:s});
}
module.exports={LawyerBackgroundView,LawyerBackgroundDetails,ParagraphLinks,BackgroundTimelineItem};
