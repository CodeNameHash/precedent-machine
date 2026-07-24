// WP-V5-011 — step-7 pre-labeler fixtures. Real quotes from
// docs/spec/research/corpus-mapping-report.md / taxonomy-report.md. No DB.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { prelabelOccurrence, buildAdjudicationList, detectCause } = require('../../lib/mapping/prelabel');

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
