'use strict';
const equal=(a,b)=>a===b||!!a&&!!b&&typeof a==='object'&&typeof b==='object'
  &&Array.isArray(a)===Array.isArray(b)&&Object.keys(a).length===Object.keys(b).length
  &&Object.keys(a).every(key=>Object.hasOwn(b,key)&&equal(a[key],b[key]));

const BINDING_KEYS = ['source_account_id', 'fact_account_id', 'event_account_id',
  'source_index_id', 'layout_id', 'reading_revision'];
const clone = value => structuredClone(value);
const nonblank = value => typeof value === 'string' && value.trim().length > 0;
const sameTarget=(a,b)=>a===b||[a,b].every(value=>typeof value==='string'&&/^(?:the )?company$/i.test(value.trim()));
const fail = code => { throw Error('PROPOSAL_COMPARISON_' + code); };
const sources = references => [...new Set((references || []).flatMap(r => r.source_indices || []))].sort((a, b) => a - b);

function day(date) {
  if (date?.precision !== 'DAY' || date.start !== date.end
    || !/^\d{4}-\d{2}-\d{2}$/.test(date.start || '')) return null;
  const parsed = new Date(date.start + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date.start ? date.start : null;
}

function selectPrior(current, rows, identity, eventId, eventDate) {
  const same = rows.filter(row => eventId(row) !== eventId(current) && identity(row) === identity(current));
  const currentDay = day(eventDate(current));
  if (!currentDay || same.some(row => !day(eventDate(row)) || day(eventDate(row)) === currentDay)) {
    return { status: 'AMBIGUOUS_PRIOR', prior_event: null, candidate_event_ids: same.map(eventId) };
  }
  const earlier = same.filter(row => day(eventDate(row)) < currentDay);
  if (!earlier.length) return { status: 'NO_PRIOR', prior_event: null, candidate_event_ids: [] };
  const latest = earlier.map(row => day(eventDate(row))).sort().at(-1);
  const candidates = earlier.filter(row => day(eventDate(row)) === latest);
  return { status: candidates.length === 1 ? 'PRIOR_AVAILABLE' : 'AMBIGUOUS_PRIOR',
    prior_event: candidates.length === 1 ? clone(candidates[0]) : null,
    candidate_event_ids: candidates.map(eventId) };
}

function priorProposalEvent(currentEvent, allSummaryEvents) {
  if (!currentEvent?.id || !Array.isArray(allSummaryEvents)
    || new Set(allSummaryEvents.map(e => e?.id)).size !== allSummaryEvents.length) fail('SUMMARY_INPUT_INVALID');
  const eligible = e => e?.card?.kind === 'proposal' && e.card.partyLabel === 'FROM' && nonblank(e.card.party);
  if (!eligible(currentEvent)) return { status: 'NOT_PROPOSAL', prior_event: null, candidate_event_ids: [] };
  const selected = allSummaryEvents.find(e => e.id === currentEvent.id);
  if (!selected || JSON.stringify(selected) !== JSON.stringify(currentEvent)) fail('SUMMARY_CURRENT_MISMATCH');
  return { ...selectPrior(currentEvent, allSummaryEvents.filter(eligible), e => e.card.party,
    e => e.id, e => e.date), selection_basis: 'DISPLAYED_ORIGIN_AND_DATE_ONLY_REQUIRES_PREPARED_ORIGIN_CHECK' };
}

function decimal(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) || value.length > 30) return null;
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > 12 || !Number.isFinite(Number(value)) || Number(value) > Number.MAX_SAFE_INTEGER) return null;
  return { digits: BigInt(whole + fraction), scale: fraction.length };
}
const scaled = (part, scale) => part.digits * 10n ** BigInt(scale - part.scale);
function equalSum(amounts, total) {
  const parts = [...amounts, total].map(decimal);
  if (parts.some(p => !p)) return false;
  const scale = Math.max(...parts.map(p => p.scale));
  return parts.slice(0, -1).reduce((sum, part) => sum + scaled(part, scale), 0n) === scaled(parts.at(-1), scale);
}
function subtract(current, prior) {
  const a = decimal(current), b = decimal(prior), scale = Math.max(a.scale, b.scale);
  const delta = scaled(a, scale) - scaled(b, scale), sign = delta < 0n ? '-' : '';
  let digits = (delta < 0n ? -delta : delta).toString().padStart(scale + 1, '0');
  if (scale) digits = (digits.slice(0, -scale) + '.' + digits.slice(-scale)).replace(/0+$/, '').replace(/\.$/, '');
  return sign + digits;
}

function operand(detail, metric) {
  const proposal = detail.proposal;
  const rows = proposal.chart_metrics?.filter(row => row.metric === metric) || [];
  if (rows.length !== 1) return null;
  const row = rows[0], anchor = detail.event.reference?.record_ref;
  const calculations = (proposal.calculations || []).filter(c => c.references?.some(r => r.record_ref?.record_id === row.calculation_record_id));
  if (calculations.length !== 1 || row.event_id !== detail.event.event_id
    || row.proposal_record_id !== anchor?.record_id || row.basis !== 'PER_SHARE'
    || !nonblank(row.currency) || !Number.isFinite(row.value) || row.value < 0
    || !['STATED', 'APPROXIMATE', 'UP_TO', 'APPROXIMATE_UP_TO'].includes(row.qualifier)) return null;
  const calculation = calculations[0], result = calculation.result;
  const refs = calculation.references.filter(r => r.record_ref?.record_id === row.calculation_record_id
    && r.record_ref.concept_id === 'process.consideration_calculation');
  const indices = sources(refs);
  if (!refs.length || !indices.length || indices.some(i => !Number.isSafeInteger(i) || i < 0)
    || !Array.isArray(row.source_units) || !row.source_units.length
    || row.source_units.some(i => !indices.includes(i))
    || result?.status !== 'STATED' || result.origin !== 'SOURCE_REPORTED'
    || result.unit !== 'MONEY' || result.basis !== row.basis || result.currency !== row.currency) return null;
  const inputs = calculation.inputs || [];
  let components, amount, includesContingent;
  if(metric==='OFFERED_PRICE'){
    const source=row.amount_source;
    if(row.range_role!=='POINT'||calculation.calculation_kind!=='PRICE'
      ||!['STATED','APPROXIMATE'].includes(row.qualifier)||!source)return null;
    if(source.kind==='INPUT'){
      if(!Number.isSafeInteger(source.input_index)||source.input_index<0)return null;
      const input=inputs[source.input_index];
      if(!input||input.input_role!=='CONSIDERATION_COMPONENT'||input.currency!==row.currency||input.amount_basis!==row.basis)return null;
      components=[input];amount=input.amount;
    }else if(source.kind==='RESULT'&&source.input_index===null&&!inputs.some(input=>input.input_role==='CONSIDERATION_COMPONENT')){
      components=[];amount=result.amount;
    }else return null;
    includesContingent=null;
  }else if (metric === 'INITIAL') {
    components = inputs.filter(i => i.input_role === 'CONSIDERATION_COMPONENT' && i.payment_timing === 'UPFRONT');
    if (!components.length || !['STATED', 'APPROXIMATE'].includes(row.qualifier)
      || components.some(i => i.amount_basis !== row.basis || i.currency !== row.currency)
      || !equalSum(components.map(i => i.amount), String(row.value))) return null;
    amount = String(row.value); includesContingent = false;
  } else if (metric === 'MAXIMUM') {
    components = inputs;
    if (calculation.calculation_kind !== 'CONSIDERATION' || !['UP_TO', 'APPROXIMATE_UP_TO'].includes(row.qualifier)
      || !components.some(i => i.payment_timing === 'CONTINGENT')
      || !components.some(i => i.payment_timing !== 'CONTINGENT')
      || components.some(i => i.input_role !== 'CONSIDERATION_COMPONENT' || i.amount_basis !== row.basis
        || i.currency !== null && i.currency !== row.currency)
      || !equalSum(components.map(i => i.amount), result.amount)) return null;
    amount = result.amount; includesContingent = true;
  } else {
    if (calculation.calculation_kind !== 'PRICE'
      || inputs.some(i => i.input_role !== 'CONSIDERATION_COMPONENT')) return null;
    components = inputs; amount = result.amount;
    includesContingent = inputs.some(i => i.payment_timing === 'CONTINGENT') ? true : null;
  }
  if (!decimal(amount) || Number(amount) !== row.value) return null;
  return { event_id: detail.event.event_id, metric, amount, value: row.value, currency: row.currency,
    basis: row.basis, qualifier: row.qualifier, includes_contingent: includesContingent,
    components: clone(components), references: clone(refs), source_indices: clone(row.source_units) };
}

function difference(current, prior, metric) {
  if (!current || !prior || current.currency !== prior.currency || current.basis !== prior.basis) return null;
  const amount = subtract(current.amount, prior.amount), value = Number(amount);
  return { metric, amount, value, currency: current.currency, basis: current.basis,
    direction: value === 0 ? 'UNCHANGED' : value > 0 ? 'INCREASE' : 'DECREASE',
    approximate: [current, prior].some(o => o.qualifier.startsWith('APPROXIMATE')),
    includes_contingent: current.includes_contingent === true || prior.includes_contingent === true ? true
      : current.includes_contingent === false && prior.includes_contingent === false ? false : null,
    comparison_basis: metric === 'UPFRONT' ? 'EXPLICIT_UPFRONT_COMPONENTS'
      : current.metric === 'MAXIMUM' && prior.metric === 'MAXIMUM' ? 'NOMINAL_MAXIMUM_VALUES'
        : 'STATED_PER_SHARE_VALUES_WITH_OPERAND_QUALIFIERS',
    current, prior, source_indices: [...new Set([...current.source_indices, ...prior.source_indices])].sort((a, b) => a - b),
    limitation: metric === 'UPFRONT' ? 'No payment is asserted to have occurred.'
      : 'Change in disclosed values, not guaranteed proceeds or risk-adjusted value. Preserve both operand qualifiers.' };
}

function bidder(detail,{allowUnknownTarget=false}={}) {
  const origin = detail?.proposal?.origin;
  return detail?.schema === 'combined-event-detail/1' && detail.event?.concept_id === 'bid.proposal'
    && origin?.status === 'STATED' && origin.is_bidder_proposal === true
    && nonblank(origin.actor) && (nonblank(origin.target)||allowUnknownTarget&&origin.target==null) && origin.actor !== origin.target;
}

function explicitPrior(detail){
  if((detail.proposal?.explicit_changes||[]).some(change=>change.held_fields?.some(
    row=>['concept_id','prior_bid_reference','revised_bid_reference'].includes(row.field))))return {status:'EXPLICIT_PRIOR_UNAVAILABLE'};
  const rows=(detail.proposal?.prior_offers||[]).filter(row=>row.basis?.includes('TYPED_PRIOR_AND_REVISED_REFERENCES'));
  const stated=(detail.proposal?.explicit_changes||[]).some(row=>row.value?.prior_bid_reference?.kind==='CANDIDATE');
  if(!rows.length)return stated?{status:'EXPLICIT_PRIOR_UNAVAILABLE'}:null;
  if(rows.length!==1)return {status:'AMBIGUOUS_PRIOR'};
  const prior=rows[0],matches=(reference,event)=>reference?.kind==='CANDIDATE'
    &&reference.candidate_id===event.reference?.record_ref?.record_id&&reference.concept_id==='bid.proposal'
    &&event.reference.evidence_span_ids?.includes(reference.evidence_span_id);
  if(prior.event?.event_id===detail.event.event_id||!prior.proofs?.some(proof=>proof.concept_id==='bid.change'
    &&!proof.held_fields?.some(row=>['concept_id','prior_bid_reference','revised_bid_reference'].includes(row.field))
    &&matches(proof.value?.prior_bid_reference,prior.event)&&matches(proof.value?.revised_bid_reference,detail.event)))return {status:'EXPLICIT_PRIOR_UNAVAILABLE'};
  return {status:'PRIOR_AVAILABLE',prior_event:prior.event};
}

function component(total, kind) {
  if(!total)return null;
  const rows=total.components.filter(input=>input.input_role==='CONSIDERATION_COMPONENT'&&(
    kind==='CVR'?input.payment_timing==='CONTINGENT'&&/\bCVR\b/i.test(input.label||'')
      :input.payment_timing!=='CONTINGENT'&&/\bcash\b/i.test(input.label||'')
        &&!/\bmix\b|stock\s*(?:and|or|\/|\+)\s*cash|cash\s*(?:and|or|\/|\+)\s*stock/i.test(input.label||'')));
  if(!rows.length||rows.some(input=>input.currency!==total.currency||input.amount_basis!==total.basis||!decimal(input.amount)))return null;
  const parts=rows.map(input=>decimal(input.amount)),scale=Math.max(...parts.map(part=>part.scale));
  const sum=parts.reduce((value,part)=>value+scaled(part,scale),0n).toString().padStart(scale+1,'0');
  const amount=scale?sum.slice(0,-scale)+'.'+sum.slice(-scale):sum;
  const approximate=total.qualifier.startsWith('APPROXIMATE')||rows.some(input=>/\bapproximately\b/i.test(input.label));
  const capped=kind==='CVR'||rows.some(input=>/\bup to\b|\bmaximum\b|\bupper bound\b/i.test(input.label));
  return {...clone(total),metric:kind,amount,value:Number(amount),components:clone(rows),
    qualifier:approximate?(capped?'APPROXIMATE_UP_TO':'APPROXIMATE'):capped?'UP_TO':'STATED',includes_contingent:kind==='CVR'};
}

function compareProposalConsideration({ current_event_id, proposals, summary_events = null } = {}) {
  if (!Array.isArray(proposals) || proposals.some(p => !p?.event?.event_id)
    || new Set(proposals.map(p => p.event.event_id)).size !== proposals.length) fail('INPUT_INVALID');
  const current = proposals.find(p => p.event.event_id === current_event_id);
  if (!current) fail('CURRENT_MISSING');
  for (const detail of proposals) if (BINDING_KEYS.some(k => !nonblank(current.binding?.[k])
    || current.binding[k] !== detail.binding?.[k])) fail('BINDING_MISMATCH');
  const empty = { current_event_id, prior_event: null, upfront: null, nominal_maximum: null,offered_price:null,
    scope: 'SUPPLIED_READING_PROPOSALS_NOT_NEW_SOURCE_EXAMINATION', prior_consideration: null };
  const explicit=explicitPrior(current);
  if (!bidder(current,{allowUnknownTarget:!!explicit})) return { ...empty, status: 'NOT_BIDDER_PROPOSAL' };
  const origin = current.proposal.origin;
  const eligible = proposals.filter(p => bidder(p,{allowUnknownTarget:!!explicit}) && p.proposal.origin.actor === origin.actor
    &&(explicit?(!origin.target||!p.proposal.origin.target||sameTarget(p.proposal.origin.target,origin.target)):p.proposal.origin.target===origin.target));
  let selected;
  if(explicit)selected=explicit;
  else if (summary_events !== null) {
    const summary = summary_events.find(e => e.id === current_event_id);
    if (!summary || summary.card?.party !== origin.actor || JSON.stringify(summary.date) !== JSON.stringify(current.event.date)) fail('SUMMARY_CURRENT_MISMATCH');
    selected = priorProposalEvent(summary, summary_events);
  } else selected = selectPrior(current, eligible, () => origin.actor, p => p.event.event_id, p => p.event.date);
  if (!selected.prior_event) return { ...empty, status: selected.status, candidate_event_ids: selected.candidate_event_ids };
  const priorId = selected.prior_event.id || selected.prior_event.event_id || selected.prior_event.event?.event_id;
  const prior = eligible.find(p => p.event.event_id === priorId);
  if (!prior) return { ...empty, status: 'PRIOR_DETAIL_UNAVAILABLE', prior_event: clone(selected.prior_event) };
  if(explicit&&!equal(selected.prior_event.reference,prior.event.reference))fail('EXPLICIT_PRIOR_REFERENCE_CHANGED');
  if (summary_events !== null && JSON.stringify(selected.prior_event.date) !== JSON.stringify(prior.event.date)) fail('SUMMARY_PRIOR_MISMATCH');
  const currentTotal = operand(current, 'MAXIMUM') || operand(current, 'EQUIVALENT');
  const priorTotal = operand(prior, 'MAXIMUM') || operand(prior, 'EQUIVALENT');
  const upfront = difference(operand(current, 'INITIAL'), operand(prior, 'INITIAL'), 'UPFRONT');
  const maximum = difference(currentTotal, priorTotal, 'NOMINAL_MAXIMUM');
  const offered=difference(operand(current,'OFFERED_PRICE'),operand(prior,'OFFERED_PRICE'),'OFFERED_PRICE');
  const components=['CASH','CVR'].map(kind=>{
    const currentComponent=component(currentTotal,kind),priorComponent=component(priorTotal,kind);
    return {kind,current:currentComponent,prior:priorComponent,
      delta:difference(currentComponent,priorComponent,kind)};
  }).filter(row=>row.current);
  return { ...empty, status: upfront || maximum || offered ? 'COMPARABLE' : 'PRIOR_WITHOUT_COMPARABLE_AMOUNTS',
    prior_event: clone(prior.event), prior_consideration: clone(prior.proposal.current?.consideration || null),
    upfront, nominal_maximum: maximum, offered_price:offered, components,
    unavailable: { upfront: upfront ? null : 'Explicit comparable upfront amounts are unavailable.',
      nominal_maximum: maximum ? null : 'Comparable stated per-share values are unavailable.' } };
}

module.exports = { priorProposalEvent, compareProposalConsideration };
