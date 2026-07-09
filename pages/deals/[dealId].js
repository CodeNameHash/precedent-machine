import { useEffect } from 'react';
import { useRouter } from 'next/router';
import Link from 'next/link';
import Layout from '../../components/Layout';
import ProcessChart from '../../components/ProcessChart';
import EventCite from '../../components/EventCite';

const TABS = [
  ['overview', 'Overview'],
  ['key-terms', 'Key Terms'],
  ['conflicts', 'Conflicts & Interests'],
  ['documentation', 'Documentation'],
  ['parties', 'Parties & Advisors'],
  ['background', 'Background'],
];

export async function getServerSideProps({ params, query }) {
  const { getDealBundle, getSectionView } = require('../../lib/ui/data');
  const {
    buildDealView,
    headerStats,
    processShape,
    buildConflicts,
    buildDocumentation,
    buildKeyTermsRows,
    buildPartiesView,
    storylinesFreshness,
  } = require('../../lib/ui/deal-view');
  const { sectionMarks } = require('../../lib/ui/timeline');

  const bundle = await getDealBundle(params.dealId);
  if (!bundle) return { notFound: true };

  const tab = TABS.some(([t]) => t === query.tab) ? query.tab : 'overview';
  const view = buildDealView(bundle);

  const validBidders = new Set(view.bidders.map((b) => b.id));
  const selectedBidders =
    typeof query.bidders === 'string'
      ? query.bidders.split(',').filter((id) => validBidders.has(id))
      : [];

  // Background section location for deep links; text loads on that tab only.
  let backgroundMarkIds = [];
  {
    const candidates = [];
    for (const filing of bundle.filings) {
      const versions = [...(filing.filing_versions || [])].sort((a, b) =>
        (b.created_at || '').localeCompare(a.created_at || '')
      );
      if (versions[0]) candidates.push({ filing, version: versions[0] });
    }
    candidates.sort((a, b) => (b.filing.filing_date || '').localeCompare(a.filing.filing_date || ''));
    const hit = candidates.find((c) => c.version.section_map && Array.isArray(c.version.section_map.background));
    if (hit) {
      const [s, e] = hit.version.section_map.background;
      const fvEvents = bundle.events.filter((ev) => ev.filing_version_id === hit.version.id);
      backgroundMarkIds = sectionMarks(fvEvents, s, e).map((m) => m.id);
    }
  }

  let sectionView = null;
  let marks = [];
  if (tab === 'background') {
    sectionView = await getSectionView(params.dealId, 'background', bundle);
    if (sectionView.found) {
      const fvEvents = bundle.events.filter((e) => e.filing_version_id === sectionView.filingVersionId);
      marks = sectionMarks(fvEvents, sectionView.range[0], sectionView.range[1]).map((m) => ({
        id: m.id,
        start: m.start,
        end: m.end,
        unverified: !m.event.hallucination_check_passed,
        title: `${m.event.date_start || m.event.date_expression || 'undated'} — ${m.event.event_type}`,
      }));
    }
  }

  const props = {
    bundle,
    tab,
    selectedBidders,
    view,
    stats: headerStats(bundle, view),
    shape: processShape(view, bundle.events),
    conflicts: buildConflicts(bundle),
    docs: buildDocumentation(bundle.events),
    keyTerms: buildKeyTermsRows(bundle),
    partiesView: buildPartiesView(bundle, view),
    storylineFreshness: storylinesFreshness(bundle.deal, bundle.events),
    backgroundMarkIds,
    sectionView,
    marks,
  };
  return { props: JSON.parse(JSON.stringify(props)) };
}

/* ---------- shared renderers ---------- */

function renderNormalizedText(text, keyPrefix) {
  const parts = text.split(/(<h_synth level=\d>[\s\S]*?<\/h_synth>)/g);
  return parts.map((part, i) => {
    const m = /^<h_synth level=\d>([\s\S]*?)<\/h_synth>$/.exec(part);
    if (m) {
      return (
        <span key={`${keyPrefix}-${i}`} className="hsynth">
          {m[1]}
        </span>
      );
    }
    return part;
  });
}

function SectionText({ text, marks }) {
  const out = [];
  let cursor = 0;
  marks.forEach((mark, i) => {
    if (mark.start > cursor) out.push(renderNormalizedText(text.slice(cursor, mark.start), `t${i}`));
    out.push(
      <mark
        key={`m${i}`}
        id={`mk-${mark.id}`}
        className={mark.unverified ? 'unverified' : undefined}
        title={mark.title + (mark.unverified ? ' (UNVERIFIED extraction)' : '')}
      >
        {renderNormalizedText(text.slice(mark.start, mark.end), `mt${i}`)}
      </mark>
    );
    cursor = mark.end;
  });
  if (cursor < text.length) out.push(renderNormalizedText(text.slice(cursor), 'tail'));
  return <div className="section-text">{out}</div>;
}

function Stat({ k, v, title = null }) {
  return (
    <div className="m" title={title || undefined}>
      <div className="k">{k}</div>
      <div className={`v${v ? '' : ' na'}`}>{v || 'not extracted'}</div>
    </div>
  );
}

function SectHead({ title, count = undefined }) {
  return (
    <div className="sect-head">
      <span className="dot" />
      <h3>{title}</h3>
      {count !== undefined && <span className="ct">{count}</span>}
      <span className="rule" />
    </div>
  );
}

/* ---------- page ---------- */

export default function DealPage({
  bundle,
  tab,
  selectedBidders,
  view,
  stats,
  shape,
  conflicts,
  docs,
  keyTerms,
  partiesView,
  storylineFreshness,
  backgroundMarkIds,
  sectionView,
  marks,
}) {
  const { deal, events, storylines, filings, contingentArrangements, actorsById, priceTerms, terminationFees, overview } =
    bundle;
  const dealId = deal.deal_id;
  const markIdSet = new Set(backgroundMarkIds);
  const selectedSet = selectedBidders.length ? new Set(selectedBidders) : null;
  const biddersQ = selectedBidders.length ? `&bidders=${selectedBidders.join(',')}` : '';

  const filingByVersion = {};
  for (const f of filings) for (const v of f.filing_versions || []) filingByVersion[v.id] = f;
  const eventById = {};
  for (const e of events) eventById[e.id] = e;

  const storylineByEvent = {};
  for (const s of storylines) {
    for (const se of s.storyline_events || []) {
      if (!se.event) continue;
      (storylineByEvent[se.event.id] = storylineByEvent[se.event.id] || []).push(s.headline);
    }
  }

  const hrefFor = (eventId) => {
    if (markIdSet.has(eventId)) return `/deals/${dealId}?tab=background&event=${eventId}${biddersQ}#mk-${eventId}`;
    const e = eventById[eventId];
    const f = e && filingByVersion[e.filing_version_id];
    return f ? f.primary_document_url : '#';
  };
  const tabHref = (t) => `/deals/${dealId}?tab=${t}${biddersQ}`;

  const cite = (event, extra = {}) => (
    <EventCite
      key={extra.anchorId || event.id}
      dealId={dealId}
      event={event}
      backgroundMarkIds={markIdSet}
      bidderId={selectedBidders[0] || null}
      filingByVersion={filingByVersion}
      {...extra}
    />
  );

  const notes = [];
  if (filings.some((f) => f.form_type.startsWith('S-4'))) {
    notes.push('Background sourced from acquirer S-4/A (stock-for-stock path — target filed no merger proxy).');
  }
  if (filings.some((f) => f.form_type === 'DEFM14C')) {
    notes.push('DEFM14C information statement: approval by majority written consent, no proxy solicitation.');
  }

  return (
    <Layout title={deal.pm_target || dealId} wide>
      <div className="eyebrow">
        {deal.pm_sector || 'sector unknown'} · announced {deal.pm_announce_date || 'n/a'}
      </div>
      <h1>
        {deal.pm_target} <span className="vs">←</span> {deal.pm_acquirer}
      </h1>
      {notes.map((n) => (
        <div key={n} className="notice">
          <span className="chip warn">note</span> {n}
        </div>
      ))}

      {/* persistent header strip */}
      <div className="headstrip">
        <Stat k="Structure" v={stats.structure} />
        <Stat k="Price" v={stats.bump || stats.finalPrice || stats.firstPrice} title="first offer → final" />
        <Stat k="Termination fee" v={stats.terminationFee} />
        {stats.reverseFee && <Stat k="Reverse fee" v={stats.reverseFee} />}
        <Stat k="Target advisors" v={stats.targetAdvisors.slice(0, 2).join(', ') || null} title={stats.targetAdvisors.join(', ')} />
        <Stat k="Bidders" v={stats.bidderCount ? String(stats.bidderCount) : null} />
        <Stat k="Filings" v={stats.formTypes.join(', ')} />
        <Stat
          k="Data quality"
          v={`${stats.eventCount} events · ${stats.verifiedPct === null ? '—' : `${stats.verifiedPct}% verified`}`}
          title="share of extracted events passing the three-part hallucination guard"
        />
      </div>

      {/* the chart block — persistent above tabs */}
      {events.length === 0 ? (
        <div className="empty">
          No events to draw for this deal.
          <span className="why">
            {deal.storylines_status === 'pending'
              ? 'Queued for extraction — no extraction run has completed yet.'
              : `Extraction status is "${deal.storylines_status}" but zero events are stored. A re-extraction may be in progress; refresh shortly.`}
          </span>
        </div>
      ) : (
        <ProcessChart
          view={view}
          deal={deal}
          activeTab={tab}
          selectedBidders={selectedSet}
          storylineByEvent={storylineByEvent}
        />
      )}

      {/* tab bar */}
      <div className="tabs">
        {TABS.map(([t, label]) => (
          <Link key={t} href={tabHref(t)} className={t === tab ? 'active' : undefined}>
            {label}
            {t === 'conflicts' && <span className="n">{conflicts.coverage.length + conflicts.directors.length}</span>}
            {t === 'documentation' && <span className="n">{docs.reduce((n, g) => n + g.items.length, 0)}</span>}
          </Link>
        ))}
      </div>

      {tab === 'overview' && (
        <OverviewTab
          overview={overview}
          shape={shape}
          storylines={storylines}
          freshness={storylineFreshness}
          deal={deal}
          cite={cite}
          eventById={eventById}
          tabHref={tabHref}
        />
      )}
      {tab === 'key-terms' && (
        <KeyTermsTab stats={stats} priceTerms={priceTerms} terminationFees={terminationFees} keyTerms={keyTerms} eventById={eventById} hrefFor={hrefFor} />
      )}
      {tab === 'conflicts' && (
        <ConflictsTab conflicts={conflicts} actorsById={actorsById} contingentArrangements={contingentArrangements} cite={cite} eventById={eventById} />
      )}
      {tab === 'documentation' && <DocumentationTab docs={docs} cite={cite} deal={deal} />}
      {tab === 'parties' && <PartiesTab partiesView={partiesView} view={view} actorsById={actorsById} dealId={dealId} tab={tab} selectedBidders={selectedBidders} />}
      {tab === 'background' && <BackgroundTab sectionView={sectionView} marks={marks} deal={deal} />}
    </Layout>
  );
}

/* ---------- Overview ---------- */

function storylineTab(ruleName) {
  if (/conflict|counsel|advisor|family|rollover|payout|director/.test(ruleName)) return 'conflicts';
  if (/fee|cvr|price|go_shop|exclusivity|walk|ratchet/.test(ruleName)) return 'key-terms';
  return 'documentation';
}

function OverviewTab({ overview, shape, storylines, freshness, deal, cite, eventById, tabHref }) {
  const citedIds = overview
    ? [...new Set((overview.takeaways || []).flatMap((t) => t.event_ids || []))].filter((id) => eventById[id])
    : [];
  return (
    <div>
      {shape && (
        <div className="shape-line">
          <div className="m">
            <div className="k">First contact → signing</div>
            <div className="v">{shape.durationDays !== null ? `${shape.durationDays} days` : 'n/a'}</div>
          </div>
          <div className="m">
            <div className="k">Bidders in process</div>
            <div className="v">{shape.bidderCount}</div>
          </div>
          <div className="m">
            <div className="k">Price moves</div>
            <div className="v">{shape.priceMoves}</div>
          </div>
          <div className="m">
            <div className="k">Process window</div>
            <div className="v" style={{ fontSize: 13.5 }}>
              {shape.eventSpan[0]} → {shape.eventSpan[1]}
            </div>
          </div>
        </div>
      )}

      <h2>Key takeaways</h2>
      {!overview ? (
        <div className="empty">
          No AI overview generated for this deal yet.
          <span className="why">
            Overviews are generated from the extracted events (and cite them) by scripts/generate-overviews.js once
            extraction settles. Nothing is shown rather than an uncited summary.
          </span>
        </div>
      ) : (
        <>
          <div className="panel">
            {(overview.takeaways || []).map((t, i) => (
              <div className="takeaway" key={i}>
                <span className="n">{String(i + 1).padStart(2, '0')}</span>
                <div>
                  <div className="t">{t.text}</div>
                  {t.event_ids && t.event_ids.length > 0 && (
                    <div className="cites">
                      {t.event_ids.map((id) =>
                        eventById[id] ? (
                          <a key={id} href={`#cite-${id}`}>
                            {eventById[id].date_start || 'undated'} · {eventById[id].event_type.replace(/_/g, ' ')}
                          </a>
                        ) : null
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
            <div className="sub" style={{ marginTop: 10 }}>
              Generated by {overview.model} on {String(overview.generated_at).slice(0, 10)} from {overview.event_count}{' '}
              events. Verify against the cited spans below.
            </div>
          </div>
          {citedIds.length > 0 && (
            <div style={{ marginTop: 14 }}>{citedIds.map((id) => cite(eventById[id], { anchorId: `cite-${id}` }))}</div>
          )}
        </>
      )}

      <h2>Storylines</h2>
      {storylines.length === 0 ? (
        <div className="empty">
          {freshness === 'stale'
            ? 'Extraction has been refreshed since rules last ran — storylines are pending re-evaluation, not absent.'
            : freshness === 'never_ran'
              ? 'Rules have not been evaluated yet — extraction queued.'
              : 'Rules ran against every extracted event and none fired. That is a finding, not an error.'}
          <span className="why">
            {freshness === 'stale'
              ? `Rules last ran ${String(deal.storylines_last_run_at).slice(0, 16)}; events have been re-extracted since. Re-run the rule pack to refresh.`
              : freshness === 'never_ran'
                ? 'Storylines appear here once the rule engine has run.'
                : `Evaluated ${String(deal.storylines_last_run_at || '').slice(0, 16)}.`}
          </span>
        </div>
      ) : (
        <div className="story-chips">
          {storylines.map((s) => (
            <Link
              key={s.id}
              href={tabHref(storylineTab(s.rule_name))}
              className="story-chip"
              title={`${s.headline} — rule ${s.rule_name} v${s.rule_version}, severity ${s.severity}`}
            >
              {s.headline}
              <span className="sev">
                <i style={{ width: `${Math.round(Math.min(1, Number(s.severity) || 0) * 100)}%` }} />
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- Key Terms ---------- */

function KeyTermsTab({ stats, priceTerms, terminationFees, keyTerms, eventById, hrefFor }) {
  const colFor = (row) => {
    if (row.term === 'Offer price' || row.term.startsWith('Counterbid')) return 'price';
    if (row.term.startsWith('Exclusivity')) return 'exclusivity';
    if (row.term.startsWith('Termination fee (target')) return 'fee';
    if (row.term.startsWith('Termination fee (buyer')) return 'reverse';
    return 'price';
  };
  return (
    <div>
      {stats.bump && (
        <div className="shape-line">
          <div className="m">
            <div className="k">First offer → signed</div>
            <div className="v">{stats.bump}</div>
          </div>
          <div className="m">
            <div className="k">Price moves extracted</div>
            <div className="v">{stats.priceMoves}</div>
          </div>
        </div>
      )}

      <h2>Signed terms</h2>
      {!priceTerms && terminationFees.length === 0 ? (
        <div className="empty">
          No structured price terms extracted for this deal.
          <span className="why">
            price_terms and termination_fees are empty — either extraction has not reached the relevant paragraphs
            yet, or the filing states terms outside the Background section.
          </span>
        </div>
      ) : (
        <div className="terms">
          <div className="term">
            <div className="k">Per share cash</div>
            <div className={`v${priceTerms && priceTerms.per_share_cash ? '' : ' empty'}`}>
              {priceTerms && priceTerms.per_share_cash ? `$${Number(priceTerms.per_share_cash).toFixed(2)}` : 'none extracted'}
            </div>
          </div>
          <div className="term">
            <div className="k">Stock ratio</div>
            <div className={`v${priceTerms && priceTerms.per_share_stock_ratio ? '' : ' empty'}`}>
              {priceTerms && priceTerms.per_share_stock_ratio ? `${Number(priceTerms.per_share_stock_ratio)}x` : 'none extracted'}
            </div>
          </div>
          <div className="term">
            <div className="k">CVR</div>
            <div className={`v${priceTerms && priceTerms.cvr_present ? '' : ' empty'}`}>
              {priceTerms && priceTerms.cvr_present
                ? `yes${priceTerms.cvr_max_value ? ` (max $${Number(priceTerms.cvr_max_value)})` : ''}`
                : 'none extracted'}
            </div>
          </div>
          <div className="term">
            <div className="k">Termination fee</div>
            <div className={`v${stats.terminationFee ? '' : ' empty'}`}>{stats.terminationFee || 'none extracted'}</div>
          </div>
          <div className="term">
            <div className="k">Reverse fee</div>
            <div className={`v${stats.reverseFee ? '' : ' empty'}`}>{stats.reverseFee || 'none extracted'}</div>
          </div>
        </div>
      )}

      <h2>How terms moved</h2>
      {keyTerms.length === 0 ? (
        <div className="empty">
          No term-evolution events extracted.
          <span className="why">
            No priced bids, counterbids, exclusivity events, or termination-fee rows are stored for this deal. If
            extraction is complete, the Background may simply not narrate price moves.
          </span>
        </div>
      ) : (
        <div className="table-scroll">
          <table className="ptable">
            <thead>
              <tr>
                <th>Date</th>
                <th>Price / consideration</th>
                <th>Termination fee</th>
                <th>Reverse fee</th>
                <th>Exclusivity</th>
                <th>Citation</th>
              </tr>
            </thead>
            <tbody>
              {keyTerms.map((row, i) => {
                const col = colFor(row);
                const val = row.value || (row.term.startsWith('Counterbid') ? 'counterbid (no number)' : row.term);
                return (
                  <tr key={i}>
                    <td className="c-date">{row.date || 'undated'}</td>
                    <td className={col === 'price' ? 'c-strong' : ''}>{col === 'price' ? val : ''}</td>
                    <td>{col === 'fee' ? val : ''}</td>
                    <td>{col === 'reverse' ? val : ''}</td>
                    <td>{col === 'exclusivity' ? row.term : ''}</td>
                    <td>
                      {row.eventId && eventById[row.eventId] ? (
                        <a href={hrefFor(row.eventId)} title={(row.span || '').slice(0, 300)}>
                          view span
                        </a>
                      ) : (
                        <span className="sub" title={(row.span || '').slice(0, 300)}>
                          {row.span ? 'stored span' : '—'}
                        </span>
                      )}
                      {row.unverified && <span className="unv-flag"> UNVERIFIED</span>}
                    </td>
                  </tr>
                );
              })}
              {(priceTerms || stats.terminationFee) && (
                <tr className="signed">
                  <td className="c-date">signed</td>
                  <td className="c-strong">
                    {[
                      priceTerms && priceTerms.per_share_cash ? `$${Number(priceTerms.per_share_cash).toFixed(2)}` : null,
                      priceTerms && priceTerms.per_share_stock_ratio ? `${Number(priceTerms.per_share_stock_ratio)}x stock` : null,
                      priceTerms && priceTerms.cvr_present ? '+CVR' : null,
                    ]
                      .filter(Boolean)
                      .join(' ') || '—'}
                  </td>
                  <td>{stats.terminationFee || '—'}</td>
                  <td>{stats.reverseFee || '—'}</td>
                  <td>—</td>
                  <td>
                    <span className="sub">price_terms / termination_fees</span>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ---------- Conflicts & Interests ---------- */

const COVERAGE_STATES = {
  letter: { cls: 'ok', label: 'disclosure letter delivered' },
  conflict_cleared: { cls: 'info', label: 'conflict disclosed · cleared' },
  conflict_uncleared: { cls: 'open', label: 'conflict disclosed · no clearance on record' },
  clearance: { cls: 'ok', label: 'clearance on record' },
  nothing_on_record: { cls: 'none', label: 'nothing on record' },
};

function CoverageCard({ rec, cite }) {
  const st = COVERAGE_STATES[rec.state];
  return (
    <div className="cov">
      <div className="cov-head">
        <span className="who">{rec.actor.canonical_name}</span>
        <span className="chip">{rec.roles.map((r) => r.replace(/_/g, ' ')).join(' · ')}</span>
        <span className={`state ${st.cls}`}>{st.label}</span>
      </div>
      {rec.notes.length > 0 && <div className="notes">&ldquo;{rec.notes.join('” · “')}&rdquo;</div>}
      {rec.state === 'nothing_on_record' ? (
        <div className="cov-none">
          No disclosure letter or conflict statement on record in this filing for this{' '}
          {rec.kind === 'counsel' ? 'counsel' : 'advisor'}. The absence is itself the information — engagement events
          below are the only trace.
        </div>
      ) : null}
      <div style={{ marginTop: 8 }}>
        {[...rec.letters, ...rec.conflictsDisclosed, ...rec.conflictsCleared].map((e) => cite(e, { anchorId: `cov-${rec.actor.id}-${e.id}` }))}
        {rec.state === 'nothing_on_record' && rec.engagements.map((e) => cite(e, { anchorId: `cov-${rec.actor.id}-${e.id}` }))}
      </div>
      {rec.relationships.length > 0 && (
        <div>
          {rec.relationships.map((r) => (
            <div className="rel-row" key={r.id}>
              <span className="kind">{String(r.relationship_type).replace(/_/g, ' ')}</span> ·{' '}
              {r.disclosed_status || 'status n/a'}
              {r.cleared_by ? ` · cleared by ${r.cleared_by}` : ' · no clearance recorded'}
              {r.verbatim_span && <blockquote>{r.verbatim_span}</blockquote>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ConflictsTab({ conflicts, actorsById, contingentArrangements, cite, eventById }) {
  const actorName = (id) => (actorsById[id] ? actorsById[id].canonical_name : 'unknown actor');
  const fas = conflicts.coverage.filter((r) => r.kind === 'financial_advisor');
  const counsel = conflicts.coverage.filter((r) => r.kind === 'counsel');
  return (
    <div>
      <SectHead title="Financial advisors" count={fas.length} />
      {fas.length === 0 ? (
        <div className="empty">
          No financial advisor appears in any extracted event.
          <span className="why">
            If extraction is complete, the Background never attributes an advisor role — unusual, and worth checking
            the source filing.
          </span>
        </div>
      ) : (
        fas.map((rec) => <CoverageCard key={rec.actor.id} rec={rec} cite={cite} />)
      )}

      <SectHead title="Legal counsel" count={counsel.length} />
      {counsel.length === 0 ? (
        <div className="empty">
          No counsel role attributions extracted.
          <span className="why">
            Counsel typology (M&A / regular / specialty / conflicts counsel) appears here once extraction attaches
            counsel roles with verbatim role notes.
          </span>
        </div>
      ) : (
        counsel.map((rec) => <CoverageCard key={rec.actor.id} rec={rec} cite={cite} />)
      )}

      <SectHead title="Directors & management" count={conflicts.directors.length} />
      {conflicts.directors.length === 0 ? (
        <div className="empty">
          No director or management interest events extracted.
          <span className="why">
            Recusals, ownership disclosures, rollovers, and side agreements appear here. Filings often dismiss
            director conflicts on the record — that dismissal is extracted as an event when present.
          </span>
        </div>
      ) : (
        conflicts.directors.map((e) => cite(e))
      )}
      {contingentArrangements.length > 0 && (
        <div className="panel" style={{ marginTop: 10 }}>
          <h3>Contingent arrangements</h3>
          {contingentArrangements.map((a) => (
            <div className="rel-row" key={a.id}>
              <span className="kind">{String(a.arrangement_type).replace(/_/g, ' ')}</span>
              {a.amount_usd ? ` · $${Number(a.amount_usd).toLocaleString()}` : ''}
              {a.beneficiary_actor_id ? ` · beneficiary: ${actorName(a.beneficiary_actor_id)}` : ''}
              {a.payout_trigger ? ` · trigger: ${a.payout_trigger}` : ''}
              {a.verbatim_span && <blockquote>{a.verbatim_span}</blockquote>}
              {a.disclosed_in_event_id && eventById[a.disclosed_in_event_id] && (
                <div style={{ marginTop: 6 }}>{cite(eventById[a.disclosed_in_event_id])}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- Documentation ---------- */

function DocumentationTab({ docs, cite, deal }) {
  if (docs.length === 0) {
    return (
      <div className="empty">
        No documentation events extracted for this deal.
        <span className="why">
          {deal.storylines_status === 'pending'
            ? 'Queued for extraction.'
            : 'NDAs, draft exchanges, exclusivity agreements, and disclosure letters appear here once extracted. If extraction is complete, the Background may not narrate the paper trail.'}
        </span>
      </div>
    );
  }
  return (
    <div>
      {docs.map((g) => (
        <div key={g.group}>
          <SectHead title={g.group} count={g.items.length} />
          {g.items.map(({ event, kind }) => cite(event, { label: kind, anchorId: `doc-${event.id}` }))}
        </div>
      ))}
    </div>
  );
}

/* ---------- Parties & Advisors (two columns) ---------- */

function PartyEntry({ rec, actorsById }) {
  return (
    <div className="r">
      <div className="who">
        {rec.actor.canonical_name}
        {rec.actor.is_pseudonym && (
          <span className="chip" style={{ marginLeft: 6 }}>
            pseudonym
          </span>
        )}
        {rec.conflict && (
          <span className="side-flag" style={{ marginLeft: 6 }} title={`role votes — target: ${rec.votes.target}, buyer: ${rec.votes.buyer}, other: ${rec.votes.other}`}>
            mixed-side roles
          </span>
        )}
      </div>
      <div className="role">{rec.roles.map((r) => r.replace(/_/g, ' ')).join(' · ')}</div>
      {rec.affiliatedWith && actorsById && (
        <div className="notes">
          acts for {actorsById[rec.affiliatedWith] ? actorsById[rec.affiliatedWith].canonical_name : 'affiliated entity'}
        </div>
      )}
      {rec.notes.length > 0 && <div className="notes">&ldquo;{rec.notes.slice(0, 3).join('” · “')}&rdquo;</div>}
    </div>
  );
}

function PartiesTab({ partiesView, view, actorsById, dealId, tab, selectedBidders }) {
  const { columns } = partiesView;
  // actorsById may lack event-only actors; build a name map from parties records
  const nameMap = { ...actorsById };
  for (const col of Object.values(columns)) {
    for (const list of [col.advisors, col.people, col.entities]) {
      for (const rec of list) nameMap[rec.actor.id] = rec.actor;
    }
  }
  const renderCol = (key, label) => {
    const col = columns[key];
    const empty = !col.advisors.length && !col.people.length && !col.entities.length;
    return (
      <div className={`side-col ${key}`}>
        <div className="side-head">{label}</div>
        {empty ? (
          <div className="empty">
            No actors attributed to this side.
            <span className="why">Side attribution comes from event_actors roles; nothing voted {label.toLowerCase()}.</span>
          </div>
        ) : (
          <>
            {col.entities.length > 0 && (
              <>
                <div className="mono-k" style={{ margin: '6px 0' }}>
                  Entities
                </div>
                <div className="roster" style={{ gridTemplateColumns: '1fr' }}>
                  {col.entities.map((rec) => (
                    <PartyEntry key={rec.actor.id} rec={rec} actorsById={nameMap} />
                  ))}
                </div>
              </>
            )}
            {col.advisors.length > 0 && (
              <>
                <div className="mono-k" style={{ margin: '6px 0' }}>
                  Advisors & counsel
                </div>
                <div className="roster" style={{ gridTemplateColumns: '1fr' }}>
                  {col.advisors.map((rec) => (
                    <PartyEntry key={rec.actor.id} rec={rec} actorsById={nameMap} />
                  ))}
                </div>
              </>
            )}
            {col.people.length > 0 && (
              <>
                <div className="mono-k" style={{ margin: '6px 0' }}>
                  Key people
                </div>
                <div className="roster" style={{ gridTemplateColumns: '1fr' }}>
                  {col.people.map((rec) => (
                    <PartyEntry key={rec.actor.id} rec={rec} actorsById={nameMap} />
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    );
  };

  return (
    <div>
      <SectHead title="Bidders in process" count={view.bidders.length} />
      {view.bidders.length === 0 ? (
        <div className="empty">
          No bidder entities extracted.
          <span className="why">Bidders (including Party A/B/C pseudonyms) appear once events attach actors with the bidder role.</span>
        </div>
      ) : (
        <div className="table-scroll" style={{ marginBottom: 20 }}>
          <table className="ptable">
            <thead>
              <tr>
                <th>Bidder</th>
                <th>In process</th>
                <th>Events</th>
                <th>Outcome</th>
                <th>Filter</th>
              </tr>
            </thead>
            <tbody>
              {view.bidders.map((b) => (
                <tr key={b.id}>
                  <td className="c-strong">
                    {b.name}
                    {b.pseudonym && (
                      <span className="chip" style={{ marginLeft: 6 }}>
                        pseudonym
                      </span>
                    )}
                  </td>
                  <td className="c-date">
                    {b.start || '?'} → {b.end || '?'}
                  </td>
                  <td>{b.eventCount}</td>
                  <td>{b.isWinner ? 'acquirer' : 'exited / passed'}</td>
                  <td>
                    <Link href={`/deals/${dealId}?tab=${tab}&bidders=${b.id}`}>
                      {selectedBidders.includes(b.id) ? 'filtering' : 'filter to this bidder'}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="sides">
        {renderCol('target', 'Target side')}
        {renderCol('buyer', 'Buyer side')}
      </div>
      {(columns.other.advisors.length || columns.other.people.length || columns.other.entities.length) > 0 && (
        <div style={{ marginTop: 20 }}>
          <SectHead title="Unattributed / other" />
          <div className="roster">
            {[...columns.other.entities, ...columns.other.advisors, ...columns.other.people].map((rec) => (
              <PartyEntry key={rec.actor.id} rec={rec} actorsById={nameMap} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Background ---------- */

function BackgroundTab({ sectionView, marks, deal }) {
  const router = useRouter();
  useEffect(() => {
    const target = typeof router.query.event === 'string' ? router.query.event : null;
    if (!target) return;
    const el = document.getElementById(`mk-${target}`);
    if (el) el.scrollIntoView({ block: 'center' });
  }, [router.query.event]);

  if (!sectionView || !sectionView.found) {
    return (
      <div className="empty">
        The Background section cannot be displayed.
        <span className="why">{sectionView ? sectionView.reason : 'Section view failed to load.'}</span>
      </div>
    );
  }
  return (
    <div className="section-pane">
      <div className="section-meta">
        Background · {sectionView.filing.form_type} filed {sectionView.filing.filing_date}
        {sectionView.filing.filing_scope === 'acquirer' ? ' (acquirer filing)' : ''} · chars{' '}
        {sectionView.range[0].toLocaleString()}–{sectionView.range[1].toLocaleString()} · {marks.length} extraction
        spans highlighted ·{' '}
        <a href={sectionView.filing.primary_document_url} target="_blank" rel="noreferrer">
          source filing on EDGAR
        </a>
      </div>
      {marks.length === 0 && (
        <div className="empty" style={{ marginBottom: 14 }}>
          Section located, but no extraction spans fall inside it.
          <span className="why">
            {deal.storylines_status === 'pending'
              ? 'Extraction has not run yet.'
              : 'Stored events cite a different filing version — a re-extraction may be in progress.'}
          </span>
        </div>
      )}
      <SectionText text={sectionView.text} marks={marks} />
    </div>
  );
}
