// WP7 eval set. Corrections auto-populate extractor eval fixtures
// (docs/spec/wp/WP7-feedback.md §Eval set generation):
//   hallucination  -> negative fixture (extractor must NOT produce this event)
//   missing_event  -> positive fixture (extractor MUST produce this event)
//   wrong_type     -> type fixture (must produce type X, not Y, at this span)
//   wrong_date     -> date fixture (must produce this date at this span)
//
// The eval set is DERIVED from event_corrections at run time — no second
// store to drift. A hallucination correction is therefore in the negative
// set the moment it lands ("within one build").
//
// Fixtures are judged against the CURRENT rows of a candidate extractor
// version, excluding human-corr rows (the eval measures the extractor, not
// the corrections that seeded it). Merge gate: fail rate above the threshold
// (default 5%) exits non-zero — see scripts/run-eval.js.

const { isHumanVersion } = require('./corrections');

/** Map one correction (+ its corrected event, if any) to an eval fixture. Pure. */
function fixtureFromCorrection(correction, event) {
  const payload = correction.correction_payload || {};
  switch (correction.correction_type) {
    case 'hallucination':
      if (!event) return null;
      return {
        kind: 'negative',
        correction_id: correction.id,
        filing_version_id: event.filing_version_id,
        char_start: event.char_start,
        char_end: event.char_end,
        event_type: event.event_type,
      };
    case 'missing_event':
      return {
        kind: 'positive',
        correction_id: correction.id,
        filing_version_id: payload.filing_version_id,
        char_start: payload.char_start,
        char_end: payload.char_end,
        event_type: payload.event_type,
      };
    case 'wrong_type':
      if (!event) return null;
      return {
        kind: 'type',
        correction_id: correction.id,
        filing_version_id: event.filing_version_id,
        char_start: event.char_start,
        char_end: event.char_end,
        wrong_type: event.event_type,
        expected_type: payload.event_type,
      };
    case 'wrong_date':
      if (!event) return null;
      return {
        kind: 'date',
        correction_id: correction.id,
        filing_version_id: event.filing_version_id,
        char_start: event.char_start,
        char_end: event.char_end,
        event_type: event.event_type,
        expected_date_start: payload.date_start !== undefined ? payload.date_start : event.date_start,
      };
    default:
      return null; // wrong_actor / other carry no span-level extractor contract
  }
}

function overlaps(fixture, event) {
  return event.char_start < fixture.char_end && event.char_end > fixture.char_start;
}

/**
 * Judge one fixture against candidate events (same filing_version, current
 * rows, extractor-produced only). Pure. Returns { pass, detail }.
 */
function evaluateFixture(fixture, candidateEvents) {
  const at = candidateEvents.filter((e) => overlaps(fixture, e));
  switch (fixture.kind) {
    case 'negative': {
      const hit = at.find((e) => e.event_type === fixture.event_type);
      return hit
        ? { pass: false, detail: `extractor reproduced retracted ${fixture.event_type} at ${hit.char_start}-${hit.char_end}` }
        : { pass: true, detail: 'retracted event not reproduced' };
    }
    case 'positive': {
      const hit = at.find((e) => e.event_type === fixture.event_type);
      return hit
        ? { pass: true, detail: `found ${fixture.event_type} at ${hit.char_start}-${hit.char_end}` }
        : { pass: false, detail: `missing ${fixture.event_type} at ${fixture.char_start}-${fixture.char_end}` };
    }
    case 'type': {
      const expected = at.find((e) => e.event_type === fixture.expected_type);
      const wrong = at.find((e) => e.event_type === fixture.wrong_type);
      if (!expected) return { pass: false, detail: `no ${fixture.expected_type} at span` };
      if (wrong) return { pass: false, detail: `still emits ${fixture.wrong_type} at span` };
      return { pass: true, detail: `emits ${fixture.expected_type}, not ${fixture.wrong_type}` };
    }
    case 'date': {
      const hit = at.find((e) => e.event_type === fixture.event_type);
      if (!hit) return { pass: false, detail: `no ${fixture.event_type} at span` };
      return String(hit.date_start) === String(fixture.expected_date_start)
        ? { pass: true, detail: `date_start ${hit.date_start}` }
        : { pass: false, detail: `date_start ${hit.date_start}, expected ${fixture.expected_date_start}` };
    }
    default:
      return { pass: false, detail: `unknown fixture kind ${fixture.kind}` };
  }
}

/** Build the full eval set from the corrections table. `client` is pg. */
async function buildEvalSet(client) {
  const res = await client.query(
    `select c.id, c.correction_type, c.correction_payload, c.created_at,
            e.id as event_id, e.filing_version_id, e.char_start, e.char_end,
            e.event_type::text as event_type, e.date_start::date::text as date_start
     from event_corrections c
     left join events e on e.id = c.event_id
     order by c.created_at`
  );
  const fixtures = [];
  for (const row of res.rows) {
    const event = row.event_id
      ? {
          filing_version_id: row.filing_version_id,
          char_start: row.char_start,
          char_end: row.char_end,
          event_type: row.event_type,
          date_start: row.date_start,
        }
      : null;
    const fixture = fixtureFromCorrection(
      { id: row.id, correction_type: row.correction_type, correction_payload: row.correction_payload },
      event
    );
    if (fixture) fixtures.push(fixture);
  }
  return fixtures;
}

/**
 * Run the eval set against a candidate extractor version's current rows.
 * Returns { fixtures: n, results, failures, failRate }.
 */
async function runEvalSet(client, { extractorVersion }) {
  const fixtures = await buildEvalSet(client);
  const results = [];
  const byFv = new Map();
  for (const fixture of fixtures) {
    if (!byFv.has(fixture.filing_version_id)) {
      const res = await client.query(
        `select char_start, char_end, event_type::text as event_type,
                date_start::date::text as date_start, _extractor_version
         from events
         where filing_version_id = $1 and superseded_by_id is null and superseded_at is null`,
        [fixture.filing_version_id]
      );
      byFv.set(
        fixture.filing_version_id,
        res.rows.filter((e) => !isHumanVersion(e._extractor_version) && (!extractorVersion || e._extractor_version === extractorVersion))
      );
    }
    const verdict = evaluateFixture(fixture, byFv.get(fixture.filing_version_id));
    results.push({ ...fixture, ...verdict });
  }
  const failures = results.filter((r) => !r.pass);
  return {
    fixtures: fixtures.length,
    results,
    failures,
    failRate: fixtures.length ? failures.length / fixtures.length : 0,
  };
}

module.exports = { fixtureFromCorrection, evaluateFixture, buildEvalSet, runEvalSet };
