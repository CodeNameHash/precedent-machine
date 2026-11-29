import Link from 'next/link';
import Layout from '../../../storylines/components/Layout';
import { EVENT_TYPES, ACTOR_ROLES, eventTypeLabel, roleLabel } from '../../../storylines/lib/ui/constants';
import { storylinesRoot } from '../../../storylines/lib/root.js';

export async function getServerSideProps({ query }) {
  const { runCrossDealQuery } = require('../../../storylines/lib/ui/data');
  const { getLocalClient } = require('../../../storylines/lib/db');

  // Rule options come from what has actually fired plus the rule pack on disk.
  const c = getLocalClient();
  const { data: firedRules } = await c.from('storylines').select('rule_name');
  const fs = require('fs');
  const path = require('path');
  const packRules = fs
    .readdirSync(path.join(storylinesRoot(), 'rules'))
    .filter((f) => f.endsWith('.yaml'))
    .map((f) => f.replace(/\.yaml$/, ''));
  const rules = [...new Set([...packRules, ...(firedRules || []).map((r) => r.rule_name)])].sort();

  // Validate filters against known vocabularies before querying.
  const rule = typeof query.rule === 'string' && rules.includes(query.rule) ? query.rule : null;
  const eventType =
    typeof query.event_type === 'string' && EVENT_TYPES.includes(query.event_type) ? query.event_type : null;
  const actorRole =
    typeof query.actor_role === 'string' && ACTOR_ROLES.includes(query.actor_role) ? query.actor_role : null;

  const result = await runCrossDealQuery({ rule, eventType, actorRole });
  return { props: { rules, rule, eventType, actorRole, result } };
}

export default function QueryPage({ rules, rule, eventType, actorRole, result }) {
  return (
    <Layout title="Cross-deal query">
      <div className="eyebrow">Corpus mining</div>
      <h1>Cross-deal query</h1>
      <p className="sub">
        Filter the corpus by fired storyline rule, event type, and actor role. Filters combine as AND. The
        generated SQL is shown for review before you trust the results — every hit quotes its verbatim trigger
        span.
      </p>

      <form method="get" className="queryform panel" style={{ marginTop: 16 }}>
        <label>
          Storyline rule
          <select name="rule" defaultValue={rule || ''}>
            <option value="">any</option>
            {rules.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label>
          Event type
          <select name="event_type" defaultValue={eventType || ''}>
            <option value="">any</option>
            {EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {eventTypeLabel(t)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Actor role
          <select name="actor_role" defaultValue={actorRole || ''}>
            <option value="">any</option>
            {ACTOR_ROLES.map((r) => (
              <option key={r} value={r}>
                {roleLabel(r)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">Run query</button>
      </form>

      {!result.ran ? (
        <div className="empty" style={{ marginTop: 18 }}>
          No query run yet.
          <span className="why">Pick at least one filter above and run it.</span>
        </div>
      ) : (
        <>
          <h2>Query under review</h2>
          <div className="sqlbox">{result.sql}</div>

          <h2>
            Results — {result.results.length} of {result.dealCount} deals
          </h2>
          {result.results.length === 0 ? (
            <div className="empty">
              No deals matched.
              <span className="why">
                The query ran against all {result.dealCount} deals in the corpus and returned zero hits. Either
                the pattern genuinely does not occur here, or the relevant events have not been extracted yet —
                check per-deal extraction status on the deal pages.
              </span>
            </div>
          ) : (
            result.results.map(({ deal, matches }) => (
              <div className="result-deal" key={deal.deal_id}>
                <h3>
                  <Link href={`/storylines/legacy/deals/${deal.deal_id}`}>
                    {deal.pm_target} <span className="vs">←</span> {deal.pm_acquirer}
                  </Link>{' '}
                  <span className="sub">
                    {deal.pm_announce_date} · {deal.pm_sector}
                  </span>
                </h3>
                {matches.filter(Boolean).map((m, i) => (
                  <div key={i}>
                    <div className="match-label">
                      {m.label}
                      {m.count ? ` — ${m.count} matching event${m.count === 1 ? '' : 's'}` : ''}
                    </div>
                    {m.detail && <div className="sub">{m.detail}</div>}
                    {m.spans.map((s, j) => (
                      <div key={j}>
                        <blockquote className="qspan">{s.verbatim_span}</blockquote>
                        <div className="sub">
                          <span className="chip">{eventTypeLabel(s.event_type)}</span>{' '}
                          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                            {s.date_start || 'undated'} · chars{' '}
                            {typeof s.char_start === 'number' ? s.char_start.toLocaleString() : s.char_start}–
                            {typeof s.char_end === 'number' ? s.char_end.toLocaleString() : s.char_end}
                          </span>{' '}
                          {!s.hallucination_check_passed && <span className="unv-flag">UNVERIFIED </span>}
                          <Link href={`/storylines/legacy/deals/${deal.deal_id}/background?event=${s.id}#mk-${s.id}`}>open in deal</Link>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ))
          )}
        </>
      )}
    </Layout>
  );
}
