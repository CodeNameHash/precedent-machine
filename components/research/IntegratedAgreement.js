import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { inflate } from 'pako/lib/inflate';
import ProvisionTables from '../product/ProvisionTables';
import ProvisionAnswers from '../product/ProvisionAnswers';
import { walk } from '../../lib/product/fact-components';
import { buildTableView, emptySectionReason } from '../../lib/product/table-view';
import { compareAcross } from '../../lib/product/provision-compare';
import { normalizeComparisonView, marketDistribution } from '../../lib/product/comparison-view';
import { apogeeCashSelection } from '../../lib/research/apogee-cash-selection';
import legalSchema from '../../contracts/product/legal-schema.v2.json';
import shapes from '../../contracts/product/table-shapes.v3.json';
import SourceOverlay from '../review-v2/SourceOverlay';
import MergertraceStyles from '../review-v2/MergertraceStyles';

const OriginalReview = dynamic(() => import('./native/ResearchReviewPage'));
// A compared deal in the evidence sidebar links to the research release.
const researchMarketDealHref = () => '/research/apogee';
const families = Object.assign(Object.create(null), {
  structure: /^(structure|consideration|equity-awards)/,
  protections: /^(nosol|termination|tail-fee|go-shop|deal-protection)/,
  regulatory: /^(antitrust|regulatory|votes-approvals)/,
  closing: /^(conditions|closing|mae-definition)/,
});

function model(agreement, published) {
  const text = published ? agreement.canonicalText : agreement.text;
  const bytes = new TextEncoder().encode(text);
  const decoder = new TextDecoder();
  const context = (start,end) => ({start_byte:start, end_byte:end, exact_text:decoder.decode(bytes.subarray(start,end))});
  const byFact = new Map(), byComponent = new Map(), parentFact = new Map();
  if (!published) {
    const ranges = new Map(Object.entries(agreement.contextRanges).map(([key, bounds]) => [key, context(...bounds)]));
    for (const fact of agreement.facts) byFact.set(fact.fact_id,ranges.get(fact.contextKey));
    return {view:agreement.tableView, byFact, byComponent};
  }
  const sections = agreement.sourceSections.map(({start,end}) => context(start,end));
  for (const fact of agreement.facts) {
    for (const [part] of walk(fact.components)) {
      parentFact.set(part.component_id, fact.fact_id || fact.review_item_id);
      const section = sections.find(row => row.start_byte <= part.start_byte && part.start_byte < row.end_byte);
      if (section) byComponent.set(part.component_id, section);
    }
    const primary = fact.components.find(part => part.origin === 'OWN') || fact.components[0];
    byFact.set(fact.fact_id || fact.review_item_id,byComponent.get(primary?.component_id));
  }
  const view = buildTableView({facts:agreement.facts, heldFacts:[], tableShapes:shapes, legalSchema});
  const actual = new Map(view.sections.map(section => [section.section_key,section]));
  view.sections = shapes.sections.filter(section => section.section_key !== 'defined-terms').map(section =>
    actual.get(section.section_key) || {...section,tables:[],unavailable:true,empty_reason:emptySectionReason(section,agreement.facts)});
  const market = Object.fromEntries(compareAcross([agreement],shapes).map(row =>
    [[row.table_key,row.row_label].join('\u001f'),{n:row.n,distribution:row.distribution}]));
  const tableMarket = marketDistribution([{...normalizeComparisonView({view,facts:agreement.facts,tableShapes:shapes}),
    run_id:agreement.run_id,agreement_label:agreement.agreement_label}]);
  return {view, byFact, byComponent, parentFact, market, tableMarket};
}

function locateFact(view, fact, component) {
  if (!fact) return null;
  const id = fact.fact_id || fact.review_item_id;
  for (const section of view.sections) for (const table of section.tables) {
    const index = table.rows?.findIndex(row => row.backing_facts?.some(item => item.fact_id === id)
      || row.cells?.some(cell => cell.fact_ids?.includes(id)));
    if (index >= 0) {
      const cell = table.rows[index].cells?.find(value => value.fact_ids?.includes(id));
      return {tableKey:table.table_key,rowIndex:index,columnId:cell?.column_id,componentId:component,
        componentIds:[component],factId:id,sourceTab:true};
    }
  }
  return {factId:id,componentId:component,componentIds:[component],sourceTab:true};
}

function AgreementContent({agreement, dealId, active, query}) {
  const router = useRouter();
  const published = dealId === 'd13';
  const data = useMemo(() => model(agreement,published),[agreement,published]);
  const view = useMemo(() => {
    const filter = families[active];
    const sections = data.view.sections.filter(section => !filter || filter.test(section.section_key));
    // The record opens on the per-share price. Keep its table beside the
    // evidence drawer without scrolling the deal identity off the screen.
    const consideration = sections.find(section => section.section_key === 'consideration-hero');
    return {...data.view, defined_terms:filter ? [] : data.view.defined_terms,
      sections:consideration ? [consideration, ...sections.filter(section => section !== consideration)] : sections};
  },[data,active]);
  const cash = useMemo(() => published ? apogeeCashSelection(data.view) : null,[published,data]);
  // Below the lg breakpoint the evidence drawer covers the whole page, so the record opens
  // on its provisions there and the reader opens evidence by choosing a term.
  // This component mounts after a client fetch, so the viewport is known.
  const [narrow] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches);
  const cashDefault = !narrow && query.view !== 'source' && (!families[active] || active === 'structure') && query.evidence !== 'closed';
  const id = query.claim || query.fact || (cashDefault && (published ? cash?.factId : 'consideration-hero-cash-per-share'));
  const fact = agreement.facts.find(item => (item.fact_id || item.review_item_id) === id);
  const selection = useMemo(() => cash && id === cash.factId && !query.component ? cash :
    locateFact(view,fact,query.component || fact?.components[0]?.component_id),[view,cash,fact,id,query.component]);
  const base = '/research/seed?' + new URLSearchParams({deal:dealId,section:'agreement',...(families[active] ? {family:active === 'structure' ? 'agreement' : active} : {})});
  const recordSelection = useCallback(next => {
    const target = {...router.query,deal:dealId,section:'agreement'};
    delete target.fact;
    delete target.field;
    delete target.evidence;
    delete target.claim;
    delete target.component;
    if (next) {
      target.claim = next.factId;
      if (next.componentId) target.component = next.componentId;
    } else {
      target.evidence = 'closed';
    }
    router.replace({pathname:'/research/seed',query:target},undefined,{shallow:true,scroll:false});
  },[router,dealId]);
  const sourceHref = component => {
    const claim = component.fact_id || data.parentFact?.get(component.component_id);
    const target = new URLSearchParams({view:'source',at:component.start_byte,end:component.end_byte});
    if (claim) target.set('claim',claim);
    if (component.component_id) target.set('component',component.component_id);
    return base + '&' + target;
  };
  const text = published ? agreement.canonicalText : agreement.text;
  const range = useMemo(() => {
    if (query.view !== 'source') return null;
    if (query.at === undefined && query.end === undefined && fact && !published) {
      return {start:fact.sourceStart,end:fact.sourceEnd};
    }
    if (!/^\d+$/.test(query.at) || !/^\d+$/.test(query.end)) return null;
    const bytes = new TextEncoder().encode(text), start = Number(query.at), end = Number(query.end);
    if (start >= end || end > bytes.length) return null;
    // Producer offsets count UTF-8 bytes; the reader slices JavaScript strings.
    try {
      const decoder = new TextDecoder('utf-8',{fatal:true});
      const before = decoder.decode(bytes.subarray(0,start));
      return {start:before.length,end:before.length + decoder.decode(bytes.subarray(start,end)).length};
    } catch { return null; }
  },[query.view,query.at,query.end,text,published,fact]);
  const family = !families[query.family] && query.family;
  useEffect(() => {
    if (family && view.sections.some(section => section.section_key === family)) {
      document.getElementById('provision-section-' + family)?.scrollIntoView({block:'start'});
    }
  },[family,view]);
  if (query.view === 'source') {
    if (!range) return <p role="alert">This source passage is unavailable. <Link href={base}>Return to agreement provisions</Link></p>;
    const back = new URLSearchParams();
    if (query.claim || query.fact) back.set('claim',query.claim || query.fact);
    if (query.component) back.set('component',query.component);
    return <div className="mtx"><MergertraceStyles />
      <SourceOverlay open fullText={text} canonicalText start={range.start} end={range.end} status="exact-quote"
        title={fact?.headline?.label || 'Source passage'} sectionRef={fact?.section_reference}
        agreementTitle={agreement.title || agreement.agreement_label}
        onClose={() => window.location.assign(base + (back.size ? '&' + back : ''))}/></div>;
  }
  const links = <div className="mb-3 flex flex-wrap items-center gap-3 font-ui text-xs">
    <label>Provision family <select aria-label="Provision family" defaultValue={family || ''} className="ml-1 max-w-full border border-[#B9C8DA] bg-white p-1"
      onChange={event => {
        const key = event.target.value;
        window.dispatchEvent(new CustomEvent('pm:open-section',{detail:{sectionKey:key}}));
        document.getElementById('provision-section-' + key)?.scrollIntoView({block:'start'});
      }}><option value="" disabled>Jump to provision</option>
      {view.sections.map(section => <option key={section.section_key} value={section.section_key}>{section.title}</option>)}</select></label>
    {!published && <Link className="underline" href={base + '&view=original'}>Original agreement review</Link>}
    <a className="underline" href={agreement.exhibit || agreement.retrieval_url} target="_blank" rel="noreferrer">SEC exhibit</a>
  </div>;
  return <div className="pw-provisions integrated-agreement min-w-0 text-[#03203D]" data-testid="integrated-agreement">
    {links}
    {published && !families[active] && <details className="mb-4">
      <summary className="cursor-pointer font-ui text-sm font-semibold">Published legal summary</summary>
      <ProvisionAnswers facts={agreement.facts} market={data.market} agreementCount={1} sourceHref={sourceHref}/>
    </details>}
    <ProvisionTables key={active} tableView={view} facts={agreement.facts}
      openSourceOnSelect initialSelection={selection} onSelectionChange={recordSelection} initialMarket={data.tableMarket}
      sectionTextByFactId={data.byFact} sectionTextByComponentId={data.byComponent} sourceHref={sourceHref}
      marketDealHref={researchMarketDealHref}/>
    <style jsx global>{`.integrated-agreement [data-testid="section-jump"]{display:none}.integrated-agreement [data-testid="table-value"]{display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}`}</style>
  </div>;
}

export default function IntegratedAgreement({deal,active}) {
  const {query} = useRouter();
  const id = deal.id;
  const original = id !== 'd13' && (query.view === 'original' || Boolean(query.card));
  const [loaded,setLoaded] = useState(null);
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    if (original) return;
    const controller = new AbortController();
    fetch('/api/research/review/' + encodeURIComponent(id) + '?part=workspace',{signal:controller.signal})
      .then(async response => {
        if (!response.ok) throw Error();
        const {packed} = await response.json();
        const agreement = JSON.parse(inflate(Uint8Array.from(atob(packed), c => c.charCodeAt(0)),{to:'string'}));
        if (!controller.signal.aborted) setLoaded({id,agreement});
      }).catch(() => {if (!controller.signal.aborted) setLoaded({id,error:true});});
    return () => controller.abort();
  },[id,original,retry]);
  if (original) return <><Link href={'/research/seed?' + new URLSearchParams({deal:id,section:'agreement'})}>Agreement provisions</Link>
    <OriginalReview key={id} researchId={id} embedded/></>;
  if (loaded?.id !== id) return <p role="status">Loading agreement provisions…</p>;
  if (loaded.error) return <p role="alert">Agreement provisions are unavailable. <button onClick={() => {setLoaded(null);setRetry(n=>n+1);}}>Retry</button></p>;
  return <AgreementContent key={id} agreement={loaded.agreement} dealId={id} active={query.family === 'agreement' ? 'structure' : families[query.family] ? query.family : active} query={query}/>;
}
