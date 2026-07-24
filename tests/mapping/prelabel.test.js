// WP-V5-011 — step-7 pre-labeler fixtures. Real quotes from
// docs/spec/research/corpus-mapping-report.md / taxonomy-report.md. No DB.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  prelabelOccurrence,
  buildAdjudicationList,
  buildAdjudicationListV2,
  detectCause,
  detectFirmness,
  dealHasFormalProcess,
} = require('../../lib/mapping/prelabel');

test('Covance: explicit termination language -> discussions_terminated, high, BR-3, cause captured', () => {
  const p = prelabelOccurrence({
    event_type: 'process_paused',
    verbatim_span: 'the parties terminated negotiations due to an inability to agree on price',
  });
  assert.equal(p.proposed_action_type, 'discussions_terminated');
  assert.equal(p.confidence, 'high');
  assert.equal(p.rule_ref, 'BR-3');
  assert.equal(p.proposed_attrs.cause, 'price_disagreement');
  assert.equal(p.quote, 'the parties terminated negotiations due to an inability to agree on price');
});

test('Metsera: deferral qualifier -> discussions_paused, high, BR-3', () => {
  const p = prelabelOccurrence({
    event_type: 'process_paused',
    verbatim_span: 'Party 2 indicated that it did not intend to submit a revised proposal at that time',
  });
  assert.equal(p.proposed_action_type, 'discussions_paused');
  assert.equal(p.confidence, 'high');
  assert.equal(p.rule_ref, 'BR-3');
});

test('TopBuild: terminating further discussions -> discussions_terminated with market_volatility cause', () => {
  const p = prelabelOccurrence({
    event_type: 'process_paused',
    verbatim_span: 'QXO stated it had determined not to proceed due to market volatility and was terminating further discussions',
  });
  assert.equal(p.proposed_action_type, 'discussions_terminated');
  assert.equal(p.proposed_attrs.cause, 'market_volatility');
});

test('data-room grant mistyped as target outreach -> diligence_access_granted, high, BR-4', () => {
  const p = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'Metsera granted Pfizer access to a virtual data room containing certain non-public information regarding the Company',
  });
  assert.equal(p.proposed_action_type, 'diligence_access_granted');
  assert.equal(p.confidence, 'high');
  assert.equal(p.rule_ref, 'BR-4');
  assert.equal(p.proposed_attrs.scope, 'limited');
});

test('multi-party canvass -> market_check_outreach_made; process letter -> process_letter_issued', () => {
  const canvass = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span: 'at the direction of the Board, representatives of Morgan Stanley contacted 70 potential strategic and financial counterparties',
  });
  assert.equal(canvass.proposed_action_type, 'market_check_outreach_made');
  const letter = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span: 'the Company distributed a process letter to 21 remaining participants',
  });
  assert.equal(letter.proposed_action_type, 'process_letter_issued');
  assert.equal(letter.confidence, 'high');
});

test('plain target-side contact -> approach_made at low confidence (default branch)', () => {
  const p = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span: 'the chief executive officer of the Company called the chief executive officer of Parent',
  });
  assert.equal(p.proposed_action_type, 'approach_made');
  assert.equal(p.confidence, 'low');
});

test('announcement: named press org -> media_report_published, high, BR-5', () => {
  const p = prelabelOccurrence({
    event_type: 'announcement',
    verbatim_span: 'Bloomberg published an article reporting that the Company was exploring a sale',
  });
  assert.equal(p.proposed_action_type, 'media_report_published');
  assert.equal(p.confidence, 'high');
  assert.equal(p.rule_ref, 'BR-5');
});

test('announcement: party release of the deal -> transaction_announced; party statement -> public_statement_issued', () => {
  const deal = prelabelOccurrence({
    event_type: 'announcement',
    verbatim_span: 'the parties issued a joint press release announcing the execution of the Merger Agreement',
  });
  assert.equal(deal.proposed_action_type, 'transaction_announced');
  assert.equal(deal.confidence, 'high');
  const statement = prelabelOccurrence({
    event_type: 'announcement',
    verbatim_span: 'Novo Nordisk publicly stated that it does not intend to make an increased offer',
  });
  assert.equal(statement.proposed_action_type, 'public_statement_issued');
});

test('non-adjudication types return null', () => {
  assert.equal(prelabelOccurrence({ event_type: 'board_meeting', verbatim_span: 'the board met' }), null);
});

test('detectCause maps §F item 37 causes onto the registry dimension', () => {
  assert.equal(detectCause('inability to agree on price'), 'price_disagreement');
  assert.equal(detectCause('did not have the financing necessary'), 'financing');
  assert.equal(detectCause('due to market volatility'), 'market_volatility');
  assert.equal(detectCause('a routine meeting'), null);
});

// ---- v1.2 fixtures (taxonomy-v1.2-proposal.md P1–P4, APPROVED) --------------

test('v1.2 P1: soft "petered out" language -> discussions_paused[firmness=soft], high', () => {
  const p = prelabelOccurrence({
    event_type: 'process_paused',
    verbatim_span: 'Discussions between the parties petered out and no further contact occurred between the representatives',
  });
  assert.equal(p.proposed_action_type, 'discussions_paused');
  assert.equal(p.proposed_attrs.firmness, 'soft');
  assert.equal(p.confidence, 'high');
  assert.equal(p.v12_rule_ref, 'P1');
});

test('v1.2 P1: definitive "terminated negotiations" -> discussions_terminated[firmness=definitive], high', () => {
  const p = prelabelOccurrence({
    event_type: 'process_paused',
    verbatim_span: 'the parties terminated negotiations due to an inability to agree on price',
  });
  assert.equal(p.proposed_action_type, 'discussions_terminated');
  assert.equal(p.proposed_attrs.firmness, 'definitive');
  assert.equal(p.confidence, 'high');
});

test('v1.2 P1: deferral qualifier -> firmness=qualified with reengagement_timeline where stated', () => {
  const p = prelabelOccurrence({
    event_type: 'process_paused',
    verbatim_span:
      'Mr. Herring informed Mr. King that he was suspending any discussions over employment terms until negotiations on the key open points in the merger agreement were complete',
  });
  assert.equal(p.proposed_action_type, 'discussions_paused');
  assert.equal(p.proposed_attrs.firmness, 'qualified');
  assert.match(p.proposed_attrs.reengagement_timeline, /^until negotiations on the key open points/);
  assert.equal(p.confidence, 'high');
});

test('v1.2 P4: board resolving to take no action -> board_determination_made[valence=take_no_action], high', () => {
  const p = prelabelOccurrence({
    event_type: 'process_paused',
    verbatim_span: 'The Board decided to suspend further exploration of a Strategic Transaction and focus on the completion of the Business Re-Solutioning Program.',
  });
  assert.equal(p.proposed_action_type, 'board_determination_made');
  assert.equal(p.proposed_attrs.valence, 'take_no_action');
  assert.equal(p.confidence, 'high');
  assert.equal(p.v12_rule_ref, 'P4');
});

test('v1.2 BR-3b: withdrew-from-process gated on formal-process evidence', () => {
  const span = 'Sponsor C withdrew from the strategic process citing challenges around identifying upside in our portfolio';
  const gated = prelabelOccurrence({ event_type: 'process_paused', verbatim_span: span }, { formal_process: true });
  assert.equal(gated.proposed_action_type, 'party_withdrew_from_process');
  assert.equal(gated.proposed_attrs.firmness, 'definitive');
  assert.equal(gated.confidence, 'high');
  assert.equal(gated.rule_ref, 'BR-3b');
  const ungated = prelabelOccurrence({ event_type: 'process_paused', verbatim_span: span }, { formal_process: false });
  assert.equal(ungated.proposed_action_type, 'discussions_terminated');
  assert.equal(ungated.proposed_attrs.firmness, 'definitive');
});

test('v1.2 P2: earnings release -> public_statement_issued[statement_subject=[earnings]] + catalyst co-emission suggestion', () => {
  const p = prelabelOccurrence({
    event_type: 'announcement',
    verbatim_span: 'the Company issued a press release announcing its financial results for the third quarter of 2024',
  });
  assert.equal(p.proposed_action_type, 'public_statement_issued');
  assert.deepEqual(p.proposed_attrs.statement_subject, ['earnings']);
  assert.equal(p.catalyst_suggestion.action_type, 'catalyst_event_occurred');
  assert.equal(p.catalyst_suggestion.catalyst_kind, 'earnings');
  assert.equal(p.confidence, 'high');
  assert.equal(p.v12_rule_ref, 'P2');
});

test('v1.2 P2: media report carries report_kind; transaction_announced stays first-class untouched', () => {
  const media = prelabelOccurrence({
    event_type: 'announcement',
    verbatim_span: 'Bloomberg published an article reporting that the Company was exploring a sale',
  });
  assert.equal(media.proposed_action_type, 'media_report_published');
  assert.equal(media.proposed_attrs.report_kind, 'deal_rumor');
  const deal = prelabelOccurrence({
    event_type: 'announcement',
    verbatim_span: 'the parties issued a joint press release announcing the execution of the Merger Agreement',
  });
  assert.equal(deal.proposed_action_type, 'transaction_announced');
  assert.ok(!('statement_subject' in deal.proposed_attrs));
});

test('v1.2 P3: sub-business market check tagged process_scope=divestiture', () => {
  const p = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'at the direction of the Board, representatives of Moelis contacted several potential buyers regarding a sale of the Company’s data and analytics business',
  });
  assert.equal(p.proposed_action_type, 'market_check_outreach_made');
  assert.equal(p.proposed_attrs.process_scope, 'divestiture');
  assert.match(p.v12_rule_ref, /P3/);
});

test('v1.2: detectFirmness lexicon and dealHasFormalProcess evidence check', () => {
  assert.equal(detectFirmness('was terminating further discussions'), 'definitive');
  assert.equal(detectFirmness('did not intend to submit a revised proposal at that time'), 'qualified');
  assert.equal(detectFirmness('discussions petered out'), 'soft');
  assert.equal(detectFirmness('a routine update call'), null);
  assert.equal(dealHasFormalProcess(['the Company distributed a process letter to 21 remaining participants']), true);
  assert.equal(dealHasFormalProcess(['the CEOs spoke by phone']), false);
});

test('v1.2 buildAdjudicationListV2: locked rows carried with second_look only on disagreement; undecided re-proposed', () => {
  const listRows = [
    { occurrence_id: 'L1', deal: 'd1', date: '2024-01-01', old_event_type: 'process_paused', quote: 'the parties terminated negotiations due to an inability to agree on price', proposed_action_type: 'discussions_terminated', proposed_attrs: {}, rule_ref: 'BR-3', confidence: 'high' },
    { occurrence_id: 'L2', deal: 'd1', date: '2024-02-01', old_event_type: 'process_paused', quote: 'Party B indicated it was unlikely to move forward with a potential acquisition', proposed_action_type: 'discussions_paused', proposed_attrs: {}, rule_ref: 'BR-3', confidence: 'low' },
    { occurrence_id: 'U1', deal: 'd1', date: '2024-03-01', old_event_type: 'process_paused', quote: 'discussions petered out', proposed_action_type: 'discussions_paused', proposed_attrs: {}, rule_ref: 'BR-3', confidence: 'low' },
  ];
  const overrides = { accepted_ids: ['L1'], overrides: [{ occurrence_id: 'L2', decided_action_type: 'discussions_terminated', changed: true }] };
  const rows = buildAdjudicationListV2(listRows, overrides);
  assert.equal(rows.length, 3);
  const [l1, l2, u1] = rows;
  assert.equal(l1.locked, true);
  assert.equal(l1.decided_action_type, 'discussions_terminated');
  assert.ok(!('second_look' in l1)); // v1.2 agrees with the accepted proposal
  assert.equal(l2.locked, true);
  assert.equal(l2.decided_action_type, 'discussions_terminated'); // Ben's override, never re-proposed
  assert.equal(l2.second_look.suggested_action_type, 'discussions_paused'); // non-binding v1.2 note
  assert.equal(l2.second_look.suggested_attrs.firmness, 'soft');
  assert.ok(!('locked' in u1));
  assert.equal(u1.proposed_action_type, 'discussions_paused');
  assert.equal(u1.proposed_attrs.firmness, 'soft');
  assert.equal(u1.confidence, 'high');
});

test('buildAdjudicationList emits the review artifact rows, deterministically ordered', () => {
  const rows = buildAdjudicationList([
    { id: 'o2', deal_id: 'metsera', event_type: 'process_paused', date_start: '2025-10-01', verbatim_span: 'did not intend to submit a revised proposal at that time' },
    { id: 'o1', deal_id: 'covance', event_type: 'process_paused', date_start: '2014-06-01', verbatim_span: 'the parties terminated negotiations due to an inability to agree on price' },
    { id: 'o3', deal_id: 'covance', event_type: 'board_meeting', date_start: '2014-06-02', verbatim_span: 'the board met' },
  ]);
  assert.equal(rows.length, 2); // board_meeting is not an adjudication type
  assert.deepEqual(rows.map((r) => r.occurrence_id), ['o1', 'o2']); // deal, then date
  for (const r of rows) {
    assert.ok(r.quote.length > 0);
    assert.ok(['high', 'medium', 'low'].includes(r.confidence));
    assert.match(r.rule_ref, /^BR-\d+$/);
    assert.ok(r.proposed_action_type);
    assert.ok('proposed_attrs' in r);
  }
});
