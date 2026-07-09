import Link from 'next/link';
import Layout from '../../components/Layout';
import {
  LANES,
  CANONICAL_SECTIONS,
  sectionLabel,
  eventTypeLabel,
  roleLabel,
} from '../../lib/ui/constants';
import {
  laneForEvent,
  buildScale,
  scaleTicks,
  stackLane,
  processGaps,
  sectionMarks,
  sectionForOffsets,
} from '../../lib/ui/timeline';

export async function getServerSideProps({ params, query }) {
  const { getDealBundle, getSectionView } = require('../../lib/ui/data');
  const bundle = await getDealBundle(params.dealId);
  if (!bundle) return { notFound: true };

  // Section tabs = canonical sections + anything else the locator mapped.
  const mapped = new Set();
  for (const f of bundle.filings) {
    for (const v of f.filing_versions || []) {
      for (const k of Object.keys(v.section_map || {})) {
        if (k !== '_meta') mapped.add(k);
      }
    }
  }
  const tabs = [...CANONICAL_SECTIONS, ...[...mapped].filter((k) => !CANONICAL_SECTIONS.includes(k)).sort()];

  const requested = typeof query.section === 'string' ? query.section : 'background';
  const activeSection = tabs.includes(requested) ? requested : 'background';
  const sectionView = await getSectionView(params.dealId, activeSection, bundle);

  let marks = [];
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

  return { props: { ...bundle, tabs, activeSection, sectionView, marks } };
}

/* ---------- rendering helpers (client-safe, pure) ---------- */

function renderNormalizedText(text, keyPrefix) {
  // Normalized text carries <h_synth level=N>...</h_synth> heading markers.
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
        <a href={`#ev-${mark.id}`} style={{ color: 'inherit' }}>
          {renderNormalizedText(text.slice(mark.start, mark.end), `mt${i}`)}
        </a>
      </mark>
    );
    cursor = mark.end;
  });
  if (cursor < text.length) out.push(renderNormalizedText(text.slice(cursor), 'tail'));
  return <div className="section-text">{out}</div>;
}

function severityPct(s) {
  const v = Number(s);
  if (Number.isNaN(v)) return 0;
  return Math.round(Math.min(1, Math.max(0, v)) * 100);
}

function fmtUsd(n) {
  if (n === null || n === undefined) return null;
  const v = Number(n);
  if (v >= 1e9) return `$${(v / 1e9).toFixed(1)}bn`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(0)}m`;
  return `$${v.toLocaleString()}`;
}

/* ---------- page ---------- */

export default function DealPage(props) {
  const {
    deal,
    filings,
    events,
    storylines,
    relationships,
    contingentArrangements,
    terminationFees,
    actorsById,
    tabs,
    activeSection,
    sectionView,
    marks,
  } = props;

  const fvIndex = {};
  for (const f of filings) {
    for (const v of f.filing_versions || []) {
      fvIndex[v.id] = { filing: f, section_map: v.section_map };
    }
  }

  // Filing-path notes (WP6-ui.md verify: SkyWater S-4 note, SecureWorks DEFM14C).
  const notes = [];
  if (filings.some((f) => f.form_type.startsWith('S-4'))) {
    notes.push('Background sourced from acquirer S-4/A (stock-for-stock path — target filed no merger proxy).');
  }
  if (filings.some((f) => f.form_type === 'DEFM14C')) {
    notes.push('DEFM14C information statement: approval by majority written consent, no proxy solicitation.');
  }

  /* ---- timeline ---- */
  const dated = events.filter((e) => e.date_start);
  const undated = events.filter((e) => !e.date_start);
  const unverifiedCount = events.filter((e) => !e.hallucination_check_passed).length;
  const scale = buildScale(dated);
  const ticks = scaleTicks(scale, 5);
  const gaps = scale
    ? processGaps(dated).map((g) => ({
        ...g,
        t0: scale.t(g.start),
        t1: g.end ? scale.t(g.end) : 1,
      }))
    : [];

  const laneRows = {};
  const laneMarkers = {};
  if (scale) {
    for (const lane of LANES) laneMarkers[lane.id] = [];
    for (const e of dated) {
      const lane = laneForEvent(e);
      const t0 = scale.t(e.date_start);
      const t1 = e.date_end && e.date_end > e.date_start ? scale.t(e.date_end) : t0;
      laneMarkers[lane].push({ e, t0, t1 });
    }
    for (const lane of LANES) {
      laneRows[lane.id] = stackLane(laneMarkers[lane.id].map(({ t0, t1 }) => ({ t0, t1 })));
    }
  }

  /* ---- parties & conflict badges ---- */
  const relByActor = {};
  for (const r of relationships) {
    (relByActor[r.actor_a_id] = relByActor[r.actor_a_id] || []).push(r);
    (relByActor[r.actor_b_id] = relByActor[r.actor_b_id] || []).push(r);
  }
  const partyGroups = {};
  for (const e of events) {
    for (const ea of e.event_actors || []) {
      if (!ea.actor) continue;
      const lane = LANES.find((l) => l.id === laneForEvent({ event_type: '__none__', event_actors: [ea] }));
      const groupId = lane ? lane.id : 'other';
      const g = (partyGroups[groupId] = partyGroups[groupId] || {});
      const rec = (g[ea.actor.id] = g[ea.actor.id] || { actor: ea.actor, roles: new Set() });
      rec.roles.add(ea.role);
    }
  }

  const actorName = (id) => (actorsById[id] ? actorsById[id].canonical_name : id);

  return (
    <Layout title={deal.pm_target || deal.deal_id}>
      <h1>
        {deal.pm_target || deal.deal_id} <span className="sub">← {deal.pm_acquirer}</span>
      </h1>
      <p className="sub">
        Announced {deal.pm_announce_date || 'n/a'} · {deal.pm_sector || 'sector unknown'} ·{' '}
        {filings.map((f) => (
          <a key={f.id} href={f.primary_document_url} target="_blank" rel="noreferrer">
            <span className="chip form" style={{ marginRight: 6 }}>
              {f.form_type} · {f.filing_date}
            </span>
          </a>
        ))}
      </p>
      {notes.map((n) => (
        <p key={n} className="sub" style={{ margin: '2px 0' }}>
          <span className="chip warn">note</span> {n}
        </p>
      ))}

      <h2>Timeline</h2>
      {events.length === 0 ? (
        <div className="empty">
          No events to draw for this deal.
          <span className="why">
            {deal.storylines_status === 'pending'
              ? 'Queued for extraction — no extraction run has completed for this deal yet.'
              : `Extraction status is "${deal.storylines_status}" (last run ${
                  deal.storylines_last_run_at || 'never'
                }) but zero events are stored. A re-extraction may be in progress; refresh shortly.`}
          </span>
        </div>
      ) : !scale ? (
        <div className="empty">
          {events.length} events extracted, but none carries a resolvable date, so no time axis can
          be drawn.
          <span className="why">All events are listed in the event log below in filing order.</span>
        </div>
      ) : (
        <>
          <div className="timeline">
            {LANES.map((lane) => {
              const markers = laneMarkers[lane.id];
              const rows = laneRows[lane.id];
              const rowCount = markers.length ? Math.max(...rows) + 1 : 1;
              return (
                <div className="tl-lane" key={lane.id}>
                  <div className="lane-label">
                    {lane.label}
                    <span style={{ fontWeight: 400 }}> ({markers.length})</span>
                  </div>
                  <div className="lane-track" style={{ height: 18 + rowCount * 16 }}>
                    {gaps.map((g, i) => (
                      <span
                        key={`gap${i}`}
                        className="tl-gap"
                        style={{ left: `${g.t0 * 100}%`, width: `${Math.max((g.t1 - g.t0) * 100, 0.5)}%` }}
                        title={`Process pause ${g.start} → ${g.end || 'no resumption extracted'}: ${
                          (g.pauseEvent.verbatim_span || '').slice(0, 200)
                        }`}
                      />
                    ))}
                    {markers.map(({ e, t0, t1 }, i) => (
                      <a
                        key={e.id}
                        href={`#ev-${e.id}`}
                        className={`tl-ev${t1 > t0 ? ' bar' : ''}${
                          e.hallucination_check_passed ? '' : ' unverified'
                        }`}
                        style={{
                          left: `${t0 * 100}%`,
                          width: t1 > t0 ? `${(t1 - t0) * 100}%` : undefined,
                          top: 8 + rows[i] * 16,
                        }}
                        title={`${e.date_start}${e.date_end && e.date_end !== e.date_start ? `→${e.date_end}` : ''} ${eventTypeLabel(e.event_type)}${
                          e.hallucination_check_passed ? '' : ' — UNVERIFIED'
                        }: ${(e.verbatim_span || '').slice(0, 160)}`}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
            <div className="tl-axis">
              <div className="lane-label" style={{ borderRight: '1px solid var(--line)' }} />
              <div className="lane-track">
                {ticks.map((t, i) => (
                  <span key={i} className="tl-tick" style={i === 0 ? { left: 2 } : { left: `${t.t * 100}%` }}>
                    {t.label}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <div className="tl-legend">
            <span>
              <span className="dot" /> verified event (guard passed)
            </span>
            <span>
              <span className="dot unv" /> unverified extraction (flagged, never dropped)
            </span>
            <span>
              <span className="swatch-gap" /> process pause
            </span>
            {undated.length > 0 && <span>{undated.length} undated events listed in the log below</span>}
            {unverifiedCount > 0 && (
              <span className="unv-flag">
                {unverifiedCount} unverified event{unverifiedCount === 1 ? '' : 's'}
              </span>
            )}
          </div>
        </>
      )}

      <div className="cols" style={{ marginTop: 8 }}>
        <div>
          <h2>Storylines</h2>
          {storylines.length === 0 ? (
            <div className="empty">
              {deal.storylines_status === 'evaluated'
                ? 'Extraction complete. No storylines fired for this deal.'
                : deal.storylines_status === 'pending'
                  ? 'Rules have not been evaluated yet — extraction queued.'
                  : `Rules status: ${deal.storylines_status}.`}
              <span className="why">
                {deal.storylines_status === 'evaluated'
                  ? `All rules ran against ${events.length} extracted events on ${
                      deal.storylines_last_run_at || 'n/a'
                    } and none matched. That is a finding, not an error.`
                  : 'Storylines appear here once the rule engine has run.'}
              </span>
            </div>
          ) : (
            <div className="storylines">
              {storylines.map((s) => (
                <div className="storycard" key={s.id}>
                  <div className="headline">{s.headline}</div>
                  <div className="meter" title={`severity ${s.severity}`}>
                    <span style={{ width: `${severityPct(s.severity)}%` }} />
                  </div>
                  <ul className="cites">
                    {(s.storyline_events || [])
                      .filter((se) => se.event)
                      .map((se, i) => (
                        <li key={i}>
                          <a href={`#ev-${se.event.id}`}>
                            {se.event.date_start || 'undated'} · {eventTypeLabel(se.event.event_type)}
                          </a>{' '}
                          <span className="chip">{se.role}</span>
                          {!se.event.hallucination_check_passed && (
                            <span className="unv-flag"> UNVERIFIED</span>
                          )}
                        </li>
                      ))}
                  </ul>
                  <div className="why">
                    Fired by rule <b>{s.rule_name}</b> v{s.rule_version} on{' '}
                    {String(s.fired_at).slice(0, 10)} · severity {s.severity}
                  </div>
                </div>
              ))}
            </div>
          )}

          <h2>Section browser</h2>
          <div className="tabs">
            {tabs.map((t) => (
              <Link
                key={t}
                href={`/deals/${deal.deal_id}?section=${t}`}
                className={t === activeSection ? 'active' : undefined}
                scroll={false}
              >
                {sectionLabel(t)}
              </Link>
            ))}
          </div>
          <div className="section-pane">
            {sectionView.found ? (
              <>
                <div className="section-meta">
                  {sectionLabel(activeSection)} · {sectionView.filing.form_type} filed{' '}
                  {sectionView.filing.filing_date}
                  {sectionView.filing.filing_scope === 'acquirer' ? ' (acquirer filing)' : ''} · chars{' '}
                  {sectionView.range[0].toLocaleString()}–{sectionView.range[1].toLocaleString()} ·{' '}
                  {marks.length} events highlighted ·{' '}
                  <a href={sectionView.filing.primary_document_url} target="_blank" rel="noreferrer">
                    source filing on EDGAR
                  </a>
                </div>
                {marks.length === 0 && (
                  <div className="empty" style={{ marginBottom: 12 }}>
                    Section located and extracted, but no events were stored inside this section.
                    <span className="why">
                      The extractor currently targets Background-section paragraphs; other sections
                      render verbatim without highlights.
                    </span>
                  </div>
                )}
                <SectionText text={sectionView.text} marks={marks} />
              </>
            ) : (
              <div className="empty">
                {sectionLabel(activeSection)} cannot be displayed.
                <span className="why">{sectionView.reason}</span>
              </div>
            )}
          </div>

          <h2>Parties &amp; advisors</h2>
          {Object.keys(partyGroups).length === 0 ? (
            <div className="empty">
              No actors extracted for this deal yet.
              <span className="why">Actors appear once event extraction has run.</span>
            </div>
          ) : (
            <div className="panel parties">
              {LANES.filter((l) => partyGroups[l.id]).map((lane) => (
                <div className="party-group" key={lane.id}>
                  <h4>{lane.label}</h4>
                  <ul>
                    {Object.values(partyGroups[lane.id])
                      .sort((a, b) => a.actor.canonical_name.localeCompare(b.actor.canonical_name))
                      .map(({ actor, roles }) => (
                        <li key={actor.id}>
                          {actor.canonical_name}
                          {actor.is_pseudonym && <span className="chip"> pseudonym</span>}
                          <span className="sub"> — {[...roles].map(roleLabel).join(', ')}</span>
                          {relByActor[actor.id] && (
                            <details className="rel">
                              <summary>
                                conflict / relationship disclosures ({relByActor[actor.id].length})
                              </summary>
                              {relByActor[actor.id].map((r) => (
                                <div key={r.id}>
                                  <div className="sub">
                                    {roleLabel(r.relationship_type)} · {actorName(r.actor_a_id)} ↔{' '}
                                    {actorName(r.actor_b_id)} · {r.disclosed_status || 'status n/a'}
                                    {r.cleared_by ? ` · cleared by ${r.cleared_by}` : ''}
                                  </div>
                                  {r.verbatim_span && <blockquote>{r.verbatim_span}</blockquote>}
                                </div>
                              ))}
                            </details>
                          )}
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>

        <aside className="rail">
          <div className="panel">
            <h3>Contingent arrangements</h3>
            {contingentArrangements.length === 0 ? (
              <div className="sub">
                None extracted. Either the filing discloses none, or extraction has not run against
                the Interests section yet.
              </div>
            ) : (
              contingentArrangements.map((a) => (
                <div className="callout" key={a.id}>
                  <div>
                    <b>{roleLabel(a.arrangement_type)}</b>
                    {a.amount_usd !== null && a.amount_usd !== undefined && (
                      <span className="amt"> · {fmtUsd(a.amount_usd)}</span>
                    )}
                  </div>
                  {a.beneficiary_actor_id && (
                    <div className="sub">beneficiary: {actorName(a.beneficiary_actor_id)}</div>
                  )}
                  {a.payout_trigger && <div className="sub">trigger: {a.payout_trigger}</div>}
                  {a.disclosed_in_event_id && (
                    <div className="sub">
                      <a href={`#ev-${a.disclosed_in_event_id}`}>cited disclosure event</a>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
          <div className="panel">
            <h3>Termination fees</h3>
            {terminationFees.length === 0 ? (
              <div className="sub">None extracted for this deal.</div>
            ) : (
              <table className="fees">
                <thead>
                  <tr>
                    <th>Direction</th>
                    <th>Tier</th>
                    <th>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {terminationFees.map((f) => (
                    <tr key={f.id}>
                      <td>{roleLabel(f.direction)}</td>
                      <td>{f.tier}</td>
                      <td>
                        {fmtUsd(f.amount_usd) || '—'}
                        {f.amount_pct_of_equity ? ` (${f.amount_pct_of_equity}%)` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </aside>
      </div>

      <h2>Event log ({events.length})</h2>
      {events.length === 0 ? (
        <div className="empty">
          No events extracted for this deal.
          <span className="why">
            {deal.storylines_status === 'pending'
              ? 'Queued for extraction.'
              : 'Extraction recorded zero events — a re-extraction may be in progress.'}
          </span>
        </div>
      ) : (
        <div className="evlog">
          {events.map((e) => {
            const fv = fvIndex[e.filing_version_id];
            const section = fv ? sectionForOffsets(fv.section_map, e.char_start, e.char_end) : null;
            const verified = e.hallucination_check_passed;
            return (
              <div className={`evcard${verified ? '' : ' unverified'}`} id={`ev-${e.id}`} key={e.id}>
                <div className="evhead">
                  <span className="evdate">{e.date_start || e.date_expression || 'undated'}</span>
                  <span className="chip">{eventTypeLabel(e.event_type)}</span>
                  {(e.event_actors || [])
                    .filter((ea) => ea.actor)
                    .map((ea) => (
                      <span key={ea.id} className="sub" title={ea.role_notes || undefined}>
                        {ea.actor.canonical_name} ({roleLabel(ea.role)})
                        {relByActor[ea.actor.id] ? (
                          <span className="chip warn" style={{ marginLeft: 4 }}>
                            conflict disclosed
                          </span>
                        ) : null}
                      </span>
                    ))}
                  {!verified && (
                    <span className="unv-flag">
                      UNVERIFIED — {e.unverified_reason || 'guard failed, reason not recorded'}
                    </span>
                  )}
                </div>
                <blockquote>{e.verbatim_span}</blockquote>
                <div className="provenance">
                  {fv ? (
                    <a href={fv.filing.primary_document_url} target="_blank" rel="noreferrer">
                      {fv.filing.form_type} filed {fv.filing.filing_date}
                    </a>
                  ) : (
                    'filing version unknown'
                  )}{' '}
                  · chars {e.char_start.toLocaleString()}–{e.char_end.toLocaleString()}
                  {section && (
                    <>
                      {' '}
                      ·{' '}
                      <Link href={`/deals/${deal.deal_id}?section=${section}#mk-${e.id}`}>
                        view in {sectionLabel(section)}
                      </Link>
                    </>
                  )}{' '}
                  · {e._extractor_version}
                  {e._confidence !== null && e._confidence !== undefined
                    ? ` · confidence ${e._confidence}`
                    : ''}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Layout>
  );
}
