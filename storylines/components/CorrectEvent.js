// WP7 correction surface: "Correct this" on every rendered event
// (docs/spec/wp/WP7-feedback.md). Posts to /api/corrections, which captures
// the correction and applies it (supersede/flag — never in-place mutation).

import { useState } from 'react';

const TYPES = [
  ['wrong_type', 'wrong event type'],
  ['wrong_date', 'wrong date'],
  ['wrong_actor', 'wrong actor'],
  ['hallucination', 'not in the source (retract)'],
  ['other', 'other (note only)'],
];

// A client-bundle copy of the event_type enum. It lags lib/extract/constants.js
// by four values (exclusivity_extended, draft_shared, comments_shared,
// document_agreed); tests/vocabulary-single-source.test.js pins that gap until
// the owner approves aligning it (docs/governance/TASK-POOL.md P1).
export const EVENT_TYPE_OPTIONS = [
  'outreach_by_bidder', 'outreach_by_target', 'nda_signed', 'indication_received',
  'exclusivity_requested', 'exclusivity_granted', 'exclusivity_terminated',
  'negotiation_meeting', 'board_meeting', 'special_committee_meeting', 'special_committee_formed',
  'process_paused', 'process_resumed', 'management_projections_delivered',
  'fairness_opinion_delivered', 'agreement_signed', 'announcement',
  'director_conflict_disclosed', 'director_conflict_cleared', 'director_recusal',
  'director_ownership_disclosed', 'family_member_relationship_disclosed',
  'management_side_agreement_signed', '280g_analysis_delivered', 'contingent_payout_disclosed',
  'financial_advisor_engaged', 'financial_advisor_conflict_disclosed', 'financial_advisor_conflict_cleared',
  'financial_advisor_disclosure_letter_delivered', 'legal_counsel_engaged',
  'legal_counsel_conflict_disclosed', 'legal_counsel_conflict_cleared', 'legal_counsel_role_change',
  'activist_position_disclosed', 'activist_opposition_filed', 'counter_proxy_filed', 'litigation_filed',
  'related_party_agreement_disclosed', 'contingent_financing_signed',
];

export default function CorrectEvent({ event }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState('wrong_type');
  const [newType, setNewType] = useState(event.event_type);
  const [newDateStart, setNewDateStart] = useState(event.date_start || '');
  const [oldActorId, setOldActorId] = useState('');
  const [newActorId, setNewActorId] = useState('');
  const [note, setNote] = useState('');
  const [state, setState] = useState('idle'); // idle | saving | done | error
  const [message, setMessage] = useState(null);

  const actors = (event.event_actors || []).filter((ea) => ea.actor);

  async function submit() {
    setState('saving');
    const payload =
      type === 'wrong_type'
        ? { event_type: newType }
        : type === 'wrong_date'
          ? { date_start: newDateStart || null }
          : type === 'wrong_actor'
            ? { old_actor_id: oldActorId, new_actor_id: newActorId }
            : {};
    try {
      const res = await fetch('/api/storylines/legacy/corrections', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          event_id: event.id,
          correction_type: type,
          correction_payload: payload,
          correction_note: note || null,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setState('done');
      setMessage(
        type === 'hallucination'
          ? 'Event retracted (kept in history). It is now a negative eval fixture.'
          : type === 'other'
            ? 'Note recorded.'
            : 'Correction applied — the old row is superseded, not overwritten. Reload to see the corrected event.'
      );
    } catch (err) {
      setState('error');
      setMessage(err.message);
    }
  }

  if (!open) {
    return (
      <button type="button" className="corr-btn" onClick={() => setOpen(true)} title="Correct this event (WP7 feedback)">
        correct this
      </button>
    );
  }
  if (state === 'done') return <span className="corr-done">{message}</span>;

  return (
    <span className="corr-form">
      <select value={type} onChange={(e) => setType(e.target.value)}>
        {TYPES.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
      {type === 'wrong_type' && (
        <select value={newType} onChange={(e) => setNewType(e.target.value)}>
          {EVENT_TYPE_OPTIONS.map((t) => (
            <option key={t} value={t}>
              {t.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
      )}
      {type === 'wrong_date' && (
        <input type="date" value={newDateStart} onChange={(e) => setNewDateStart(e.target.value)} />
      )}
      {type === 'wrong_actor' && (
        <>
          <select value={oldActorId} onChange={(e) => setOldActorId(e.target.value)}>
            <option value="">actor to replace…</option>
            {actors.map((ea) => (
              <option key={ea.actor.id} value={ea.actor.id}>
                {ea.actor.canonical_name}
              </option>
            ))}
          </select>
          <input
            placeholder="correct actor_id (uuid)"
            value={newActorId}
            onChange={(e) => setNewActorId(e.target.value)}
            style={{ width: 220 }}
          />
        </>
      )}
      <input placeholder="note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <button type="button" onClick={submit} disabled={state === 'saving'}>
        {state === 'saving' ? 'saving…' : 'apply'}
      </button>
      <button type="button" onClick={() => setOpen(false)}>cancel</button>
      {state === 'error' && <span className="unv-flag">{message}</span>}
    </span>
  );
}
