import Head from 'next/head';
import Link from 'next/link';
import { useEffect, useMemo } from 'react';
import { gzipSync } from 'node:zlib';
import { inflate } from 'pako/lib/inflate';
import Layout from '../../../components/research/native/Layout';
import ReviewPage from '../../../components/research/native/ResearchReviewPage';
import ApogeeBar from '../../../components/research/ApogeeBar';
import ProvisionRail from '../../../components/research/native/product/ProvisionRail';
import ProvisionTables from '../../../components/research/native/product/ProvisionTables';
import SourceOverlay from '../../../components/review-v2/SourceOverlay';
import MergertraceStyles from '../../../components/review-v2/MergertraceStyles';
import { nativeAgreementWorkspace } from '../../../lib/research/native-agreement-workspace';
import { seedAccessStatus } from '../../../lib/research/seed-access';
import { hasNativeReview } from '../../../lib/research/native-review-route';

export async function getServerSideProps({ req, res, params, query }) {
  res.setHeader('Cache-Control', 'private, no-store');
  const id = params.id;
  if (await seedAccessStatus(req) !== 200 || !hasNativeReview(id)) return { notFound: true };
  if (query.view === 'original' || query.card) return { props: { seedId: id, original: true } };
  const agreement = nativeAgreementWorkspace(id);
  const initialFact = agreement.facts.find(fact => fact.fact_id === query.fact) || agreement.facts.find(fact => fact.fact_id === 'consideration-hero-cash-per-share') || agreement.facts[0];
  if (query.fact && initialFact?.fact_id !== query.fact) return { notFound: true };
  if (query.view === 'source' && !query.fact) return { notFound: true };
  const packed = gzipSync(JSON.stringify(agreement)).toString('base64');
  return { props: { seedId: id, packed, initialFactId: initialFact.fact_id, source: query.view === 'source' } };
}

function Agreement({ seedId, packed, initialFactId, source }) {
  const agreement = useMemo(() => JSON.parse(inflate(Uint8Array.from(atob(packed), c => c.charCodeAt(0)), { to: 'string' })), [packed]);
  const { tableView, text, facts, title } = agreement;
  const fact = facts.find(item => item.fact_id === initialFactId);
  const initial = useMemo(() => {
    for (const section of tableView.sections) {
      const table = section.tables[0];
      const rowIndex = table.rows.findIndex(row => row.backing_facts[0].fact_id === fact.fact_id);
      if (rowIndex >= 0) return { tableKey: table.table_key, rowIndex, columnId: 'reading', componentId: fact.components[0].component_id,
        componentIds: [fact.components[0].component_id], factId: fact.fact_id, sourceTab: true };
    }
    return null;
  }, [tableView, fact]);
  const contexts = useMemo(() => {
    const bytes = new TextEncoder().encode(text);
    const decoder = new TextDecoder();
    const ranges = new Map(Object.entries(agreement.contextRanges).map(([key, [start, end]]) =>
      [key, { start_byte: start, end_byte: end, exact_text: decoder.decode(bytes.subarray(start, end)) }]));
    return new Map(facts.map(item => [item.fact_id, ranges.get(item.contextKey)]));
  }, [agreement, text, facts]);
  useEffect(() => {
    if (source || !initial) return;
    document.getElementById('provision-section-' + initial.tableKey)?.scrollIntoView({ block: 'start' });
  }, [source, initial]);
  const base = '/research/review/' + seedId;
  const sourceHref = component => base + '?view=source&fact=' + encodeURIComponent(component.fact_id);
  if (source) return (
    <div className="mtx"><Head><title>{title + ' · Source agreement'}</title></Head><MergertraceStyles />
      <SourceOverlay open fullText={text} start={fact.sourceStart} end={fact.sourceEnd} status="exact-quote"
        agreementTitle={title} title={fact.headline.label} sectionRef={fact.section_reference}
        onClose={() => window.location.assign(base + '?fact=' + encodeURIComponent(fact.fact_id))} />
    </div>
  );
  return (
    <div className="pw-provisions historic-agreement min-h-screen bg-white text-[#03203D]" data-testid="native-agreement-page">
      <Head><title>{title + ' · Agreement provisions'}</title></Head>
      <ApogeeBar dealId={seedId} />
      <div className="flex">
        <ProvisionRail sections={tableView.sections} title={title} topOffset={58} />
        <main className="min-w-0 flex-1 border-t-[10px] border-[#B9C8DA] px-[max(16px,min(4vw,64px))] py-[clamp(28px,4vw,56px)]">
          <header className="mb-6 border-b-[10px] border-[#B9C8DA] pb-4">
            <p className="font-ui text-xs font-bold uppercase tracking-[.1em] text-[#0B3D71]">Agreement provisions</p>
            <h1 className="mt-2 font-sans font-extrabold leading-[.96] tracking-[-.05em]" style={{fontSize:'clamp(34px,4.4vw,62px)'}}>{title}</h1>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 font-ui text-xs text-[#33475E]">
              <span>Signed {agreement.signed}</span>
              <Link className="underline" href={base + '?view=original'}>Original agreement review</Link>
              <a className="underline" href={agreement.exhibit} target="_blank" rel="noreferrer">SEC exhibit</a>
            </div>
          </header>
          <ProvisionTables tableView={tableView} facts={facts} openSourceOnSelect initialSelection={initial} sectionTextByFactId={contexts} sourceHref={sourceHref} />
        </main>
      </div>
      <style jsx global>{`.historic-agreement [data-testid="table-value"] { display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }`}</style>
    </div>
  );
}

export default function ResearchReview(props) {
  if (!props.original) return <Agreement key={props.seedId + props.initialFactId + props.source} {...props} />;
  return (
    <Layout readOnly recordHref={`/research/seed?deal=${props.seedId}`}>
      <ReviewPage key={props.seedId} researchId={props.seedId} />
    </Layout>
  );
}

ResearchReview.noLayout = true;
