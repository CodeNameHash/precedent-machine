// End-to-end pipeline tests over APPENDIX fixtures with FIXTURED LLM
// responses (no live LLM in tests). processBatchOutput is the pure core:
// validate -> locate span -> guard -> row plans.

const test = require('node:test');
const assert = require('node:assert');

const { processBatchOutput, planBatches, normalizeDates } = require('../lib/extract/extractor');

function para(text, start) {
  return { char_start: start, char_end: start + text.length, text };
}

// --- fixture: dyax_centerview_conflict_cleared -----------------------------

const DYAX_SPAN = 'A representative of Centerview confirmed for the board of directors that it had done no prior work for Shire and was not engaged on any current assignment for Shire. In addition, a representative of Centerview reviewed its prior relationships and work for the other parties who had been identified as potentially interested parties in a transaction with Dyax, and confirmed that neither Centerview nor any of the members of the Centerview team working with Dyax owned any securities in Dyax, Shire';

test('fixture dyax_centerview: clearance event passes guard with exact offsets, no relationship rows', () => {
  const batch = [para(`Intro sentence. ${DYAX_SPAN} closing words.`, 130000)];
  const llmResponse = {
    events: [{
      paragraph_index: 0,
      event_type: 'financial_advisor_conflict_cleared',
      date_start: null, date_end: null, date_expression: null,
      verbatim_span: DYAX_SPAN,
      narrative_summary: 'Centerview confirmed no prior work for Shire and no conflicts with other identified bidders.',
      confidence: 0.95,
      actors: [{ name: 'Centerview', role: 'target_financial_advisor' }],
      actor_relationships: [], // positive clearance: none (per fixture)
    }],
  };
  const { plans, rejects } = processBatchOutput(batch, llmResponse);
  assert.equal(rejects.length, 0);
  assert.equal(plans.length, 1);
  const p = plans[0];
  assert.equal(p.passed, true);
  assert.equal(p.unverified_reason, null);
  assert.equal(p.char_start, 130000 + 'Intro sentence. '.length);
  assert.equal(p.char_end - p.char_start, DYAX_SPAN.length);
  assert.equal(p.event.actor_relationships.length, 0);
});

// --- fixture: dyax_director_ownership_cleared -------------------------------

const DYAX_OWNERSHIP_SPAN = 'The board of directors was aware that one director had an ownership interest in a corporation that had been acquired by Shire more than two years prior to the date of this meeting of the board of directors and concluded that such ownership and the transaction did not raise any conflicts of interest as the board of directors did not believe such transaction or ownership interest was material.';

test('fixture dyax_director_ownership: event + companion ownership_interest relationship', () => {
  const batch = [para(DYAX_OWNERSHIP_SPAN, 500)];
  const { plans, rejects } = processBatchOutput(batch, {
    events: [{
      paragraph_index: 0,
      event_type: 'director_ownership_disclosed',
      verbatim_span: DYAX_OWNERSHIP_SPAN,
      confidence: 0.9,
      actors: [
        { name: 'Director (unnamed, Dyax)', role: 'director' },
        { name: 'Shire', role: 'bidder' },
      ],
      actor_relationships: [{
        actor_a: 'Director (unnamed, Dyax)', actor_b: 'Shire',
        relationship_type: 'ownership_interest', disclosed_status: 'immaterial', cleared_by: 'board',
      }],
    }],
  });
  assert.equal(rejects.length, 0);
  assert.equal(plans[0].passed, true);
  assert.equal(plans[0].event.actor_relationships[0].relationship_type, 'ownership_interest');
  assert.equal(plans[0].event.actor_relationships[0].disclosed_status, 'immaterial');
});

// --- fixture: redfin_disclosure_letter ---------------------------------------

const REDFIN_SPAN = 'On February 19, 2025, representatives of Goldman Sachs sent Redfin a customary disclosure letter regarding its relationships with Rocket and other relevant parties.';

test('fixture redfin_disclosure_letter: dated event passes; no fabricated relationships', () => {
  const batch = [para(`${REDFIN_SPAN}`, 192705)];
  const { plans } = processBatchOutput(batch, {
    events: [{
      paragraph_index: 0,
      event_type: 'financial_advisor_disclosure_letter_delivered',
      date_start: '2025-02-19', date_end: '2025-02-19', date_expression: 'February 19, 2025',
      verbatim_span: REDFIN_SPAN,
      confidence: 0.97,
      actors: [
        { name: 'Goldman Sachs', role: 'target_financial_advisor' },
        { name: 'Redfin', role: 'target' },
        { name: 'Rocket', role: 'bidder' },
      ],
      actor_relationships: [],
    }],
  });
  assert.equal(plans[0].passed, true);
  assert.equal(plans[0].event.date_start, '2025-02-19');
  assert.equal(plans[0].event.date_expression, 'February 19, 2025');
  assert.equal(plans[0].event.actor_relationships.length, 0);
});

// --- fixture: skywater_dual_counsel ------------------------------------------

const SKYWATER_SPAN = 'IonQ, SkyWater, IonQ’s outside legal counsel, Paul, Weiss, Rifkind, Wharton & Garrison LLP ("Paul, Weiss"), and SkyWater’s regular outside legal counsel, Foley & Lardner LLP ("Foley"), negotiated, and the parties executed, a mutual confidentiality agreement on December 21, 2025.';

test('fixture skywater_dual_counsel: counsel typology roles + nda_signed with date', () => {
  const batch = [para(SKYWATER_SPAN, 160000)];
  const { plans, rejects } = processBatchOutput(batch, {
    events: [
      {
        paragraph_index: 0,
        event_type: 'legal_counsel_engaged',
        verbatim_span: SKYWATER_SPAN,
        confidence: 0.9,
        actors: [
          { name: 'Paul, Weiss', role: 'bidder_legal_counsel', role_notes: 'outside legal counsel' },
          { name: 'IonQ', role: 'bidder' },
        ],
      },
      {
        paragraph_index: 0,
        event_type: 'legal_counsel_engaged',
        verbatim_span: SKYWATER_SPAN,
        confidence: 0.9,
        actors: [
          { name: 'Foley & Lardner LLP', role: 'target_regular_counsel', role_notes: 'regular outside legal counsel' },
          { name: 'SkyWater', role: 'target' },
        ],
      },
      {
        paragraph_index: 0,
        event_type: 'nda_signed',
        date_start: '2025-12-21', date_end: '2025-12-21', date_expression: 'December 21, 2025',
        verbatim_span: SKYWATER_SPAN,
        confidence: 0.95,
        actors: [{ name: 'IonQ', role: 'bidder' }, { name: 'SkyWater', role: 'target' }],
      },
    ],
  });
  assert.equal(rejects.length, 0);
  assert.equal(plans.length, 3);
  for (const p of plans) assert.equal(p.passed, true, p.unverified_reason);
  const roles = plans.slice(0, 2).map((p) => p.event.actors[0].role).sort();
  assert.deepEqual(roles, ['bidder_legal_counsel', 'target_regular_counsel']);
  assert.equal(plans[0].event.actors[0].role_notes, 'outside legal counsel');
  assert.equal(plans[1].event.actors[0].role_notes, 'regular outside legal counsel');
  assert.equal(plans[2].event.date_start, '2025-12-21');
});

// --- fixture: covance_goldman_potential_conflict_discussed ---------------------

const COVANCE_SPAN = 'The Covance board discussed that while this could raise a potential conflict of interest for Goldman Sachs, it concluded that Covance was likely to make a decision between a transaction with Company A or Company B relatively quickly and therefore this potential conflict would be eliminated in the very near term.';

test('fixture covance_goldman: conflict-disclosed is distinct from clearance', () => {
  const batch = [para(COVANCE_SPAN, 270000)];
  const { plans } = processBatchOutput(batch, {
    events: [{
      paragraph_index: 0,
      event_type: 'financial_advisor_conflict_disclosed',
      verbatim_span: COVANCE_SPAN,
      confidence: 0.9,
      actors: [
        { name: 'Goldman Sachs', role: 'target_financial_advisor' },
        { name: 'Covance', role: 'target' },
        { name: 'Company A', role: 'bidder' },
        { name: 'Company B', role: 'bidder' },
      ],
    }],
  });
  assert.equal(plans[0].passed, true);
  assert.equal(plans[0].event.event_type, 'financial_advisor_conflict_disclosed');
});

// --- fixture: frontier_party_naming --------------------------------------------

const FRONTIER_SPAN = 'a potential joint venture partner that we refer to as "Party D" requested that the Company enter into an exclusivity agreement with Party D';

test('fixture frontier_party_naming: pseudonym actor survives the guard', () => {
  const batch = [para(FRONTIER_SPAN, 42)];
  const { plans } = processBatchOutput(batch, {
    events: [{
      paragraph_index: 0,
      event_type: 'outreach_by_bidder',
      verbatim_span: FRONTIER_SPAN,
      confidence: 0.85,
      actors: [{ name: 'Party D', role: 'bidder' }],
    }],
  });
  assert.equal(plans[0].passed, true);
  assert.equal(plans[0].event.actors[0].name, 'Party D');
});

// --- hallucination paths ---------------------------------------------------------

test('hallucinated quote: span not in source is stored flagged, never dropped', () => {
  const batch = [para('The parties met on March 3, 2025 to discuss synergies with Acme Corp.', 7000)];
  const { plans } = processBatchOutput(batch, {
    events: [{
      paragraph_index: 0,
      event_type: 'negotiation_meeting',
      date_start: '2025-03-03', date_expression: 'March 3, 2025',
      verbatim_span: 'On March 3, 2025 Acme Corp and Zenith Inc executed a merger agreement.',
      confidence: 0.6,
      actors: [{ name: 'Acme Corp', role: 'target' }],
    }],
  });
  assert.equal(plans.length, 1); // NOT dropped
  assert.equal(plans[0].passed, false);
  assert.ok(plans[0].unverified_reason.includes('span_not_found_in_source'));
  // Provenance pinned to the claimed paragraph.
  assert.equal(plans[0].char_start, 7000);
  assert.equal(plans[0].char_end, 7000 + batch[0].text.length);
});

test('invalid event_type is rejected with reason (logged upstream), valid sibling survives', () => {
  const batch = [para(REDFIN_SPAN, 0)];
  const { plans, rejects } = processBatchOutput(batch, {
    events: [
      { event_type: 'imaginary_type', verbatim_span: REDFIN_SPAN, actors: [] },
      {
        paragraph_index: 0,
        event_type: 'financial_advisor_disclosure_letter_delivered',
        date_expression: 'February 19, 2025',
        verbatim_span: REDFIN_SPAN,
        actors: [{ name: 'Goldman Sachs', role: 'target_financial_advisor' }],
      },
    ],
  });
  assert.equal(rejects.length, 1);
  assert.equal(rejects[0].reason, 'invalid_event_type:imaginary_type');
  assert.equal(plans.length, 1);
  assert.equal(plans[0].passed, true);
});

// --- negative fixtures (must NOT produce spurious events) -------------------------

test('neg_fixture: empty events array yields zero plans and zero rejects', () => {
  const batch = [para('Kraft Background text with no activist or CVR discussion whatsoever.', 0)];
  const { plans, rejects } = processBatchOutput(batch, { events: [] });
  assert.equal(plans.length, 0);
  assert.equal(rejects.length, 0);
});

// --- normalizeDates / planBatches --------------------------------------------------

test('normalizeDates: parseable expression is authoritative over LLM ISO dates', () => {
  const e = normalizeDates({
    date_start: '2015-04-22', date_end: '2015-04-22', date_expression: 'early April 2015',
  });
  // 04-22 is outside early-April; deterministic parse wins.
  assert.equal(e.date_start, '2015-04-01');
  assert.equal(e.date_end, '2015-04-10');
  const ok = normalizeDates({
    date_start: '2015-04-03', date_end: '2015-04-03', date_expression: 'early April 2015',
  });
  assert.equal(ok.date_start, '2015-04-03'); // inside range: LLM's tighter date kept
});

test('planBatches respects paragraph and char caps', () => {
  const paras = Array.from({ length: 14 }, (_, i) => para('x'.repeat(1000), i * 2000));
  const batches = planBatches(paras, { maxParas: 6, maxChars: 7000 });
  assert.equal(batches.reduce((n, b) => n + b.length, 0), 14);
  for (const b of batches) {
    assert.ok(b.length <= 6);
    assert.ok(b.reduce((n, p) => n + p.text.length, 0) <= 7000 || b.length === 1);
  }
});
