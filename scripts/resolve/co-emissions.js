// WP-V5-012 (step 8) — pre-registered co-emission fixtures.
//
// Ben's round-4 adjudication comments (db/crosswalk/adjudication-overrides-r4.json,
// `comments` block) name two utterances that carry a SECOND payload the
// step-6/7 mapper emitted only one action for. Taxonomy v1.4 Theme 4 makes
// the co-emission rule binding: an utterance with two payloads emits both
// actions linked concurrent_with.
//
//   4b308184-ca36-4b0b-8238-5c9187204861 (Covance, 2014-10-14)
//     "Also a soft deadline being imposed that we should track"
//     -> co-emit deadline_imposed[deadline_bindingness=soft,
//        deadline_subject=response] alongside the process_update_given row.
//
//   6c5d235e-4dea-4be3-bd62-21ef917be621 (Metsera, 2025-10-25)
//     "Also needs to say notice provided under a non solicit and also that we
//      executed a document (The waiver)"
//     -> co-emit document_executed[agreement_type=other] (the waiver executed
//        that evening) alongside the process_update_given notice row.
//
// VOCABULARY DISCIPLINE (Principle 7 / VII.1 rule 8): every attribute used
// below is an APPROVED v1.4 dimension value (db/seeds/vocab/attributes.json).
// The "under a non-solicit" basis of the Metsera notice has NO approved
// attribute to carry it — it is reported as a vocabulary gap for Ben, never
// invented here.
//
// PROVENANCE: a co-emitted row copies filing_version_id / char_start /
// char_end / context_* / verbatim_span / extractor_version / guard_passed
// from its source row verbatim (same utterance, same citation), and takes the
// next free emission ordinal within that span so its II.2 lineage key is
// distinct and stable across replays.
'use strict';

const { actionLineageKey, deterministicUuid } = require('../../lib/mapping/lineage');

const CO_EMISSION_SPECS = [
  {
    fixture_id: '4b308184',
    source_occurrence_id: '4b308184-ca36-4b0b-8238-5c9187204861',
    deal_id: '4f015417-0845-406a-b6ea-e606faf37e46',
    source_action_type: 'process_update_given',
    source_span_probe: 'act promptly or the opportunity would likely be foreclosed',
    ben_comment: 'Also a soft deadline being imposed that we should track',
    emit: {
      action_type: 'deadline_imposed',
      attrs: { deadline_bindingness: 'soft', deadline_subject: 'response' },
      // The counterparty must act promptly; the actor set is copied from the
      // source row (Goldman for Covance -> LabCorp), so no participants are
      // invented here.
      participants_from_source: true,
    },
    link: { link_type: 'concurrent_with', direction: 'emitted_to_source', confidence: 0.9 },
  },
  {
    fixture_id: '6c5d235e',
    source_occurrence_id: '6c5d235e-4dea-4be3-bd62-21ef917be621',
    deal_id: '885edae5-49e8-464a-9f33-edd229119d7c',
    source_action_type: 'process_update_given',
    source_span_probe: 'negotiated a waiver to participate in discussions and negotiations',
    ben_comment:
      'Also needs to say notice provided under a non solicit and also that we executed a document (The waiver)',
    emit: {
      action_type: 'document_executed',
      agreement_type: 'other',
      attrs: {},
      participants_from_source: true,
    },
    link: { link_type: 'concurrent_with', direction: 'emitted_to_source', confidence: 0.9 },
    vocabulary_gap: {
      requested: 'notice_basis (e.g. non_solicit) on process_update_given / superior_proposal_notice_given',
      reason:
        "Ben asks the row to say the notice was provided UNDER A NON-SOLICIT. v1.4 has no attribute dimension for the contractual basis of a notice; inventing one would violate Principle 7. Flagged for Ben's vocabulary pass.",
    },
  },
];

const COPIED_PROVENANCE = [
  'filing_version_id', 'char_start', 'char_end', 'context_start', 'context_end',
  'verbatim_span', 'confidence', 'guard_passed', 'unverified_reason',
  'extractor_version', 'source_mention_ids', 'channel', 'date_kind',
  'occurred_on', 'date_lo', 'date_hi', 'date_method',
];

/**
 * Locate the source action row for a spec inside a deal's live action list.
 * Matching is by (deal, action_type, span probe) — occurrence ids are not
 * carried on `actions`, so the verbatim probe is the join.
 * @returns {{spec, source}|{spec, source: null, reason: string}}
 */
function locateSource(spec, actions) {
  const inDeal = actions.filter((a) => a.deal_id === spec.deal_id);
  if (!inDeal.length) return { spec, source: null, reason: 'deal_absent_from_ledger' };
  const typed = inDeal.filter((a) => a.action_type === spec.source_action_type);
  const hits = (typed.length ? typed : inDeal).filter(
    (a) => (a.verbatim_span || '').includes(spec.source_span_probe)
  );
  if (!hits.length) return { spec, source: null, reason: 'source_span_not_found' };
  if (hits.length > 1) {
    // Deterministic: lowest id wins, and the ambiguity is reported.
    const sorted = hits.slice().sort((x, y) => String(x.id).localeCompare(String(y.id)));
    return { spec, source: sorted[0], ambiguous: hits.length };
  }
  return { spec, source: hits[0] };
}

/**
 * PURE planner for the co-emission fixtures.
 * @param {Array} actions - live action rows (with .participants)
 * @param {object} opts {runId}
 * @returns {{actions: Array, links: Array, resolved: Array, unresolved: Array, gaps: Array}}
 */
function planCoEmissions(actions, { runId = null, specs = CO_EMISSION_SPECS } = {}) {
  const out = { actions: [], links: [], resolved: [], already_present: [], unresolved: [], gaps: [] };

  // Emission ordinals already used per exact span, so a replay never collides.
  const ordinalsBySpan = new Map();
  for (const a of actions) {
    if (!a.filing_version_id) continue;
    const k = `${a.filing_version_id}|${a.char_start}|${a.char_end}`;
    ordinalsBySpan.set(k, (ordinalsBySpan.get(k) || 0) + 1);
  }

  for (const spec of specs) {
    const found = locateSource(spec, actions);
    if (!found.source) {
      out.unresolved.push({
        fixture_id: spec.fixture_id,
        source_occurrence_id: spec.source_occurrence_id,
        reason: found.reason,
        detail: `no current action in deal ${spec.deal_id} of type ${spec.source_action_type} whose verbatim_span contains the registered probe`,
      });
      continue;
    }
    const src = found.source;
    const spanKey = `${src.filing_version_id}|${src.char_start}|${src.char_end}`;

    // The second payload may ALREADY be in the ledger — the step-6/7
    // enrichment pass emitted some of these directly. Emitting again would
    // duplicate the utterance. When an action of the target type already sits
    // on the exact same span, the fixture is satisfied by that row; R8's
    // co-emission rule links it concurrent_with the source in the ordinary
    // pass, so nothing is planned here.
    const already = actions.find(
      (a) =>
        a.id !== src.id &&
        a.action_type === spec.emit.action_type &&
        a.filing_version_id === src.filing_version_id &&
        a.char_start === src.char_start &&
        a.char_end === src.char_end
    );
    if (already) {
      out.already_present.push({
        fixture_id: spec.fixture_id,
        source_action_id: src.id,
        satisfied_by_action_id: already.id,
        emitted_type: spec.emit.action_type,
      });
      if (spec.vocabulary_gap) out.gaps.push({ fixture_id: spec.fixture_id, ...spec.vocabulary_gap });
      continue;
    }

    const ordinal = ordinalsBySpan.get(spanKey) || 1;
    ordinalsBySpan.set(spanKey, ordinal + 1);

    const participants = spec.emit.participants_from_source
      ? (src.participants || []).map((p) => ({ ...p }))
      : [];

    const row = {
      deal_id: spec.deal_id,
      action_type: spec.emit.action_type,
      agreement_type: spec.emit.agreement_type ?? null,
      attrs: { ...spec.emit.attrs },
      participants,
      produced_by_run_id: runId,
      co_emitted_from_action_id: src.id,
      co_emission_ordinal: ordinal,
    };
    for (const f of COPIED_PROVENANCE) row[f] = src[f] ?? null;

    row.lineage_key = actionLineageKey(
      { filing_version_id: src.filing_version_id, char_start: src.char_start, char_end: src.char_end },
      participants,
      ordinal
    );
    row.id = deterministicUuid(`action:${row.lineage_key}`);

    out.actions.push(row);
    out.links.push({
      from_action_id: row.id,
      from_action_ref: row.lineage_key,
      link_type: spec.link.link_type,
      target_kind: 'action',
      to_action_id: src.id,
      to_action_ref: src.lineage_key || src.id,
      confidence: spec.link.confidence,
      why: `pre-registered co-emission fixture ${spec.fixture_id} (Ben round-4: ${spec.ben_comment})`,
    });
    out.resolved.push({
      fixture_id: spec.fixture_id,
      source_action_id: src.id,
      emitted_action_id: row.id,
      emitted_type: row.action_type,
      emission_ordinal: ordinal,
      ambiguous_source_hits: found.ambiguous || 1,
    });
    if (spec.vocabulary_gap) out.gaps.push({ fixture_id: spec.fixture_id, ...spec.vocabulary_gap });
  }

  return out;
}

module.exports = { CO_EMISSION_SPECS, COPIED_PROVENANCE, locateSource, planCoEmissions };
