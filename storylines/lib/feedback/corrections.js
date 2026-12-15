// WP7 corrections capture + application. Spec: docs/spec/wp/WP7-feedback.md.
//
// Contract: corrections NEVER mutate an event row in place.
//   wrong_type / wrong_date / wrong_actor  -> insert a corrected copy, set
//     superseded_by_id + superseded_at on the old row (chain intact).
//   hallucination -> retract: superseded_at only (no successor row).
//   missing_event -> insert a new human-attested row (full provenance
//     required: filing_version_id + char span + verbatim span).
//   other -> audit row only, no event mutation.
//
// Every applied correction is recorded in event_corrections first, and the
// produced row (if any) is linked via applied_event_id. Correction-produced
// rows carry a per-correction `_extractor_version` tag ('human-corr/<id8>')
// so they are distinguishable from extractor output and never collide with
// the (filing_version, span, type, version) unique key.

const CORRECTION_TYPES = ['wrong_type', 'wrong_date', 'wrong_actor', 'hallucination', 'missing_event', 'other'];

const HUMAN_VERSION_PREFIX = 'human-corr/';

class CorrectionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'CorrectionError';
    this.status = status;
  }
}

function humanVersion(correctionId) {
  return `${HUMAN_VERSION_PREFIX}${String(correctionId).slice(0, 8)}`;
}

function isHumanVersion(extractorVersion) {
  return String(extractorVersion || '').startsWith(HUMAN_VERSION_PREFIX);
}

/** Structural validation of a correction request (pure; throws CorrectionError). */
function validateCorrectionInput(input) {
  if (!input || typeof input !== 'object') throw new CorrectionError('correction body required');
  const { correction_type: type, correction_payload: payload } = input;
  if (!CORRECTION_TYPES.includes(type)) {
    throw new CorrectionError(`correction_type must be one of ${CORRECTION_TYPES.join(', ')}`);
  }
  if (type === 'missing_event') {
    const p = payload || {};
    // Provenance non-negotiable (PLAN.md #2): no citable span, no row.
    for (const field of ['filing_version_id', 'char_start', 'char_end', 'event_type', 'verbatim_span']) {
      if (p[field] === undefined || p[field] === null || p[field] === '') {
        throw new CorrectionError(`missing_event payload requires ${field}`);
      }
    }
    if (!(Number.isInteger(p.char_start) && Number.isInteger(p.char_end) && p.char_start >= 0 && p.char_end > p.char_start)) {
      throw new CorrectionError('missing_event payload requires a valid char span');
    }
  } else if (!input.event_id) {
    throw new CorrectionError(`${type} correction requires event_id`);
  }
  if (type === 'wrong_type' && !(payload && payload.event_type)) {
    throw new CorrectionError('wrong_type payload requires event_type');
  }
  if (type === 'wrong_date' && !(payload && (payload.date_start !== undefined || payload.date_end !== undefined))) {
    throw new CorrectionError('wrong_date payload requires date_start and/or date_end');
  }
  if (type === 'wrong_actor' && !(payload && payload.old_actor_id && payload.new_actor_id)) {
    throw new CorrectionError('wrong_actor payload requires old_actor_id and new_actor_id');
  }
  return { type, payload: payload || {} };
}

/**
 * Build the corrected replacement row for an in-place-style correction (pure).
 * Returns { row, actors } where actors are the event_actors rows to copy
 * (with substitution for wrong_actor). Null for types with no replacement.
 */
function buildCorrectedRow(event, eventActors, type, payload, correctionId) {
  if (!['wrong_type', 'wrong_date', 'wrong_actor'].includes(type)) return null;
  const row = {
    deal_id: event.deal_id,
    filing_version_id: event.filing_version_id,
    char_start: event.char_start,
    char_end: event.char_end,
    event_type: event.event_type,
    date_start: event.date_start,
    date_end: event.date_end,
    date_expression: event.date_expression,
    verbatim_span: event.verbatim_span,
    narrative_summary: event.narrative_summary,
    price_per_share: event.price_per_share,
    price_total_usd: event.price_total_usd,
    price_note: event.price_note,
    canonical_event_id: event.canonical_event_id,
    hallucination_check_passed: event.hallucination_check_passed,
    unverified_reason: event.unverified_reason,
    _extractor_version: humanVersion(correctionId),
    _confidence: event._confidence,
  };
  let actors = (eventActors || []).map((a) => ({
    actor_id: a.actor_id,
    role: a.role,
    is_related_party: a.is_related_party,
    related_party_type: a.related_party_type,
    role_notes: a.role_notes,
  }));
  if (type === 'wrong_type') row.event_type = payload.event_type;
  if (type === 'wrong_date') {
    if (payload.date_start !== undefined) row.date_start = payload.date_start;
    if (payload.date_end !== undefined) row.date_end = payload.date_end;
    if (payload.date_expression !== undefined) row.date_expression = payload.date_expression;
  }
  if (type === 'wrong_actor') {
    if (!actors.some((a) => a.actor_id === payload.old_actor_id)) {
      throw new CorrectionError('old_actor_id is not an actor on this event');
    }
    actors = actors.map((a) =>
      a.actor_id === payload.old_actor_id ? { ...a, actor_id: payload.new_actor_id, role: payload.role || a.role } : a
    );
  }
  return { row, actors };
}

const EVENT_COLS =
  'id, deal_id, filing_version_id, char_start, char_end, event_type::text as event_type, ' +
  'date_start::date::text as date_start, date_end::date::text as date_end, date_expression, ' +
  'verbatim_span, narrative_summary, price_per_share, price_total_usd, price_note, ' +
  'canonical_event_id, hallucination_check_passed, unverified_reason, _extractor_version, _confidence, ' +
  'superseded_by_id, superseded_at';

async function insertEventRow(client, row) {
  const cols = Object.keys(row);
  const placeholders = cols.map((_, i) => `$${i + 1}`);
  const res = await client.query(
    `insert into events (${cols.map((c) => `"${c}"`).join(', ')}) values (${placeholders.join(', ')}) returning id`,
    cols.map((c) => row[c])
  );
  return res.rows[0].id;
}

async function insertEventActors(client, eventId, actors) {
  for (const a of actors) {
    await client.query(
      `insert into event_actors (event_id, actor_id, role, is_related_party, related_party_type, role_notes)
       values ($1, $2, $3, $4, $5, $6)`,
      [eventId, a.actor_id, a.role, a.is_related_party || false, a.related_party_type || null, a.role_notes || null]
    );
  }
}

/**
 * Capture a correction and apply it, atomically. `client` is a pg client.
 * Returns { correction_id, applied_event_id, superseded_event_id }.
 */
async function captureAndApplyCorrection(client, input) {
  const { type, payload } = validateCorrectionInput(input);

  await client.query('begin');
  try {
    let event = null;
    let eventActors = [];
    if (input.event_id) {
      const res = await client.query(`select ${EVENT_COLS} from events where id = $1`, [input.event_id]);
      if (res.rows.length === 0) throw new CorrectionError('unknown event_id', 404);
      event = res.rows[0];
      if (event.superseded_by_id || event.superseded_at) {
        throw new CorrectionError('event is not the current row; correct the current row instead', 409);
      }
      const ea = await client.query(
        `select actor_id, role::text as role, is_related_party, related_party_type, role_notes
         from event_actors where event_id = $1`,
        [input.event_id]
      );
      eventActors = ea.rows;
    }
    const filingVersionId = event ? event.filing_version_id : payload.filing_version_id || null;

    const corrRes = await client.query(
      `insert into event_corrections (event_id, correction_type, correction_payload, corrected_by, correction_note, filing_version_id)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [input.event_id || null, type, JSON.stringify(payload), input.corrected_by || null, input.correction_note || null, filingVersionId]
    );
    const correctionId = corrRes.rows[0].id;

    let appliedEventId = null;

    if (type === 'wrong_type' || type === 'wrong_date' || type === 'wrong_actor') {
      const built = buildCorrectedRow(event, eventActors, type, payload, correctionId);
      appliedEventId = await insertEventRow(client, built.row);
      await insertEventActors(client, appliedEventId, built.actors);
      await client.query(
        `update events set superseded_by_id = $1, superseded_at = now(), superseded_reason = $2 where id = $3`,
        [appliedEventId, `correction:${type}`, event.id]
      );
    } else if (type === 'hallucination') {
      // Retract: no successor. Row is preserved for the history view.
      await client.query(
        `update events set superseded_at = now(), superseded_reason = 'correction:hallucination' where id = $1`,
        [event.id]
      );
    } else if (type === 'missing_event') {
      const fvRes = await client.query(
        `select fv.id, f.deal_id from filing_versions fv
         join filings f on f.id = fv.filing_id where fv.id = $1`,
        [payload.filing_version_id]
      );
      if (fvRes.rows.length === 0) throw new CorrectionError('unknown filing_version_id', 404);
      appliedEventId = await insertEventRow(client, {
        deal_id: input.deal_id || fvRes.rows[0].deal_id,
        filing_version_id: payload.filing_version_id,
        char_start: payload.char_start,
        char_end: payload.char_end,
        event_type: payload.event_type,
        date_start: payload.date_start || null,
        date_end: payload.date_end || null,
        date_expression: payload.date_expression || null,
        verbatim_span: payload.verbatim_span,
        narrative_summary: payload.narrative_summary || null,
        price_per_share: payload.price_per_share || null,
        price_total_usd: payload.price_total_usd || null,
        price_note: payload.price_note || null,
        hallucination_check_passed: true, // human-attested against the filing
        _extractor_version: humanVersion(correctionId),
        _confidence: 1,
      });
      await insertEventActors(client, appliedEventId, payload.actors || []);
    }
    // type === 'other': audit only.

    if (appliedEventId || type === 'hallucination') {
      await client.query(`update event_corrections set applied_event_id = $1, applied_at = now() where id = $2`, [
        appliedEventId,
        correctionId,
      ]);
    }
    await client.query('commit');
    return { correction_id: correctionId, applied_event_id: appliedEventId, superseded_event_id: event ? event.id : null };
  } catch (err) {
    await client.query('rollback');
    throw err;
  }
}

module.exports = {
  CORRECTION_TYPES,
  CorrectionError,
  validateCorrectionInput,
  buildCorrectedRow,
  captureAndApplyCorrection,
  humanVersion,
  isHumanVersion,
};
