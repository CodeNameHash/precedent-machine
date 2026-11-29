// Expandable verbatim citation — the one consistent event treatment across
// tabs. Summary row: date, type, headline; body: verbatim span + provenance +
// deep link to the Background tab at the char offset (or EDGAR fallback).

export function eventDeepLink(dealId, event, backgroundMarkIds, bidderId) {
  const q = bidderId ? `&bidder=${bidderId}` : '';
  if (backgroundMarkIds && backgroundMarkIds.has(event.id)) {
    return `/storylines/legacy/classic/${dealId}?tab=background${q}#mk-${event.id}`;
  }
  return null;
}

import CorrectEvent from './CorrectEvent';

export default function EventCite({
  dealId,
  event,
  label = null,
  backgroundMarkIds = null,
  bidderId = null,
  filingByVersion = null,
  anchorId = undefined,
  defaultOpen = false,
}) {
  const verified = event.hallucination_check_passed;
  const filing = filingByVersion ? filingByVersion[event.filing_version_id] : null;
  const deep = eventDeepLink(dealId, event, backgroundMarkIds, bidderId);
  return (
    <details className={`evd${verified ? '' : ' evd-unv'}`} id={anchorId} open={defaultOpen}>
      <summary>
        <span className="evd-date">{event.date_start || event.date_expression || 'undated'}</span>
        <span className="evd-type">{event.event_type.replace(/_/g, ' ')}</span>
        {label && <span className="evd-label">{label}</span>}
        {!verified && <span className="unv-flag">UNVERIFIED</span>}
      </summary>
      <blockquote>{event.verbatim_span}</blockquote>
      {!verified && (
        <div className="evd-unv-why">
          Failed the extraction guard: {event.unverified_reason || 'reason not recorded'}. Shown,
          never dropped — verify against the source before relying on it.
        </div>
      )}
      <div className="evd-prov">
        {(event.event_actors || [])
          .filter((ea) => ea.actor)
          .map((ea) => (
            <span key={ea.id} className="evd-actor" title={ea.role_notes || undefined}>
              {ea.actor.canonical_name} ({ea.role.replace(/_/g, ' ')})
            </span>
          ))}
        <span className="evd-chars">
          chars {event.char_start.toLocaleString()}–{event.char_end.toLocaleString()}
        </span>
        {deep && <a href={deep}>view in Background</a>}
        {filing && (
          <a href={filing.primary_document_url} target="_blank" rel="noreferrer">
            {filing.form_type} on EDGAR
          </a>
        )}
        <CorrectEvent event={event} />
      </div>
    </details>
  );
}
