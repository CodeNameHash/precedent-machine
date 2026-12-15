/* eslint-disable max-len */
// step-6/7 enrichment — PER-DEAL, TEXT-GROUNDED decisions.
//
// Each entry names the span it rests on. Retypes are UPDATEs (row_version bump
// + one explaining l2_revisions row); new rows carry full span provenance and
// are emitted only where the verbatim text supports them. Nothing here invents
// vocabulary: every action_type and attribute is validated against
// db/seeds/vocab/*.json by build-plans.js before the plan is written.
'use strict';

/** Pull a verbatim span out of the cached normalized filing text. */
function mk(ctx, fv, cs, ce) {
  const t = ctx.filingText(ctx.slug, fv);
  return ctx.sanitizeQuote(t.slice(cs, ce));
}
/** Context window: 600 chars either side, clamped to the Background section. */
function win(cs, ce) { return [Math.max(0, cs - 600), ce + 600]; }

module.exports = {
  /* ================================ METSERA ================================ */
  'metsera-inc': (ctx) => {
    const FV = '5767f5a2-89b5-492e-b744-c89ca73b92a5'; // DEFA14A proxy supplement (the endgame)
    const FV1 = '2e9c389b-3531-4e09-8075-80c5adbf3024'; // DEFM14A
    const S = (cs, ce) => mk(ctx, FV, cs, ce);
    const dl = (subject, date) => ({ deadline_subject: subject, deadline_bindingness: 'firm', deadline_date: date });
    return {
      updates: [
        // --- Novo's topping chain: these ARE written proposals stating economics (F2), not F1 approaches.
        { id: '391853e8', action_type: 'ioi_submitted', attrs_set: { revision: 'initial', context: 'topping', proposal_nature: 'non_binding' },
          why: 'Oct 25: "Novo Nordisk sent to Metsera an unsolicited non-binding proposal … to acquire Metsera for up to $77.75 per share" — a written instrument stating economics after signing = ioi_submitted[context=topping]' },
        { id: '2457f907', attrs_set: { revision: 'revised', context: 'topping', proposal_nature: 'binding' },
          why: 'Oct 30: "unsolicited binding proposal … on the same terms as the October 25 Novo Nordisk Proposal"' },
        { id: 'd0658932', attrs_set: { revision: 'revised', context: 'topping', proposal_nature: 'binding' },
          why: 'Nov 4: "a revised unsolicited binding proposal … up to $86.20 per share"' },
        { id: '57e1c508', attrs_set: { revision: 'revised', context: 'topping' },
          why: 'Nov 4 proposal continuation clause (same instrument)' },
        { id: '47f5d027', action_type: 'ioi_submitted', attrs_set: { revision: 'revised', context: 'topping', proposal_nature: 'binding' },
          why: 'Nov 6: "a revised unsolicited binding proposal … up to $86.25 per share" — the bid the Nov 7 Pfizer match matches' },
        { id: '5295a861', action_type: 'ioi_submitted', attrs_set: { revision: 'revised', context: 'topping' },
          why: 'Nov 6 proposal continuation clause (same instrument)' },
        // --- Pfizer's in-window counters (incumbent; no context attr — Pfizer is not topping).
        { id: 'f5ec27eb', action_type: 'ioi_submitted', attrs_set: { revision: 'revised', proposal_nature: 'binding' },
          why: 'Nov 3: "Pfizer sent to Metsera a revised binding proposal … up to $70.00 per share"' },
        { id: 'b6d06797', action_type: 'ioi_submitted', attrs_set: { revision: 'revised', proposal_nature: 'binding' },
          why: 'Nov 5: "Pfizer sent to Metsera a revised binding proposal … up to $86.20 per share"' },
        // --- The match (link-type verdict triple).
        { id: 'fee220c8', action_type: 'match_right_exercised',
          why: 'Nov 7 Pfizer Proposal matched the Nov 6 Novo bid to the cent ($86.25 = $65.60 cash + $20.65 CVR); the Board "noted that it included the same level of upfront cash and potential cash payable under the CVR as the November 6 Novo Nordisk Proposal". Exercised inside the two-business-day notice period opened by the Nov 6 superior-proposal notice.' },
        // --- The expiring-offer ultimatums: dedicated sentences, mistyped as approaches/IOIs.
        { id: 'b205b210', action_type: 'deadline_imposed', attrs_set: dl('response', 'November 4, 2025'),
          why: '"The November 3 Pfizer Proposal stated that it would be void if not accepted by 9:00 a.m. Eastern Time on November 4, 2025."' },
        { id: '784843fb', action_type: 'deadline_imposed', attrs_set: dl('response', 'November 10, 2025'),
          why: '"The November 6 Novo Nordisk Proposal stated that it would be void if not accepted by November 10, 2025 at 10:00 a.m. Eastern Time."' },
        { id: '568ed3c6', action_type: 'deadline_imposed', date_kind: 'interval', occurred_on: null, date_lo: '2025-11-07', date_hi: '2025-11-08',
          attrs_set: dl('response', 'November 8, 2025'),
          why: '"The November 7 Pfizer Proposal stated that it would be void if not accepted eight hours after it was received, by 12:01 a.m. Eastern Time on November 8, 2025." Row carried no date; the span states both endpoints of the eight-hour window.' },
        // --- The Nov 4 Novo ultimatum row is dated at the VOID moment, not the imposition: it is the lapse.
        { id: '66d6741a', action_type: 'deadline_lapsed', attrs_set: dl('response', 'November 6, 2025'), confidence: 0.6,
          why: 'Row is dated 2025-11-06 (the stated void moment) on the sentence "The November 4 Novo Nordisk Proposal stated that it would be void if not accepted by November 6, 2025 at 10:00 a.m." — the offer was not accepted; later that same day Novo sent a further revised proposal. Typed as the lapse; the imposition is emitted separately (metsera.novo-nov4-deadline-imposed). confidence 0.6: the non-acceptance is shown by the surrounding narration, not asserted verbatim.' },
        // --- The Amendment (F13).
        { id: 'a651dce5', action_type: 'merger_agreement_amended',
          why: '"Following the conclusion of the November 7 Board meeting, Metsera, Pfizer and Merger Sub executed and delivered the Amendment." A bare document_executed[merger_agreement] would re-assert signing; F13 merger_agreement_amended is the post-signing amendment.' },
        // --- Pfizer's Oct 29 letter is a litigation threat, not an approach.
        { id: 'f69b07e5', action_type: 'litigation_threatened',
          why: 'October 29 Letter "(iii) threatened to take legal action against Metsera, the Board and Novo Nordisk"' },
        // --- Ben's diligence_information_provided type specimen (F6).
        { id: '0b241769', action_type: 'diligence_information_provided',
          why: '"On September 9, 2025, representatives of Metsera shared new, non-public, clinical data with representatives of Pfizer and Party 1." Providing specific materials, not opening access (Ben round-3 45a37009).' },
      ],
      new_actions: [
        { key: 'metsera.pf-nov3-deadline-lapsed', action_type: 'deadline_lapsed', fv: FV, cs: 72393, ce: 72515, ordinal: 1,
          occurred_on: '2025-11-04', date_kind: 'stated', verbatim_span: S(72393, 72515), context: win(72393, 72515),
          attrs: dl('response', 'November 4, 2025'), confidence: 0.6,
          participants: [{ party_name: 'Pfizer', role: 'actor', side: 'bidder' }, { party_name: 'Metsera', role: 'counterparty', side: 'target' }],
          why: 'The 9:00 a.m. November 4 validity deadline on the November 3 Pfizer Proposal passed without acceptance — Metsera instead relayed the Board\'s counter-feedback, and Pfizer replaced the offer with the November 4 Pfizer Proposal. Pairs with the deadline_imposed retyped on the same span (expires link, R8).' },
        { key: 'metsera.novo-nov4-deadline-imposed', action_type: 'deadline_imposed', fv: FV, cs: 74928, ce: 75057, ordinal: 1,
          occurred_on: '2025-11-04', date_kind: 'contained', verbatim_span: S(74928, 75057), context: win(74928, 75057),
          attrs: dl('response', 'November 6, 2025'),
          participants: [{ party_name: 'Novo Nordisk', role: 'actor', side: 'bidder' }, { party_name: 'Metsera', role: 'counterparty', side: 'target' }],
          why: 'The imposition side of the November 4 Novo ultimatum (the existing row on this span carries the lapse date).' },
        { key: 'metsera.scp-oct29', action_type: 'superior_proposal_determined', fv: FV, cs: 67506, ce: 67880, ordinal: 1,
          occurred_on: '2025-10-29', date_kind: 'contained', verbatim_span: S(67506, 67880), context: win(67506, 67880),
          attrs: {}, guard_passed: false, unverified_reason: 'date_not_in_span', confidence: 0.85,
          participants: [{ party_name: 'Board (Metsera)', role: 'actor', side: 'target' }, { party_name: 'Novo Nordisk', role: 'counterparty', side: 'bidder' }, { party_name: 'Pfizer', role: 'counterparty', side: 'bidder' }],
          why: '"the Board determined that the October 25 Novo Nordisk Proposal constituted a Superior Company Proposal (as defined in the Original Merger Agreement)". Date is carried by the preceding sentence in the context window, not by the span — flagged date_not_in_span rather than dropped (Principle 2).' },
        { key: 'metsera.scp-nov4', action_type: 'superior_proposal_determined', fv: FV, cs: 75059, ce: 75901, ordinal: 1,
          occurred_on: '2025-11-04', date_kind: 'stated', verbatim_span: S(75059, 75901), context: win(75059, 75901),
          attrs: {}, confidence: 0.9,
          participants: [{ party_name: 'Board (Metsera)', role: 'actor', side: 'target' }, { party_name: 'Novo Nordisk', role: 'counterparty', side: 'bidder' }, { party_name: 'Pfizer', role: 'counterparty', side: 'bidder' }],
          why: '"the Board determined that (i) the November 4 Novo Nordisk Proposal constituted a Superior Company Proposal"' },
        { key: 'metsera.scp-nov6', action_type: 'superior_proposal_determined', fv: FV, cs: 81578, ce: 81944, ordinal: 1,
          occurred_on: '2025-11-06', date_kind: 'stated', verbatim_span: S(81578, 81944), context: win(81578, 81944),
          attrs: {}, confidence: 0.9,
          participants: [{ party_name: 'Board (Metsera)', role: 'actor', side: 'target' }, { party_name: 'Novo Nordisk', role: 'counterparty', side: 'bidder' }, { party_name: 'Pfizer', role: 'counterparty', side: 'bidder' }],
          why: '"the Board determined that (i) the November 6 Novo Nordisk constituted a Superior Company Proposal (as defined in the Merger Agreement)"' },
        { key: 'metsera.data-update', action_type: 'diligence_information_provided', fv: FV, cs: 68235, ce: 68909, ordinal: 1,
          occurred_on: '2025-10-30', date_kind: 'stated', verbatim_span: S(68235, 68909), context: win(68235, 68909),
          attrs: {}, confidence: 0.85,
          participants: [{ party_name: 'Metsera', role: 'actor', side: 'target' }, { party_name: 'Pfizer', role: 'counterparty', side: 'bidder' }, { party_name: 'Novo Nordisk', role: 'counterparty', side: 'bidder' }],
          why: '"the Board determined to provide Pfizer and Novo Nordisk with an update on preliminary interim data … (the “Data Update”) …, which representatives of Metsera then did."' },
      ],
      participant_inserts: [],
      _fv1: FV1,
    };
  },

  /* ============================== FOREST CITY ============================== */
  'forest-city-realty-trust-inc': (ctx) => {
    const FV = '57485cfc-fbc6-4988-86a9-aedc0ab156ac';
    const S = (cs, ce) => mk(ctx, FV, cs, ce);
    const COHORT = 'strategic and financial parties';
    const COHORT_NOTE = '44 strategic and financial parties communicated with between the September 11, 2017 announcement of the strategic process and the October 25, 2017 Round 1 deadline';
    return {
      new_actors: [{
        canonical_name: COHORT, actor_type: 'company', is_pseudonym: true,
        why: 'II.2 aggregate participant substrate: the 44-party cohort of the Forest City strategic process ("representatives of Lazard and Goldman Sachs communicated with 44 strategic and financial parties"). Needed so cardinality>1 participants have a party to hang on and the II.4 cohort split rule (44 -> 19) is reachable.',
      }],
      updates: [
        { id: 'dd3f9b51', action_type: 'market_check_outreach_made', attrs_set: { check_type: 'hard' },
          why: '"Between the public announcement of the strategic process on September 11, 2017 and October 25, 2017 … representatives of Lazard and Goldman Sachs communicated with 44 strategic and financial parties regarding their potential participation in the strategic process" — one-to-many F1 outreach, not a document execution. The NDA execution the same sentence reports is emitted separately.' },
      ],
      participant_inserts: [
        { action: 'dd3f9b51', party_name: COHORT, role: 'counterparty', side: 'bidder', cardinality: 44, cohort_note: COHORT_NOTE,
          why: 'aggregate actor: cardinality 44 (II.2) — the cohort ROOT track' },
      ],
      new_actions: [
        { key: 'forest-city.cohort-ndas-19', action_type: 'document_executed', agreement_type: 'nda', fv: FV, cs: 140587, ce: 141279, ordinal: 1, sort_after: 'dd3f9b51',
          occurred_on: null, date_kind: 'interval', date_lo: '2017-09-11', date_hi: '2017-10-25',
          verbatim_span: S(140587, 141279), context: win(140587, 141279), attrs: {}, confidence: 0.9,
          participants: [
            { party_name: COHORT, role: 'actor', side: 'bidder', cardinality: 19, cohort_note: '19 of the 44 contacted parties, including a Brookfield special purpose entity, that executed confidentiality agreements' },
            { party_name: 'the Company', role: 'counterparty', side: 'target' },
          ],
          why: '"; 19 of these parties, including a Brookfield special purpose entity, executed confidentiality agreements and were provided access to an online data room" — the II.4 cohort split trigger (44 -> 19).' },
        { key: 'forest-city.cohort-dataroom-19', action_type: 'diligence_access_granted', fv: FV, cs: 140587, ce: 141279, ordinal: 2, sort_after: 'dd3f9b51',
          occurred_on: null, date_kind: 'interval', date_lo: '2017-09-11', date_hi: '2017-10-25',
          verbatim_span: S(140587, 141279), context: win(140587, 141279), attrs: { scope: 'full' }, confidence: 0.9,
          participants: [
            { party_name: COHORT, role: 'counterparty', side: 'bidder', cardinality: 19, cohort_note: '19 of the 44 contacted parties provided access to the online data room' },
            { party_name: 'the Company', role: 'actor', side: 'target' },
          ],
          why: '"… and were provided access to an online data room containing information about the Company" — same utterance, distinct payload (F6).' },
        { key: 'forest-city.strategic-review', action_type: 'strategic_review_initiated', fv: FV, cs: 139443, ce: 139554, ordinal: 1,
          occurred_on: '2017-09-11', date_kind: 'stated', verbatim_span: S(139443, 139554), context: win(139443, 139554),
          attrs: {}, confidence: 0.95,
          participants: [{ party_name: 'Board (Forest City)', role: 'actor', side: 'target' }],
          why: '"On September 11, 2017, we issued a press release announcing that our Board had commenced the strategic process." The press release is already recorded; the process commencement itself is the F1 corporate step (deal-level announced_process).' },
        { key: 'forest-city.process-concluded', action_type: 'discussions_terminated', fv: FV, cs: 210564, ce: 210963, ordinal: 1,
          occurred_on: '2018-03-22', date_kind: 'stated', verbatim_span: S(210564, 210963), context: win(210564, 210963),
          attrs: { scope: 'process', firmness: 'definitive' }, confidence: 0.95,
          participants: [{ party_name: 'Board (Forest City)', role: 'actor', side: 'target' }, { party_name: 'the Company', role: 'actor', side: 'target' }],
          why: '"Later on March 22, 2022 … we announced that our Board had concluded the strategic process and that … our Board determined that stockholder value would be [best enhanced on a standalone basis]" — a FULL process termination, not a bilateral walk-away, so scope=process (concluded_standalone at deal level; the Brookfield April 16 proposal reopens it).' },
      ],
    };
  },

  /* ================================ TOPBUILD =============================== */
  'topbuild-corp': (ctx) => {
    const FV = '40dbde7e-9616-406e-bf45-5bc6725e8082';
    const S = (cs, ce) => mk(ctx, FV, cs, ce);
    // QXO's officers act for QXO; the principal is inserted only where "QXO"
    // itself appears in the span (three-part guard, actor-in-span).
    const qxo = (action, role, why) => ({ action, party_name: 'QXO', role, side: 'bidder', why });
    return {
      updates: [
        { id: 'efb482aa', action_type: 'discussions_terminated', attrs_set: { firmness: 'definitive' },
          why: '"the TopBuild board instructed management … to inform QXO that TopBuild was terminating further discussions of a potential strategic transaction with QXO, which message was relayed later that day" — an F10 termination, not a proposal response.' },
      ],
      participant_inserts: [
        qxo('5667da3a', 'actor', 'principal attribution: "Ihsan Essaid, QXO’s Chief Financial Officer, contacted Robert Buck" — QXO named in the span'),
        qxo('af5a01ff', 'actor', '"Mr. Essaid contacted Mr. Buck to arrange an introductory meeting for him with Brad Jacobs, QXO’s Chairman and CEO"'),
        qxo('9b1c4ea2', 'actor', '"Mr. Essaid indicated QXO’s interest in pursuing a potential acquisition of TopBuild and presented a preliminary, non-binding proposal"'),
        qxo('fb704216', 'actor', '"Messrs. Jacobs and Essaid called Mr. Buck to inform him that QXO had determined not to proceed with a transaction at that time … and that discussions would need to be paused"'),
        qxo('90287778', 'actor', '"Mr. Covington informed Mr. Jacobs that the TopBuild board would … consider a reasonable strategic transaction proposal from QXO"'),
        qxo('34a0998a', 'actor', '"the QXO board held a special meeting via videoconference to consider the proposed transaction and offer to be submitted to TopBuild"'),
      ],
      new_actions: [
        { key: 'topbuild.pause-aug2025', action_type: 'discussions_paused', fv: FV, cs: 284499, ce: 284637, ordinal: 0,
          occurred_on: '2025-08-08', date_kind: 'stated', verbatim_span: S(284499, 284637), context: win(284499, 284637),
          attrs: { firmness: 'soft' }, confidence: 0.9,
          participants: [{ party_name: 'QXO', role: 'counterparty', side: 'bidder' }, { party_name: 'Mr. Buck', role: 'actor', side: 'target' }],
          why: '"Following Mr. Buck’s August 8, 2025 communication to QXO, there was no further substantive contact between the parties for several months." F10 pause with soft fade-out language (v1.2 P1/BR-3): firmness=soft. This is TopBuild pause/resume cycle 1, previously unextracted.' },
        { key: 'topbuild.resume-jan2026', action_type: 'discussions_resumed', fv: FV, cs: 284765, ce: 285188, ordinal: 1,
          occurred_on: '2026-01-09', date_kind: 'stated', verbatim_span: S(284765, 285188), context: win(284765, 285188),
          attrs: {}, confidence: 0.9,
          participants: [{ party_name: 'QXO', role: 'actor', side: 'bidder' }, { party_name: 'TopBuild', role: 'counterparty', side: 'target' }],
          why: '"Messrs. Buck and Essaid met in person on January 9, 2026 … Mr. Essaid proposed to re-engage in dialogue regarding a potential transaction between QXO and TopBuild" — the counterparty engages after the August pause (F10 reopen). Cycle 1 resume.' },
        { key: 'topbuild.resume-feb2026', action_type: 'discussions_resumed', fv: FV, cs: 293007, ce: 293196, ordinal: 0,
          occurred_on: '2026-02-27', date_kind: 'stated', verbatim_span: S(293007, 293196), context: win(293007, 293196),
          attrs: {}, confidence: 0.9,
          participants: [{ party_name: 'QXO', role: 'actor', side: 'bidder' }, { party_name: 'Mr. Buck', role: 'counterparty', side: 'target' }],
          why: '"On February 27, 2026, Messrs. Essaid and Buck spoke by telephone with Mr. Essaid indicating a continued interest on QXO’s part in pursuing the combination on the previously discussed terms." Cycle 2 resume, after the February 19 pause.' },
        { key: 'topbuild.resume-apr2026', action_type: 'discussions_resumed', fv: FV, cs: 307497, ce: 307894, ordinal: 1,
          occurred_on: null, date_kind: 'interval', date_lo: '2026-03-31', date_hi: '2026-04-17',
          verbatim_span: S(307497, 307894), context: win(307497, 307894), attrs: {}, confidence: 0.85,
          participants: [{ party_name: 'QXO', role: 'counterparty', side: 'bidder' }, { party_name: 'Mr. Covington', role: 'actor', side: 'target' }],
          why: '"Between March 31, 2026 and April 17, 2026, Messrs. Jacobs and Covington discussed on several occasions regarding the termination of discussions and the possibility of a transaction … Mr. Covington informed Mr. Jacobs that the TopBuild board would … consider a reasonable strategic transaction proposal from QXO" — engagement resumes after the March 28 termination (cycle 3).' },
      ],
    };
  },

  /* =============================== ENVESTNET =============================== */
  'envestnet-inc': (ctx) => {
    const FV = 'b636becb-d899-4cca-9a35-255fbef79993';
    const S = (cs, ce) => mk(ctx, FV, cs, ce);
    const t = ctx.filingText(ctx.slug, FV);
    const sentEnd = (from) => t.indexOf('.', t.indexOf('operating business', from)) + 1;
    const rev2020 = [173781, t.indexOf('\n', 173781) > 0 ? sentEnd(173781) : 174280];
    const rev2022 = [175083, t.indexOf('.', t.indexOf('potential sale of the Company', 175083)) + 1];
    return {
      updates: [
        { id: '6569677b', attrs_set: { process: 'divestiture', process_scope: 'divestiture', check_type: 'hard' },
          why: '"In connection with the D&A Business sale process, during the period from mid-February to early May 2024, the D&A Business Financial Advisor conducted broad outreach to potential strategic and financial counterparties (including to an affiliate of Bain…)" — the PARALLEL divestiture process. attrs.process is what the R7 track builder and the pre-registered Envestnet fixture key on (see PENDING-VOCAB: attributes.json registers process_scope, not process); both are written so the registry-correct key is present too.' },
        { id: '5a9fa930', attrs_set: { process: 'divestiture', process_scope: 'divestiture' },
          why: '"the Company received “round two” proposals from potential buyers to acquire the D&A Business" — divestiture process, not the sale of the Company' },
      ],
      participant_inserts: [
        { action: '896cb2ee', party_name: 'Bain', role: 'actor', side: 'bidder', why: '"Bain submitted a non-binding indicative proposal to the Board and members of Company senior management"' },
        { action: '896cb2ee', party_name: 'Board (Envestnet)', role: 'counterparty', side: 'target', why: 'same span: proposal addressed to the Board' },
        { action: 'fb73cc8f', party_name: 'Bain', role: 'actor', side: 'bidder', why: '"the Company entered into a mutual non-disclosure agreement with Bain"' },
        { action: 'fb73cc8f', party_name: 'the Company', role: 'actor', side: 'target', why: 'same span' },
        { action: '7c4b69de', party_name: 'Bain', role: 'actor', side: 'bidder', why: '"Bain and its advisors conducted due diligence on the Company … the parties explored such a transaction until"' },
        { action: '7c4b69de', party_name: 'the Company', role: 'counterparty', side: 'target', why: 'same span' },
        { action: '616a027f', party_name: 'Bain', role: 'counterparty', side: 'bidder', why: '"a second amendment to the January 2022 NDA to extend Bain’s standstill obligations"' },
        { action: 'f6e8930f', party_name: 'Bain', role: 'counterparty', side: 'bidder', why: '"a financial advisory firm representing the Company contacted representatives of Bain to gauge potential interest"' },
        { action: '6679c06e', party_name: 'Bain', role: 'actor', side: 'bidder', why: '"Bain and its advisors submitted a “final” proposal letter to acquire the Company"' },
        { action: 'a72f371e', party_name: 'Bain', role: 'actor', side: 'bidder', why: '"The June Bain Proposal was not contingent on the sale of the D&A Business"' },
        { action: 'cec381c2', party_name: 'Strategic Party A', role: 'actor', side: 'bidder', why: '"representatives of Strategic Party A contacted Mr. Fox and stated that Strategic Party A did not have the financing necessary to submit a final proposal"' },
        { action: '634359c7', party_name: 'Financial Sponsor A', role: 'counterparty', side: 'bidder', why: '"the Company entered into a mutual non-disclosure agreement with Financial Sponsor A"' },
        { action: 'caa1a988', party_name: 'Bain', role: 'counterparty', side: 'bidder', why: '"representatives of Morgan Stanley subsequently notified each of Bain, Strategic Party A and Financial Sponsor A that they should submit a revised proposal by May 20, 2024"' },
        { action: 'caa1a988', party_name: 'Strategic Party A', role: 'counterparty', side: 'bidder', why: 'same span' },
        { action: 'caa1a988', party_name: 'Financial Sponsor A', role: 'counterparty', side: 'bidder', why: 'same span' },
        { action: 'caa1a988', party_name: 'Morgan Stanley', role: 'actor', side: 'target', why: 'same span' },
      ],
      new_actions: [
        { key: 'envestnet.strategic-review-2020', action_type: 'strategic_review_initiated', fv: FV, cs: rev2020[0], ce: rev2020[1], ordinal: 0,
          occurred_on: null, date_kind: 'interval', date_lo: '2020-01-01', date_hi: '2020-12-31',
          verbatim_span: S(rev2020[0], rev2020[1]), context: win(rev2020[0], rev2020[1]), attrs: {}, confidence: 0.9,
          participants: [{ party_name: 'the Company', role: 'actor', side: 'target' }, { party_name: 'Board (Envestnet)', role: 'actor', side: 'target' }],
          why: '"In 2020, the Company undertook a strategic review which considered, among other alternatives, a potential divestiture of the Company’s data and analytics business …, a potential sale of the Company and a potential acquisition or combination with another operating business." Year-level date only — date_kind=interval, never guessed (Principle 4).' },
        { key: 'envestnet.strategic-review-2022', action_type: 'strategic_review_initiated', fv: FV, cs: rev2022[0], ce: rev2022[1], ordinal: 0,
          occurred_on: null, date_kind: 'interval', date_lo: '2022-01-01', date_hi: '2022-12-31',
          verbatim_span: S(rev2022[0], rev2022[1]), context: win(rev2022[0], rev2022[1]), attrs: {}, confidence: 0.9,
          participants: [{ party_name: 'the Company', role: 'actor', side: 'target' }],
          why: '"In 2022, the Company undertook another strategic review which considered, among other alternatives, a potential sale of the Company."' },
      ],
    };
  },

  /* ============================ REDFIN (F1 review) ========================= */
  'redfin-corporation': (ctx) => {
    const FV = 'a23c3bf2-5039-4866-a0c4-c2ba8ef7b1c9';
    const t = ctx.filingText(ctx.slug, FV);
    const needle = 'To assist the Redfin Board in exploring potential strategic alternatives, on December 12, 2024, the Redfin Board established the Strategic Matters Committee';
    const cs = t.indexOf(needle);
    if (cs < 0) return {};
    const ce = t.indexOf('.', cs + needle.length) + 1;
    return {
      new_actions: [
        { key: 'redfin.strategic-review', action_type: 'strategic_review_initiated', fv: FV, cs, ce, ordinal: 0,
          occurred_on: '2024-12-12', date_kind: 'stated', verbatim_span: mk(ctx, FV, cs, ce), context: win(cs, ce),
          attrs: {}, confidence: 0.9,
          participants: [{ party_name: 'Redfin Board', role: 'actor', side: 'target' }],
          why: '"To assist the Redfin Board in exploring potential strategic alternatives, on December 12, 2024, the Redfin Board established the Strategic Matters Committee…" — the F1 deliberate corporate step opening the process.' },
      ],
    };
  },
};
