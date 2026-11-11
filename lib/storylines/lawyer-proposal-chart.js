'use strict';

const METRICS=['INITIAL','MAXIMUM','EQUIVALENT'];
const SCOPED_METRICS=['OFFERED_PRICE','SOURCE_ADJUSTED_PRICE'];
const SCOPED_FIELDS=['amount_source','range_role','input_label','calculation_subject','consideration_text'];
const QUALIFIERS=['STATED','UP_TO','APPROXIMATE','APPROXIMATE_UP_TO'];
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).sort().join('\0')===[...keys].sort().join('\0');
const nonblank=value=>typeof value==='string'&&value.trim().length>0;
const fail=code=>{throw Error(`PROPOSAL_CHART_${code}`);};

function selectedRecord(record) {
  if(!record||!exact(record.record_ref,['occurrence_id','concept_id','record_kind','record_id','selected_revision_id'])
    ||!record.record||record.record_ref.record_id!==record.record.record_id
    ||record.record_ref.concept_id!==record.record.concept_id
    ||!Array.isArray(record.selected_evidence_span_ids)||!record.selected_evidence_span_ids.length
    ||new Set(record.selected_evidence_span_ids).size!==record.selected_evidence_span_ids.length
    ||!Array.isArray(record.source_units)||!record.source_units.length
    ||new Set(record.source_units).size!==record.source_units.length
    ||record.source_units.some(value=>!Number.isSafeInteger(value)||value<0))fail('RECORD_INVALID');
  return record;
}

function referencesProposal(calculation,proposal) {
  const references=calculation.record.value.related_event_references;
  if(!Array.isArray(references))return false;
  return references.some(reference=>{
    if(!reference||reference.concept_id!==proposal.record_ref.concept_id
      ||!proposal.selected_evidence_span_ids.includes(reference.evidence_span_id))return false;
    if(reference.kind==='CANDIDATE')return reference.candidate_id===proposal.record_ref.record_id;
    return reference.kind==='SOURCE_ANCHOR'&&!Object.hasOwn(reference,'candidate_id');
  });
}

function decimal(value) {
  if(typeof value!=='string'||!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value))fail('AMOUNT_INVALID');
  const number=Number(value);
  if(!Number.isFinite(number)||number<=0||number>Number.MAX_SAFE_INTEGER)fail('AMOUNT_INVALID');
  return number;
}

function decimalParts(value) {
  if(typeof value!=='string'||!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value))fail('AMOUNT_INVALID');
  const [whole,fraction='']=value.split('.');
  return {digits:BigInt(whole+fraction),scale:fraction.length};
}

function statedComponentTotalEquals(inputs,result) {
  if(!Array.isArray(inputs)||!inputs.length)return false;
  let parts;
  try {parts=[...inputs.map(input=>decimalParts(input.amount)),decimalParts(result)];}
  catch {return false;}
  const scale=Math.max(...parts.map(part=>part.scale));
  const units=part=>part.digits*10n**BigInt(scale-part.scale);
  return parts.slice(0,-1).reduce((sum,part)=>sum+units(part),0n)===units(parts.at(-1));
}

function amountFor(calculation,selection) {
  const value=calculation.record.value,source=selection.amount_source;
  if(!exact(source,['kind','input_index'])
    ||(source.kind==='RESULT'&&source.input_index!==null)
    ||(source.kind==='INPUT'&&(!Number.isSafeInteger(source.input_index)||source.input_index<0)))fail('AMOUNT_SOURCE_INVALID');
  if(source.kind==='RESULT')return {amount:value.result_amount,currency:value.result_currency,basis:value.result_basis};
  if(source.kind!=='INPUT')fail('AMOUNT_SOURCE_INVALID');
  const input=value.inputs?.[source.input_index];
  if(!input||input.input_role!=='CONSIDERATION_COMPONENT')fail('AMOUNT_SOURCE_INVALID');
  return {amount:input.amount,currency:input.currency,basis:input.amount_basis,payment_timing:input.payment_timing};
}

function assertMetric(selection,calculation,amount,version) {
  const value=calculation.record.value,source=selection.amount_source;
  if(value.inputs?.length&&value.inputs.every(input=>input.input_role==='COMPARISON_PRICE'))fail('METRIC_INVALID');
  if(version===3&&!SCOPED_METRICS.includes(selection.metric))fail('METRIC_INVALID');
  if(version===3&&SCOPED_METRICS.includes(selection.metric)){
    if(!['POINT','LOWER','UPPER'].includes(selection.range_role)||!['STATED','APPROXIMATE'].includes(selection.qualifier)
      ||value.calculation_kind!=='PRICE')fail('METRIC_INVALID');
    if(selection.metric==='SOURCE_ADJUSTED_PRICE'&&source.kind!=='RESULT')fail('METRIC_INVALID');
    if(selection.metric==='OFFERED_PRICE'&&source.kind==='RESULT'
      &&(value.inputs||[]).some(input=>input.input_role==='CONSIDERATION_COMPONENT'))fail('METRIC_INVALID');
    return;
  }
  if(!METRICS.includes(selection.metric)||!QUALIFIERS.includes(selection.qualifier)
    ||(version===1&&selection.qualifier==='APPROXIMATE_UP_TO'))fail('METRIC_INVALID');
  if(selection.metric==='INITIAL') {
    const input=source.kind==='INPUT'&&amount.payment_timing==='UPFRONT';
    const direct=version===1&&source.kind==='RESULT'&&value.calculation_kind==='PRICE'
      &&!(value.inputs||[]).some(row=>row.payment_timing==='CONTINGENT');
    if((!input&&!direct)||!['STATED','APPROXIMATE'].includes(selection.qualifier))fail('METRIC_INVALID');
    return;
  }
  if(selection.metric==='MAXIMUM') {
    const components=(value.inputs||[]).filter(row=>row.input_role==='CONSIDERATION_COMPONENT');
    if(source.kind!=='RESULT'||value.calculation_kind!=='CONSIDERATION'||selection.qualifier!=='UP_TO'
      ||components.length!==(value.inputs||[]).length
      ||!components.some(row=>row.payment_timing==='CONTINGENT')
      ||!components.some(row=>row.payment_timing!=='CONTINGENT')
      ||components.some(row=>row.amount_basis!=='PER_SHARE')
      ||!statedComponentTotalEquals(components,value.result_amount))fail('METRIC_INVALID');
    return;
  }
  if(source.kind!=='RESULT'||value.calculation_kind!=='PRICE'||selection.qualifier==='UP_TO')fail('METRIC_INVALID');
}

function labelFor(amount,currency,qualifier) {
  const prefix={STATED:'',UP_TO:'Up to ',APPROXIMATE:'Approximately ',
    APPROXIMATE_UP_TO:'Up to approximately '}[qualifier];
  return `${prefix}${currency==='$'?'$':`${currency} `}${amount} per share`;
}

function selectProposalChartRows({events,records,selections,event_bindings:bindings,selection_version:version=1}) {
  if(![1,2,3].includes(version))fail('VERSION_INVALID');
  if(!Array.isArray(events)||!Array.isArray(records)||!Array.isArray(selections)||!Array.isArray(bindings)) {
    fail('INPUT_INVALID');
  }
  const eventById=new Map(events.map(event=>[event.id,event]));
  if(eventById.size!==events.length)fail('EVENT_INVALID');
  const recordById=new Map(records.map(record=>{
    selectedRecord(record);return [record.record_ref.record_id,record];
  }));
  if(recordById.size!==records.length)fail('RECORD_INVALID');
  const bindingByEvent=new Map();
  for(const binding of bindings) {
    if(!exact(binding,['event_id','proposal_record_id','record_ids'])||!eventById.has(binding.event_id)
      ||!nonblank(binding.proposal_record_id)||!Array.isArray(binding.record_ids)||!binding.record_ids.length
      ||new Set(binding.record_ids).size!==binding.record_ids.length
      ||!binding.record_ids.includes(binding.proposal_record_id)||bindingByEvent.has(binding.event_id)) {
      fail('EVENT_BINDING_INVALID');
    }
    bindingByEvent.set(binding.event_id,binding);
  }
  const seen=new Set();
  const rows=selections.map(selection=>{
    if(!exact(selection,['event_id','proposal_record_id','calculation_record_id','metric','amount_source','qualifier',...(version===3?['range_role']:[])])) {
      fail('SELECTION_INVALID');
    }
    const key=`${selection.event_id}\0${selection.metric}`+(version===3?`\0${selection.calculation_record_id}\0${JSON.stringify(selection.amount_source)}`:'');
    if(seen.has(key))fail('SELECTION_DUPLICATE');seen.add(key);
    const event=eventById.get(selection.event_id),proposal=recordById.get(selection.proposal_record_id);
    const calculation=recordById.get(selection.calculation_record_id);
    const binding=bindingByEvent.get(selection.event_id);
    if(!binding||binding.proposal_record_id!==selection.proposal_record_id
      ||!binding.record_ids.includes(selection.calculation_record_id))fail('EVENT_BINDING_INVALID');
    if(!event||event.card?.kind!=='proposal'||event.card.partyLabel!=='FROM'
      ||!proposal||!['bid.proposal','negotiation.event'].includes(proposal.record_ref.concept_id)) {
      fail('PROPOSAL_ORIGIN_INVALID');
    }
    if(!calculation||calculation.record_ref.concept_id!=='process.consideration_calculation')fail('CALCULATION_INVALID');
    const value=calculation.record.value,linked=referencesProposal(calculation,proposal);
    if(!['PRICE','CONSIDERATION'].includes(value.calculation_kind)||value.result_origin!=='SOURCE_REPORTED'
      ||value.result_unit!=='MONEY'||value.result_basis!=='PER_SHARE'||!nonblank(value.result_currency)||!linked) {
      fail(linked?'CALCULATION_INVALID':'REFERENCE_INVALID');
    }
    const amount=amountFor(calculation,selection);
    if(amount.basis!=='PER_SHARE'||!nonblank(amount.currency))fail('AMOUNT_INVALID');
    assertMetric(selection,calculation,amount,version);
    const numeric=decimal(amount.amount);
    return {event_id:selection.event_id,proposal_record_id:selection.proposal_record_id,
      calculation_record_id:selection.calculation_record_id,metric:selection.metric,value:numeric,
      currency:amount.currency,basis:amount.basis,qualifier:selection.qualifier,
      label:labelFor(amount.amount,amount.currency,selection.qualifier),source_units:[...calculation.source_units],
      ...(version===3?{amount_source:{...selection.amount_source},range_role:selection.range_role,
        input_label:selection.amount_source.kind==='INPUT'?(value.inputs[selection.amount_source.input_index].label||''):null,
        calculation_subject:value.subject||'',consideration_text:proposal.record.value.consideration||''}:{})};
  });
  for(const row of rows.filter(row=>row.range_role&&row.range_role!=='POINT')){
    const pair=rows.filter(other=>other.event_id===row.event_id&&other.metric===row.metric&&other.range_role!=='POINT');
    if(pair.length!==2||pair.filter(other=>other.range_role==='LOWER').length!==1
      ||pair.filter(other=>other.range_role==='UPPER').length!==1
      ||pair.find(other=>other.range_role==='LOWER').value>pair.find(other=>other.range_role==='UPPER').value)fail('RANGE_INVALID');
  }
  return rows;
}

function statedAmount(term) {
  if(!term||!/^per share\b|\bper share\b/i.test(term.text||'')||term.prefix)return null;
  const match=/^(Up to |Approximately )?\$([0-9]+(?:\.[0-9]{1,2})?)$/.exec(term.emphasis||'');
  return match?{value:Number(match[2]),qualifier:(match[1]||'').trim(),
    label:[term.emphasis,term.text].join(' '),source_units:term.source_units}:null;
}

function legacyProposalChart(events,targetName) {
  const points=[],unplotted=[];
  for(const event of events) {
    if(event.card?.kind!=='proposal')continue;
    const card=event.card;
    if(card.party===targetName||card.partyLabel!=='FROM')continue;
    if(event.date?.precision!=='DAY') {unplotted.push(event.id);continue;}
    const initial=statedAmount((card.terms||[]).find(term=>['Initial consideration','Upfront consideration'].includes(term.label)));
    const maximum=statedAmount((card.terms||[]).find(term=>term.label==='Total value'));
    const equivalent=statedAmount((card.terms||[]).find(term=>term.label==='Per-share equivalent'));
    if(!initial&&!maximum&&!equivalent) {unplotted.push(event.id);continue;}
    points.push({eventId:event.id,date:event.date.start,dateLabel:event.date.label,party:card.party,
      status:card.title,initial,maximum,equivalent,
      paymentTerms:card.terms.filter(term=>['Initial consideration','Upfront consideration','Contingent consideration'].includes(term.label))
        .map(term=>[term.prefix,term.emphasis,term.text].filter(Boolean).join(' ')).join('; ')});
  }
  return {points,unplotted,currency:'$'};
}

function proposalChart(events,targetName,chartRows) {
  if(chartRows===undefined)return legacyProposalChart(events,targetName);
  if(!Array.isArray(events)||!Array.isArray(chartRows)||!nonblank(targetName))fail('INPUT_INVALID');
  const eventById=new Map(events.map(event=>[event.id,event]));
  const rowsByEvent=new Map(),currencies=new Set();
  for(const row of chartRows) {
    if(!exact(row,['event_id','proposal_record_id','calculation_record_id','metric','value','currency','basis',
      'qualifier','label','source_units',...(SCOPED_METRICS.includes(row.metric)?SCOPED_FIELDS:[])])||!eventById.has(row.event_id)||![...METRICS,...SCOPED_METRICS].includes(row.metric)
      ||!Number.isFinite(row.value)||row.value<=0||!nonblank(row.currency)||row.basis!=='PER_SHARE'
      ||!QUALIFIERS.includes(row.qualifier)||!nonblank(row.label)||!Array.isArray(row.source_units))fail('ROW_INVALID');
    if(!rowsByEvent.has(row.event_id))rowsByEvent.set(row.event_id,new Map());
    const key=SCOPED_METRICS.includes(row.metric)?`${row.metric}:${row.calculation_record_id}:${JSON.stringify(row.amount_source)}`:row.metric;
    if(rowsByEvent.get(row.event_id).has(key))fail('ROW_DUPLICATE');
    rowsByEvent.get(row.event_id).set(key,row);currencies.add(row.currency);
  }
  if(currencies.size>1)fail('CURRENCY_MISMATCH');
  const points=[],unplotted=[];
  for(const event of events) {
    if(event.card?.kind!=='proposal')continue;
    const card=event.card;
    if(card.party===targetName||card.partyLabel!=='FROM')continue;
    const rows=rowsByEvent.get(event.id);
    if(event.date?.precision!=='DAY'||!rows?.size) {unplotted.push(event.id);continue;}
    const initial=rows.get('INITIAL')||null,maximum=rows.get('MAXIMUM')||null,equivalent=rows.get('EQUIVALENT')||null;
    points.push({eventId:event.id,date:event.date.start,dateLabel:event.date.label,party:card.party,
      status:card.title,initial,maximum,equivalent,
      ...([...rows.values()].some(row=>SCOPED_METRICS.includes(row.metric))?{scoped:[...rows.values()].filter(row=>SCOPED_METRICS.includes(row.metric))}:{}),
      paymentTerms:(card.terms||[]).map(term=>[term.prefix,term.emphasis,term.text].filter(Boolean).join(' '))
        .filter(Boolean).join('; ')});
  }
  for(const eventId of rowsByEvent.keys()) {
    const event=eventById.get(eventId);
    if(!event||event.card?.kind!=='proposal'||event.card.party===targetName||event.card.partyLabel!=='FROM')fail('ROW_INVALID');
  }
  return {points,unplotted,currency:currencies.size?[...currencies][0]:null};
}

function proposalChartCoverage(events,entries){
  const proposals=events.filter(event=>event.card?.kind==='proposal');
  if(!(entries instanceof Map)||proposals.some(event=>entries.get(event.id)?.bidder_origin_checked!==true
    ||typeof entries.get(event.id)?.is_bidder_proposal!=='boolean'))return null;
  return new Set(proposals.filter(event=>entries.get(event.id).is_bidder_proposal).map(event=>event.id));
}

module.exports={statedAmount,selectProposalChartRows,proposalChart,proposalChartCoverage};
