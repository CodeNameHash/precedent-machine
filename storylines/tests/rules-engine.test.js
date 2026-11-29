// WP4: DSL engine semantics — matchers, absence, linkage, sequences,
// per-actor market-check logic, severity, headlines, citation discipline,
// and the visible-but-unverified contract for guard-failed events.

const test = require('node:test');
const assert = require('node:assert');
const { evaluateRule, prepareContext } = require('../lib/rules/evaluate');
const { validateRule, RuleValidationError } = require('../lib/rules/validate');

function makeRule(overrides) {
  return {
    name: 'test_rule',
    version: 1,
    description: 'test',
    severity: { base: 0.5 },
    match: { all: [] },
    fires_storyline: { headline_template: '{target} did a thing.' },
    tests: { positive: [{ fixture: 'x' }], negative: [{ fixture: 'y' }] },
    ...overrides,
  };
}

function makeEvent(overrides) {
  return {
    id: `ev-${Math.random().toString(36).slice(2, 8)}`,
    event_type: 'negotiation_meeting',
    date_start: '2024-01-15',
    verbatim_span: 'On January 15, 2024, Target Co. met with Acquirer Co.',
    hallucination_check_passed: true,
    actors: [{ actor_id: 'a-target', name: 'Target Co.', role: 'target' }],
    ...overrides,
  };
}

const baseDeal = { deal_id: 'd1', target: 'Target Co.', acquirer: 'Acquirer Co.', announce_date: '2024-06-01' };

test('select fires on event_type + regex + actor role, cites the event', () => {
  const rule = makeRule({
    match: {
      all: [
        {
          select: 'events',
          as: 'hit',
          where: { event_type: { any_of: ['indication_received'] }, verbatim_span: { matches_any: ['best and final'] } },
          actor_role_any_of: ['bidder'],
        },
      ],
    },
  });
  const ev = makeEvent({
    event_type: 'indication_received',
    verbatim_span: 'a proposal presented as its best and final proposal',
    actors: [{ actor_id: 'a-bidder', name: 'Acquirer Co.', role: 'bidder' }],
  });
  const hit = evaluateRule(rule, { deal: baseDeal, events: [ev] });
  assert.equal(hit.fired, true);
  assert.equal(hit.citations.length, 1);
  assert.equal(hit.citations[0].event_id, ev.id);

  const missRole = evaluateRule(rule, {
    deal: baseDeal,
    events: [{ ...ev, actors: [{ actor_id: 'a-t', name: 'Target Co.', role: 'target' }] }],
  });
  assert.equal(missRole.fired, false);

  const missSpan = evaluateRule(rule, { deal: baseDeal, events: [{ ...ev, verbatim_span: 'a routine meeting' }] });
  assert.equal(missSpan.fired, false);
});

test('unverified events are visible to rules and flagged in citations, never excluded', () => {
  const rule = makeRule({
    match: { all: [{ select: 'events', as: 'hit', where: { event_type: 'litigation_filed' } }] },
  });
  const ev = makeEvent({ event_type: 'litigation_filed', hallucination_check_passed: false });
  const verdict = evaluateRule(rule, { deal: baseDeal, events: [ev] });
  assert.equal(verdict.fired, true, 'guard-failed event must still be visible to rules');
  assert.equal(verdict.citations[0].verified, false, 'citation must carry the unverified flag');
});

test('none + within_days_of narrows to unpaired rows; undated companions pair conservatively', () => {
  const rule = makeRule({
    match: {
      all: [
        { select: 'events', as: 'conflict', where: { event_type: 'financial_advisor_conflict_disclosed' } },
        {
          none: {
            select: 'events',
            where: { event_type: 'financial_advisor_conflict_cleared' },
            within_days_of: 'conflict',
            days: 30,
          },
        },
      ],
    },
  });
  const disclosed = makeEvent({ event_type: 'financial_advisor_conflict_disclosed', date_start: '2024-01-01' });
  const cleared = makeEvent({ event_type: 'financial_advisor_conflict_cleared', date_start: '2024-01-20' });
  const clearedFar = makeEvent({ event_type: 'financial_advisor_conflict_cleared', date_start: '2024-06-01' });
  const clearedUndated = makeEvent({ event_type: 'financial_advisor_conflict_cleared', date_start: null });

  assert.equal(evaluateRule(rule, { deal: baseDeal, events: [disclosed, cleared] }).fired, false, 'paired within window');
  assert.equal(evaluateRule(rule, { deal: baseDeal, events: [disclosed, clearedFar] }).fired, true, 'clearance too late');
  assert.equal(evaluateRule(rule, { deal: baseDeal, events: [disclosed] }).fired, true, 'no clearance at all');
  assert.equal(
    evaluateRule(rule, { deal: baseDeal, events: [disclosed, clearedUndated] }).fired,
    false,
    'undated clearance pairs conservatively — no false alarm from missing dates'
  );
});

test('none + linked_by narrows to rows with no linked side-table row', () => {
  const rule = makeRule({
    match: {
      all: [
        { select: 'events', as: 'letter', where: { event_type: 'financial_advisor_disclosure_letter_delivered' } },
        { none: { select: 'actor_relationships', linked_by: { field: 'source_event_id', binding: 'letter' } } },
      ],
    },
  });
  const letter = makeEvent({ event_type: 'financial_advisor_disclosure_letter_delivered' });
  assert.equal(evaluateRule(rule, { deal: baseDeal, events: [letter], actor_relationships: [] }).fired, true);
  assert.equal(
    evaluateRule(rule, {
      deal: baseDeal,
      events: [letter],
      actor_relationships: [{ id: 'r1', relationship_type: 'prior_financial_advisory', source_event_id: letter.id }],
    }).fired,
    false
  );
});

test('sequence enforces order, gap, shared actor, and silence between', () => {
  const pause = makeEvent({
    event_type: 'process_paused',
    date_start: '2024-01-01',
    actors: [{ actor_id: 'a-target', name: 'Target Co.', role: 'target' }],
  });
  const resume = makeEvent({
    event_type: 'process_resumed',
    date_start: '2024-02-15',
    actors: [{ actor_id: 'a-target', name: 'Target Co.', role: 'target' }],
  });
  const resumeSoon = { ...resume, id: 'ev-soon', date_start: '2024-01-10' };
  const resumeStranger = {
    ...resume,
    id: 'ev-stranger',
    actors: [{ actor_id: 'a-other', name: 'Other Co.', role: 'bidder' }],
  };
  const seqRule = (extra) =>
    makeRule({
      match: {
        all: [
          {
            sequence: {
              first: { select: 'events', as: 'pause', where: { event_type: 'process_paused' } },
              then: { select: 'events', as: 'resume', where: { event_type: 'process_resumed' } },
              same_actor: true,
              min_days_between: 30,
              ...extra,
            },
          },
        ],
      },
    });

  assert.equal(evaluateRule(seqRule(), { deal: baseDeal, events: [pause, resume] }).fired, true);
  assert.equal(evaluateRule(seqRule(), { deal: baseDeal, events: [pause, resumeSoon] }).fired, false, 'gap < 30d');
  assert.equal(evaluateRule(seqRule(), { deal: baseDeal, events: [pause, resumeStranger] }).fired, false, 'no shared actor');
  const resumeBefore = { ...resume, id: 'ev-before', date_start: '2023-11-01' };
  assert.equal(evaluateRule(seqRule(), { deal: baseDeal, events: [pause, resumeBefore] }).fired, false, 'wrong order');

  const between = makeEvent({
    event_type: 'board_meeting',
    date_start: '2024-01-20',
    actors: [{ actor_id: 'a-target', name: 'Target Co.', role: 'target' }],
  });
  assert.equal(
    evaluateRule(seqRule({ actor_silent_between: true }), { deal: baseDeal, events: [pause, between, resume] }).fired,
    false,
    'actor appears between pause and resume'
  );
});

test('per_actor market check: min contacted actors, none may proceed', () => {
  const rule = makeRule({
    match: {
      all: [
        {
          select: 'events',
          as: 'outreach',
          where: { event_type: 'outreach_by_target' },
          per_actor: {
            roles_any_of: ['bidder'],
            without: { select: 'events', where: { event_type: 'indication_received' } },
            min_actors: 2,
            none_proceed: true,
          },
        },
      ],
    },
  });
  const contact = (id) =>
    makeEvent({
      event_type: 'outreach_by_target',
      actors: [{ actor_id: id, name: id, role: 'bidder' }],
    });
  const indication = (id) =>
    makeEvent({ event_type: 'indication_received', actors: [{ actor_id: id, name: id, role: 'bidder' }] });

  assert.equal(evaluateRule(rule, { deal: baseDeal, events: [contact('p1'), contact('p2')] }).fired, true);
  assert.equal(evaluateRule(rule, { deal: baseDeal, events: [contact('p1')] }).fired, false, 'too few contacted');
  assert.equal(
    evaluateRule(rule, { deal: baseDeal, events: [contact('p1'), contact('p2'), indication('p1')] }).fired,
    false,
    'a contacted party proceeded'
  );
});

test('distinct fields dedupe one-row-per-draft-mention side tables', () => {
  const rule = makeRule({
    match: {
      all: [
        {
          select: 'termination_fees',
          as: 'fees',
          where: { direction: 'target_pays' },
          distinct: { fields: ['tier'], min: 2 },
        },
      ],
    },
  });
  const fee = (tier, i) => ({ id: `f${i}`, direction: 'target_pays', tier, source_event_id: `ev-f${i}`, verbatim_span: 'fee' });
  assert.equal(
    evaluateRule(rule, { deal: baseDeal, termination_fees: [fee('full', 1), fee('full', 2), fee('full', 3)] }).fired,
    false,
    'many mentions of one tier is still one tier'
  );
  assert.equal(
    evaluateRule(rule, { deal: baseDeal, termination_fees: [fee('full', 1), fee('reduced', 2)] }).fired,
    true
  );
});

test('severity boosts apply and cap at 1', () => {
  const rule = makeRule({
    severity: { base: 0.6, boosts: [{ add: 0.5, when: { binding: 'hit', min_count: 2 } }] },
    match: { all: [{ select: 'events', as: 'hit', where: { event_type: 'board_meeting' } }] },
  });
  const one = evaluateRule(rule, { deal: baseDeal, events: [makeEvent({ event_type: 'board_meeting' })] });
  assert.equal(one.severity, 0.6);
  const two = evaluateRule(rule, {
    deal: baseDeal,
    events: [makeEvent({ event_type: 'board_meeting' }), makeEvent({ event_type: 'board_meeting' })],
  });
  assert.equal(two.severity, 1);
});

test('headline template resolves variables; unresolved template falls back to rule name + span', () => {
  const ok = makeRule({
    fires_storyline: { headline_template: '{target} met {acquirer} on {date:hit}.' },
    match: { all: [{ select: 'events', as: 'hit', where: { event_type: 'board_meeting' } }] },
  });
  const v1 = evaluateRule(ok, { deal: baseDeal, events: [makeEvent({ event_type: 'board_meeting' })] });
  assert.equal(v1.headline, 'Target Co. met Acquirer Co. on 2024-01-15.');

  const broken = makeRule({
    fires_storyline: { headline_template: 'Deadline was {date:hit}.' },
    match: { all: [{ select: 'events', as: 'hit', where: { event_type: 'board_meeting' } }] },
  });
  const v2 = evaluateRule(broken, {
    deal: baseDeal,
    events: [makeEvent({ event_type: 'board_meeting', date_start: null, verbatim_span: 'The board met without a date.' })],
  });
  assert.equal(v2.fired, true, 'storyline still fires when the template cannot resolve');
  assert.match(v2.headline, /^test_rule: The board met/);
});

test('a fire with no citable event is suppressed — every storyline must trace to cited events', () => {
  const rule = makeRule({
    match: { all: [{ select: 'termination_fees', as: 'fee', where: { direction: 'buyer_pays' } }] },
  });
  const verdict = evaluateRule(rule, {
    deal: baseDeal,
    termination_fees: [{ id: 'f1', direction: 'buyer_pays', tier: 'full', source_event_id: null }],
  });
  assert.equal(verdict.fired, false);
  assert.equal(verdict.suppressed_no_citation, true);
});

test('prepareContext computes leadership overlap and late-disclosure day counts', () => {
  const boardEv = makeEvent({
    event_type: 'board_meeting',
    date_start: '2024-01-05',
    actors: [{ actor_id: 'ceo-1', name: 'CEO', role: 'management' }],
  });
  const srcEv = makeEvent({ event_type: 'director_ownership_disclosed', date_start: '2024-07-15' });
  const ctx = prepareContext({
    deal: baseDeal,
    events: [boardEv, srcEv],
    contingent_arrangements: [
      { id: 'c1', arrangement_type: 'retention_bonus', beneficiary_actor_id: 'ceo-1' },
      { id: 'c2', arrangement_type: 'retention_bonus', beneficiary_actor_id: 'someone-else' },
    ],
    actor_relationships: [{ id: 'r1', relationship_type: 'ownership_interest', source_event_id: srcEv.id }],
  });
  assert.equal(ctx.contingent_arrangements[0].beneficiary_is_target_leadership, true);
  assert.equal(ctx.contingent_arrangements[1].beneficiary_is_target_leadership, false);
  assert.equal(ctx.actor_relationships[0].disclosed_days_after_announce, 44);
});

test('validator rejects malformed rules', () => {
  assert.throws(() => validateRule(makeRule({ name: 'Bad Name' })), RuleValidationError);
  assert.throws(() => validateRule(makeRule({ version: 0 })), RuleValidationError);
  assert.throws(() => validateRule(makeRule({ severity: { base: 2 } })), RuleValidationError);
  assert.throws(
    () => validateRule(makeRule({ match: { all: [{ select: 'nonexistent_table', as: 'x' }] } })),
    RuleValidationError
  );
  assert.throws(
    () =>
      validateRule(
        makeRule({
          match: {
            all: [{ select: 'events', as: 'x', where: { verbatim_span: { matches_any: ['('] } } }],
          },
        })
      ),
    RuleValidationError,
    'invalid regex rejected at load time'
  );
  assert.throws(
    () => validateRule(makeRule({ tests: { positive: [], negative: [{ fixture: 'y' }] } })),
    RuleValidationError,
    'positive fixture required'
  );
  // a well-formed rule passes
  validateRule(
    makeRule({ match: { all: [{ select: 'events', as: 'x', where: { event_type: 'board_meeting' } }] } })
  );
});
