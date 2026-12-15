'use strict';

function termText(term) {
  return [term.prefix,term.emphasis,term.text].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
}

function structuredTerms(terms=[]) {
  const result=terms.flatMap(term=>{
    const text=termText(term),rows=[];
    const add=(label,value)=>rows.push({...term,label,prefix:null,emphasis:null,text:value,full_text:text});
    if(/fiduciary termination fees each equalled (\d+(?:\.\d+)?%)/i.test(text)) {
      const value=text.match(/each equalled ([^,]+)/i)[1];
      add('Fiduciary fee · each party',value);
      if(/following a recommendation change/i.test(text))add('Fee trigger','Termination following a recommendation change by the paying party’s Board');
    } else if(/fiduciary termination fees were (\$[\d,.]+ million) each/i.test(text)) {
      add('Fiduciary fee · each party',text.match(/fees were (\$[\d,.]+ million)/i)[1]);
      if(/removed Marvell.s regulatory termination fee/i.test(text))add('Regulatory fee · Marvell','Removed');
      if(/fee for failure to obtain Marvell shareholder approval/i.test(text))add('Shareholder rejection fee · Marvell','Removed');
    } else if(/\$[\d,.]+ million fiduciary termination fees payable by each/i.test(text)) {
      add('Fiduciary fee · each party',text.match(/(\$[\d,.]+ million) fiduciary/i)[1]);
      const regulatory=text.match(/(\$[\d,.]+ million) regulatory termination fee payable by (\w+)/i);
      if(regulatory)add(`Regulatory fee · ${regulatory[2]}`,regulatory[1]);
    } else if(/fiduciary termination fees:\s*\$[\d,.]+ million from/i.test(text)) {
      const parts=text.split(/Proposed regulatory termination fee:/i);
      for(const match of parts[0].matchAll(/(\$[\d,.]+ million) from (\w+) to (\w+)/gi))add(`Fiduciary fee · ${match[2]}`,`${match[1]} to ${match[3]}`);
      const regulatory=parts[1]?.match(/(\$[\d,.]+ million) from (\w+) to (\w+)/i);
      if(regulatory)add(`Regulatory fee · ${regulatory[2]}`,`${regulatory[1]} to ${regulatory[3]}`);
    } else if(/fiduciary fees of \d+(?:\.\d+)?% for \w+ and \d+(?:\.\d+)?% for/i.test(text)) {
      const match=text.match(/fiduciary fees of (\d+(?:\.\d+)?%) for (\w+) and (\d+(?:\.\d+)?%) for (\w+)/i);
      const basis=text.match(/percentages were of ([^.]+)/i)?.[1];
      add(`Fiduciary fee · ${match[2]}`,`${match[1]}${basis?' of '+basis:''}`);
      add(`Fiduciary fee · ${match[4]}`,`${match[3]}${basis?' of '+basis:''}`);
      const regulatory=text.match(/restored (\w+).s regulatory fee at (\d+(?:\.\d+)?%)/i);
      if(regulatory)add(`Regulatory fee · ${regulatory[1]}`,`${regulatory[2]}${basis?' of '+basis:''}`);
      if(/accepted removing (\w+).s shareholder-rejection fee/i.test(text))add('Shareholder rejection fee · '+text.match(/accepted removing (\w+).s/i)[1],'Removal accepted');
    } else if(/Amounts remained open for both parties. fiduciary termination fees/i.test(text)) {
      add('Fiduciary fee · each party','Amount open');
      const party=text.match(/and (\w+).s regulatory termination fee/i)?.[1];
      if(party)add(`Regulatory fee · ${party}`,'Amount open');
    } else if(/reduced (\w+).s fiduciary termination fee, increased (\w+).s/i.test(text)) {
      const match=text.match(/reduced (\w+).s fiduciary termination fee, increased (\w+).s/i);
      add(`Fiduciary fee · ${match[1]}`,'Reduced; amount not stated');
      add(`Fiduciary fee · ${match[2]}`,'Increased; amount not stated');
      add('Other proposed fees',text.slice(text.indexOf('and proposed ')+13));
    } else if(/fee payable by (\w+) to (\w+) equal to (\d+(?:\.\d+)?% of [^.]+?)(?: if |$)/i.test(text)) {
      const match=text.match(/fee payable by (\w+) to (\w+) equal to (\d+(?:\.\d+)?% of [^.]+?)(?: if |$)/i);
      const label=/regulatory/i.test(text)?'Regulatory fee':/shareholders did not approve/i.test(text)?'Shareholder rejection fee':'Termination fee';
      add(`${label} · ${match[1]}`,match[3]+(/plus an additional fee in specified circumstances/i.test(text)?' + additional fee in specified circumstances':''));
    }
    if(rows.length)return rows;
    return [{...term,label:term.label==='Other term'&&/fiduciary/i.test(text)?'Fiduciary termination fee':term.label}];
  });
  return result.filter(term=>term.label!=='Other proposed fees'||!['Regulatory fee','Shareholder rejection fee']
    .every(label=>result.some(row=>row.label.startsWith(label+' · '))));
}

function eventTerms(event,entry) {
  const cardTerms=(event.card.terms?.length?event.card.terms:entry?.terms)||[];
  const seen=new Set(cardTerms.flatMap(term=>term.record_ids||[]));
  const detailTerms=(event.detail?.terms||[]).filter(row=>!seen.has(row.id))
    .map(row=>({label:row.topic==='Term'?'Other term':row.topic,text:row.text,record_ids:[row.id],source_units:row.source_units}));
  for(const term of detailTerms)for(const id of term.record_ids)seen.add(id);
  return [...cardTerms,...detailTerms,...(event.card.points||[]).filter(row=>row.record_ids?.length&&row.record_ids.every(id=>!seen.has(id)))
    .map(row=>({...row,label:'Other term'}))];
}

function communicatedCounterproposal(event,revision) {
  if(event.card.kind!=='event')return null;
  const party=event.card.title.match(/communicates (.+?)[’']s counterproposal to /i)?.[1];
  if(!party)return null;
  for(const point of event.card.points||[]){
    const match=point.text.match(/would accept (\$[\d,.]+ per share),\s*(\d+(?:\.\d+)?% cash and \d+(?:\.\d+)?% stock)/i);
    if(!match||!point.record_ids?.length||!point.source_units?.length)continue;
    return {event_id:event.id,reading_revision:revision,party,values:[],terms:[{...point,label:'Consideration',text:`${match[1]}, ${match[2]}`}],
      note:point.text.split(';')[0]};
  }
  return null;
}

function communicatedDraftPosition(event,revision) {
  if(event.card.kind!=='event'||!/(?:merger agreement.*draft|draft.*merger agreement|merger draft)/i.test(event.card.title))return null;
  const party=event.card.title.match(/^(.+?) (?:sends|delivers) /i)?.[1];
  const terms=eventTerms(event).filter(term=>/fiduciary|termination fee|fee payable.*shareholders did not approve/i.test(term.text));
  if(!party||!terms.length)return null;
  return {event_id:event.id,reading_revision:revision,party,values:[],terms,note:null};
}

module.exports={termText,structuredTerms,eventTerms,communicatedCounterproposal,communicatedDraftPosition};
