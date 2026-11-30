import Head from 'next/head';
import { gzipSync } from 'node:zlib';
import { inflate } from 'pako/lib/inflate';
import { EmptyState } from '../../components/UI';
import ProvisionRail from '../../components/research/native/product/ProvisionRail';
import PwBar from '../../components/research/ApogeeBar';
import ProvisionTables from '../../components/research/native/product/ProvisionTables';
import ProvisionAnswers from '../../components/research/native/product/ProvisionAnswers';
import { walk } from '../../lib/product/fact-components';
import { buildTableView } from '../../lib/research/native-shared/product/table-view';
import legalSchemaV2 from '../../contracts/product/legal-schema.v2.json';
import tableShapesV3 from '../../lib/research/native-shared/contracts/product/table-shapes.v3.json';
import { useMemo, useEffect } from 'react';
import { seedAccessStatus } from '../../lib/research/seed-access';
import { resolveSeedDatabase } from '../../lib/research/seed-database';
import { nativePublishedAgreement } from '../../lib/research/published-agreement';
import { apogeeCashSelection } from '../../lib/research/apogee-cash-selection';
import { compareAcross } from '../../lib/product/provision-compare';
import { normalizeComparisonView, marketDistribution } from '../../lib/research/native-shared/product/comparison-view';

export async function getServerSideProps({ req, res, query }) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (await seedAccessStatus(req) !== 200) return { notFound: true };
  const agreement = nativePublishedAgreement(await resolveSeedDatabase());
  if (!agreement) return { notFound: true };
  // Keep the release in the owner response and under the serverless response-size limit.
  const release = gzipSync(JSON.stringify(agreement)).toString('base64');
  return { props: { release, showCashEvidence: query.evidence === 'cash-per-share' } };
}

function sourceHref(component) {
  return '/research/agreement?deal=d13&at=' + component.start_byte + '&end=' + component.end_byte;
}

function sourceSections(agreement) {
  const bytes = new TextEncoder().encode(agreement.canonicalText);
  const decoder = new TextDecoder();
  const sections = agreement.sourceSections.map(({start,end}) => ({
    start_byte: start, end_byte: end, exact_text: decoder.decode(bytes.subarray(start,end)),
  }));
  const byFact = new Map();
  const byComponent = new Map();
  for (const fact of agreement.facts) {
    const part = fact.components.find(component => component.origin === 'OWN') || fact.components[0];
    const section = sections.find(row => row.start_byte <= part?.start_byte && part.start_byte < row.end_byte);
    if (section) byFact.set(fact.fact_id || fact.review_item_id, section);
    for (const [item] of walk(fact.components)) {
      const origin = sections.find(row => row.start_byte <= item.start_byte && item.start_byte < row.end_byte);
      if (origin) byComponent.set(item.component_id, origin);
    }
  }
  return { byFact, byComponent };
}

export default function ReleasedDealPage({ release, showCashEvidence }) {
  const agreement = useMemo(() => {
    const bytes = Uint8Array.from(atob(release), char => char.charCodeAt(0));
    return JSON.parse(inflate(bytes, { to: 'string' }));
  }, [release]);
  const sections = useMemo(() => sourceSections(agreement), [agreement]);
  const tableView = useMemo(() => {
    const view = buildTableView({ facts: agreement.facts, heldFacts: [], tableShapes: tableShapesV3, legalSchema: legalSchemaV2 });
    const bySection = new Map(view.sections.map(section => [section.section_key, section]));
    // Every rail destination must open, including schema sections omitted by the release.
    const sections = tableShapesV3.sections.filter(section => section.section_key !== 'defined-terms').map(section =>
      bySection.get(section.section_key) || { ...section, tables: [], unavailable: true });
    return { ...view, sections };
  }, [agreement]);
  const cashSelection = useMemo(() => showCashEvidence ? apogeeCashSelection(tableView) : null, [tableView, showCashEvidence]);
  useEffect(() => {
    if (!cashSelection) return;
    document.getElementById('provision-section-consideration-hero')?.scrollIntoView({ block: 'start' });
  }, [cashSelection]);
  const market = useMemo(() => Object.fromEntries(compareAcross([agreement], tableShapesV3).map(row =>
    [[row.table_key, row.row_label].join('\u001f'), {n: row.n, distribution: row.distribution}])), [agreement]);
  const tableMarket = useMemo(() => marketDistribution([{
    ...normalizeComparisonView({view: tableView, facts: agreement.facts, tableShapes: tableShapesV3}),
    run_id: agreement.run_id, agreement_label: agreement.agreement_label,
  }]), [agreement, tableView]);
  useEffect(() => {
    const reveal = () => {
      const details = document.getElementById('released-provision-tables');
      if (details) details.open = true;
    };
    if (window.location.hash.startsWith('#provision-section-')) reveal();
    window.addEventListener('pm:open-section', reveal);
    return () => window.removeEventListener('pm:open-section', reveal);
  }, []);
  const unreviewed = agreement.facts.filter((fact) => fact.decided_by_role !== 'LAWYER').length;
  const date = agreement.agreement_date
    ? new Date(agreement.agreement_date).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    : null;
  return (
    <div className="pw-provisions min-h-screen bg-white text-[#03203D]" data-testid="released-deal-page">
      <Head><title>{`Corpus - ${agreement.agreement_label}`}</title></Head>
      <PwBar active="index" />
      <div className="flex">
      <ProvisionRail sections={tableShapesV3.sections} title={agreement.agreement_label} topOffset={58} />
      <div className="min-w-0 flex-1 border-t-[10px] border-[#B9C8DA] px-[max(16px,min(4vw,64px))] py-[clamp(28px,4vw,56px)]" data-testid="released-screen">
        <header className="mb-[24px]" data-testid="released-header">
          <div className="flex flex-wrap items-center gap-[7px]">
            <p className="font-ui text-[12px] font-bold uppercase tracking-[0.1em] text-[#0B3D71]">Released</p>
            <span className="inline-flex items-center rounded-full bg-green-100 px-[6px] py-[1px] text-[9px] font-ui font-medium uppercase tracking-wide text-green-800">V2</span>
            {agreement.released_with_warning ? (
              <span className="inline-flex items-center rounded-full bg-amber-100 px-[6px] py-[1px] text-[9px] font-ui font-medium uppercase tracking-wide text-amber-800" data-testid="release-health-warning">Health warning</span>
            ) : null}
            {unreviewed > 0 ? (
              <span className="inline-flex items-center rounded-full bg-[#F1F4F8] px-[6px] py-[1px] text-[9px] font-ui font-medium uppercase tracking-wide text-[#33475E]" data-testid="not-lawyer-reviewed">{unreviewed} facts not lawyer-reviewed</span>
            ) : null}
          </div>
          <h1 className="mt-[10px] font-sans font-extrabold leading-[.96] tracking-[-.05em] text-[#03203D]" style={{ fontSize: 'clamp(34px,4.4vw,62px)' }}>{agreement.agreement_label}</h1>
          <p className="mt-[10px] font-ui text-[12px] uppercase tracking-[0.1em] text-[#6B7785]">
            {[date, `${agreement.facts.length} facts`].filter(Boolean).join(' · ')}
            {agreement.retrieval_url ? <> · <a href={agreement.retrieval_url} target="_blank" rel="noreferrer" className="underline">SEC exhibit</a></> : null}
          </p>
          <div className="mt-[14px] border-t-[10px] border-[#B9C8DA]" />
          {agreement.released_with_warning ? (
            // The design system's one warning shape: wash panel, 6px navy
            // left border, dark text. Not a red banner.
            <p className="mt-[18px] border-l-[6px] border-[#03203D] bg-[#F1F4F8] px-[22px] py-[16px] font-body text-[19px] leading-[1.4] text-[#33475E]" data-testid="release-warning-callout">
              <b className="font-sans tracking-[-.02em]">Health warning.</b>{' '}
              {agreement.release_warning?.detail || 'Released on the owner\'s acknowledgement, not a full lawyer attestation.'}
            </p>
          ) : null}
        </header>
        {agreement.facts.length === 0
          ? <EmptyState icon="" title="No published facts in this release" description="The release exists but carries no layered facts." />
          : <ProvisionAnswers facts={agreement.facts} market={market} agreementCount={1} sourceHref={sourceHref} />}
        {agreement.facts.length === 0 ? null : <details open={cashSelection ? true : undefined} id="released-provision-tables" className="mt-[28px]"><summary className="cursor-pointer font-ui text-[13px] font-semibold text-[#0B3D71]">The provision tables</summary>
          <div className="mt-[12px]"><ProvisionTables
              key={cashSelection ? 'cash-evidence' : 'release'}
              initialSelection={cashSelection}
              tableView={tableView}
              initialMarket={tableMarket}
              sectionTextByFactId={sections.byFact}
              sectionTextByComponentId={sections.byComponent}
              facts={agreement.facts}
              // The coded answers are the point of the page (Ben, 2026-10-27:
              // the answer before the words). Since 2026-11-01 the answer
              // is set as text with the codes off ("we don't have to use
              // pills ... it makes it a bit hard to read"); "Show codes"
              // brings the chips up.
              sourceHref={sourceHref}
            /></div></details>}
      </div>
      </div>
    </div>
  );
}

ReleasedDealPage.noLayout = true;
