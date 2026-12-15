// WP-V5-011 — step-7 pre-labeler fixtures. Real quotes from
// docs/spec/research/corpus-mapping-report.md / taxonomy-report.md. No DB.
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const {
  prelabelOccurrence,
  buildAdjudicationList,
  buildAdjudicationListV2,
  buildAdjudicationListV3,
  detectCause,
  detectFirmness,
  dealHasFormalProcess,
  detectPendingVocab,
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

// ---- v1.3 fixtures (mapping-v1.3.0 rules R1–R5; real quote fragments from
// db/crosswalk/adjudication-list-v2.json, occurrence_ids cited) --------------

test('v1.3 R1: written counterproposal delivered -> counterproposal_made, high, BR-1', () => {
  // occurrence a701b61e-… (SkyWater/IonQ)
  const p = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'Later on January 12, 2026, Mr. Baxter, on behalf of the SkyWater Board, delivered a written counterproposal to Mr. de Masi, as representative of IonQ and the IonQ Board.',
  });
  assert.equal(p.proposed_action_type, 'counterproposal_made');
  assert.equal(p.confidence, 'high');
  assert.equal(p.rule_ref, 'BR-1');
  assert.equal(p.v13_rule_ref, 'R1');
});

test('v1.3 R2: conveyed-insufficient response -> proposal_response_given[reject], high', () => {
  // occurrence 62acd9cb-… (Metsera/Pfizer)
  const p = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'Following the meeting, representatives of Metsera conveyed to representatives of Pfizer that the August 11 Pfizer Proposal was insufficient.',
  });
  assert.equal(p.proposed_action_type, 'proposal_response_given');
  assert.equal(p.proposed_attrs.response_valence, 'reject');
  assert.equal(p.confidence, 'high');
  assert.equal(p.v13_rule_ref, 'R2');
});

test('v1.3 R2: board response with move-higher demand -> [counter], on_behalf_of=board, high', () => {
  // occurrence 05f8fb5c-… (Covance/LabCorp)
  const p = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'After discussion, the Covance board concluded that the LabCorp proposal undervalued Covance and that LabCorp would need to move substantially higher on price in order for Covance to engage in discussions. The Covance board instructed Mr. Herring to contact Mr. King to let him know of the Covance board’s conclusion. Mr. Herring then contacted Mr. King to apprise him of the Covance board’s response to the LabCorp proposal.',
  });
  assert.equal(p.proposed_action_type, 'proposal_response_given');
  assert.equal(p.proposed_attrs.response_valence, 'counter');
  assert.equal(p.proposed_attrs.on_behalf_of, 'board');
  assert.equal(p.confidence, 'high');
  assert.equal(p.v13_rule_ref, 'R2');
});

test('v1.3 R2: review-and-revert conveyance -> [defer], high', () => {
  // occurrence 976b2c11-… (GGP/Brookfield)
  const p = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'Upon instruction from our Board, Lazard informed Brookfield that our Board would review the April 16 proposal in connection with its review of both our standalone business plan and the events that comprised the strategic process and revert in due course.',
  });
  assert.equal(p.proposed_action_type, 'proposal_response_given');
  assert.equal(p.proposed_attrs.response_valence, 'defer');
  assert.equal(p.proposed_attrs.on_behalf_of, 'board');
  assert.equal(p.confidence, 'high');
});

test('v1.3 R3: Superior Company Proposal notice -> superior_proposal_notice_given, high', () => {
  // occurrence d0938738-… (Metsera/Pfizer, Novo topping bid)
  const p = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'Following the meeting, representatives of Metsera provided notice to Pfizer of the determination that the October 30 Novo Nordisk Proposal constituted a Superior Company Proposal, which commenced a four business day notice period under the Original Merger Agreement.',
  });
  assert.equal(p.proposed_action_type, 'superior_proposal_notice_given');
  assert.equal(p.proposed_attrs.context, 'topping');
  assert.equal(p.confidence, 'high');
  assert.equal(p.v13_rule_ref, 'R3');
});

test('v1.3 R4: final-bids-due instruction -> deadline_imposed with extracted date', () => {
  // occurrence ea458650-… (D&A process)
  const p = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'The Board directed Morgan Stanley to communicate with each Bidder and instruct each Bidder that final bids would be due by June 19, 2024, with the aim of having complete diligence and fully committed financing by that date (which Morgan Stanley did thereafter).',
  });
  assert.equal(p.proposed_action_type, 'deadline_imposed');
  assert.equal(p.proposed_attrs.deadline_date, 'June 19, 2024');
  assert.equal(p.confidence, 'high');
  assert.equal(p.v13_rule_ref, 'R4');
});

test('v1.3 R5: management presentation -> diligence_session_held, high', () => {
  // occurrence bc03fa22-… (Metsera/Party 3)
  const p = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'On April 24, 2025, members of Metsera management provided a management presentation regarding Metsera’s product candidates to representatives from Party 3.',
  });
  assert.equal(p.proposed_action_type, 'diligence_session_held');
  assert.equal(p.confidence, 'high');
  assert.equal(p.v13_rule_ref, 'R5');
});

test('v1.3 R5: diligence request list -> diligence_request_issued; projections -> projections_delivered', () => {
  // occurrence d598212d-… (SkyWater reverse diligence on IonQ)
  const req = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'On January 19, 2026, representatives of Goldman Sachs provided Cantor Fitzgerald with SkyWater’s due diligence request list for reverse due diligence on IonQ, as well as a request for a due diligence call to be held with IonQ representatives.',
  });
  assert.equal(req.proposed_action_type, 'diligence_request_issued');
  assert.equal(req.confidence, 'high');
  assert.equal(req.v13_rule_ref, 'R5');
  // No v2 row carries projections-delivery language (grep: 0 hits), so the
  // projections branch of the rule-5 lexicon is exercised with a proxy-style
  // construction rather than a corpus quote.
  const proj = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'representatives of the Company provided Parent with the Company’s updated financial projections for fiscal years 2025 through 2029',
  });
  assert.equal(proj.proposed_action_type, 'projections_delivered');
  assert.equal(proj.v13_rule_ref, 'R5');
});

test('v1.3 non-match: pure first-contact approach stays approach_made at low, no v1.3 ref', () => {
  // occurrence 957b561c-… (Kraft: Mr. Cahill sets up meetings — no response,
  // no paper, no deadline, no info-sharing)
  const p = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'During this time, Mr. Cahill also reached out by phone to the CEOs of Company A and Company B to set up meetings.',
  });
  assert.equal(p.proposed_action_type, 'approach_made');
  assert.equal(p.confidence, 'low');
  assert.equal(p.v13_rule_ref, null);
  assert.equal(p.v13_pending_vocab, null);
});

test('v1.3 pending vocab (items 6–8): rows kept as-is with v13_pending_vocab note', () => {
  // occurrence 3740b831-… (Prometheus: competing-offer receipt conveyed) —
  // item 6, awaits process_update_given; the v1.2 proposal is kept as-is.
  const p6 = prelabelOccurrence({
    event_type: 'outreach_by_target',
    verbatim_span:
      'Also on April 13, 2023, at the direction of Prometheus management, representatives of Centerview contacted representatives of Merck and Party X to inform them that Prometheus had received another proposal to acquire Prometheus at a significantly higher value than the March 31 Offer.',
  });
  assert.equal(p6.proposed_action_type, 'approach_made'); // v1.2 result, unchanged
  assert.equal(p6.confidence, 'low');
  assert.equal(p6.v13_rule_ref, null);
  assert.equal(p6.v13_pending_vocab.item, 6);
  assert.equal(p6.v13_pending_vocab.awaiting, 'process_update_given');
  // occurrence 0389a531-… fragment — item 7 (bidding-partnership permission)
  assert.equal(detectPendingVocab('we were not willing to permit the bidding partnership at that stage of the strategic process').awaiting, 'consortium_permission_conveyed');
  // occurrence b0962baa-… fragment — item 8 (financing support)
  assert.equal(detectPendingVocab('supported Party A in its efforts to secure the financing required in connection with the Party A Updated IOI').awaiting, 'financing_support_provided');
  assert.equal(detectPendingVocab('a routine update call'), null);
});

test('v1.3 buildAdjudicationListV3: locked rows preserved verbatim, open rows re-proposed', () => {
  const lockedRow = {
    occurrence_id: 'L1', deal: 'd1', date: '2024-01-01', old_event_type: 'process_paused',
    quote: 'the parties terminated negotiations due to an inability to agree on price',
    locked: true, decided_action_type: 'discussions_terminated',
    second_look: { suggested_action_type: 'discussions_paused', suggested_attrs: { firmness: 'soft' }, v12_rule_ref: 'P1', reason: 'x' },
    catalyst_suggestion: { action_type: 'catalyst_event_occurred', catalyst_kind: 'earnings' },
  };
  const openRow = {
    occurrence_id: 'U1', deal: 'd1', date: '2024-02-01', old_event_type: 'outreach_by_target',
    quote: 'Later on January 12, 2026, Mr. Baxter, on behalf of the SkyWater Board, delivered a written counterproposal to Mr. de Masi.',
    proposed_action_type: 'approach_made', proposed_attrs: {}, catalyst_suggestion: null,
    rule_ref: 'BR-10', v12_rule_ref: null, confidence: 'low',
  };
  const rows = buildAdjudicationListV3([lockedRow, openRow]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], lockedRow); // verbatim, incl. second_look + catalyst_suggestion
  assert.equal(rows[1].proposed_action_type, 'counterproposal_made');
  assert.equal(rows[1].v13_rule_ref, 'R1');
  assert.equal(rows[1].confidence, 'high');
  assert.ok(!('v13_pending_vocab' in rows[1]));
});
