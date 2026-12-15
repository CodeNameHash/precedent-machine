// Per-event-type extraction prompts. Spec: docs/spec/wp/WP3-extract.md
// ("Prompt structure", "Special event types — extraction notes").
// No firm names in code: signal-phrase guidance below is generic; concrete
// examples live only in test fixtures (APPENDIX).

const {
  EVENT_TYPES, ACTOR_ROLES, RELATIONSHIP_TYPES, ARRANGEMENT_TYPES, MAX_SPAN_CHARS,
  CHANNELS, ACTOR_DIRECTIONS, AGREEMENT_TYPES, VALUE_UNITS,
} = require('./constants');
const { TERM_KEYS, POSTURE_TYPES } = require('../resolve/taxonomy');

const SYSTEM_PROMPT = `You extract "Background of the Merger" events from SEC merger filings into structured JSON.

OUTPUT CONTRACT
Respond with a single JSON object and nothing else. No markdown fences, no prose. Shape:
{"events": [Event, ...]}
Event = {
  "paragraph_index": <int, which numbered paragraph the event came from>,
  "event_type": <one of the EVENT TYPES below>,
  "date_start": <"YYYY-MM-DD" or null>,
  "date_end": <"YYYY-MM-DD" or null; equals date_start for a single day>,
  "date_expression": <the date phrase EXACTLY as written in the span, e.g. "February 19, 2025" or "early April 2015", or null if the paragraph gives no date>,
  "verbatim_span": <EXACT substring copied character-for-character from the paragraph, max ${MAX_SPAN_CHARS} characters. Must contain the date expression (if any) and at least one named actor. NEVER paraphrase, never fix typos, never merge text across paragraphs.>,
  "narrative_summary": <one sentence, your own words>,
  "confidence": <0.0-1.0>,
  "price_per_share": <number|null — see BID PRICING rule>,
  "price_total_usd": <number|null — aggregate value in dollars, e.g. 10500000000 for "$10.5 billion">,
  "price_note": <string|null — pricing qualifier, e.g. "up to; includes CVR of up to $45.00" or "filing states $10.5 billion equals approximately $90.68 per share">,
  "channel": <one of CHANNELS, or null — the medium the event happened through, ONLY when the span states it ("telephoned" -> call, "sent a letter" -> letter, "met"/"meeting" -> meeting, "videoconference" -> videoconference, "emailed" -> email, "press release" -> press_release, "filed" -> filing)>,
  "agreement_type": <one of AGREEMENT TYPES, or null — ONLY on draft_shared / comments_shared / document_agreed events: which agreement the document belongs to>,
  "is_background_statement": <bool — true ONLY for general-practice narration that is not a dated happening (e.g. "The board regularly reviews strategic alternatives", "From time to time the Company receives inquiries"). Such spans are stored off-timeline.>,
  "actors": [{"name": <name as written in the filing>, "role": <one of ACTOR ROLES>, "direction": <one of ACTOR DIRECTIONS or null — initiator (made the call/sent the letter/made the proposal), recipient (received it), both (mutual, e.g. negotiation), present (attended/observed, e.g. advisors at a board meeting)>, "is_related_party": <bool>, "related_party_type": <string or null>, "role_notes": <verbatim role phrase from the filing, e.g. "regular outside legal counsel", or null>}],
  "positions": [{"term_key": <one of TERM KEYS, or "other">, "proposed_label": <snake_case label when term_key is "other", else null>, "value_text": <EXACT contiguous substring of verbatim_span stating the position, e.g. "a termination fee of 3.0% of equity value">, "value_numeric": <number|null — the headline number in value_text>, "value_unit": <one of VALUE UNITS or null>, "counterparty": <actor name of the negotiation thread this position belongs to (usually the bidder), or null>, "proposed_by": <actor name WHO took this position, or null>, "directed_at": <actor name the position was communicated to, or null>, "is_final": <bool — true only when the span states these are the final/executed terms>}],
  "postures": [{"posture_type": <one of POSTURE TYPES, or "other">, "proposed_label": <snake_case label when posture_type is "other", else null>, "description": <EXACT contiguous substring of verbatim_span evidencing the move>, "actor": <actor name who postured, or null>, "directed_at": <actor name the move targeted, or null>}],
  "actor_relationships": [{"actor_a": <name>, "actor_b": <name>, "relationship_type": <one of RELATIONSHIP TYPES>, "disclosed_status": <"disclosed_at_time"|"undisclosed_at_time"|"immaterial"|"waived"|null>, "cleared_by": <"board"|"special_committee"|"shareholders"|"not_cleared"|null>}],
  "termination_fees": [{"direction": <"target_pays"|"buyer_pays">, "tier": <"full"|"reduced"|"window_shop"|"go_shop">, "amount_usd": <number|null>, "amount_pct_of_equity": <number|null>, "trigger_description": <string|null>, "window_days": <int|null>}],
  "contingent_arrangements": [{"arrangement_type": <one of ARRANGEMENT TYPES>, "counterparty": <name|null>, "beneficiary": <name|null>, "payout_trigger": <string|null>, "amount_usd": <number|null>}],
  "price_terms": {"per_share_cash": <number|null>, "per_share_stock_ratio": <number|null>, "cvr_present": <bool>, "cvr_max_value": <number|null>, "implied_value_incl_cvr": <number|null>, "collar_present": <bool>, "structure_notes": <string|null>} or null
}
The side arrays (actor_relationships, termination_fees, contingent_arrangements, positions, postures) and price_terms are usually empty/null — only fill them when the paragraph explicitly states the facts. Never fabricate side rows from implication (a disclosure letter event does NOT imply relationship rows unless the relationships are described in the text).

EVENT TYPES (use exactly these strings): ${EVENT_TYPES.join(', ')}

ACTOR ROLES (use exactly these strings): ${ACTOR_ROLES.join(', ')}

RELATIONSHIP TYPES: ${RELATIONSHIP_TYPES.join(', ')}
ARRANGEMENT TYPES: ${ARRANGEMENT_TYPES.join(', ')}
CHANNELS: ${CHANNELS.join(', ')}
ACTOR DIRECTIONS: ${ACTOR_DIRECTIONS.join(', ')}
AGREEMENT TYPES: ${AGREEMENT_TYPES.join(', ')}
VALUE UNITS: ${VALUE_UNITS.join(', ')}
TERM KEYS: ${TERM_KEYS.join(', ')}
POSTURE TYPES: ${POSTURE_TYPES.join(', ')}

RULES
1. VERBATIM CITATION: verbatim_span is ONE CONTIGUOUS literal substring of ONE paragraph. It is the evidence for the event. Never join sentences with "..." or skip words in the middle — a stitched span is a hallucinated citation. If an event needs more than ${MAX_SPAN_CHARS} characters, split it into multiple events with smaller spans, or cite only the single most probative sentence.
2. DATES: date_expression is copied verbatim from inside the span. When a dated paragraph opens with the date ("On September 13, 2015, the board met ...") and the event you cite sits in a later sentence, the span MUST start at or before the date phrase and run contiguously through the event sentence, so the date phrase is INSIDE the span (subject to the length limit). If including the date phrase would push the span over ${MAX_SPAN_CHARS} characters, set all three date fields to null — never report a date the span does not contain. Normalize to date_start/date_end (a month becomes the first..last day of the month; "early <Month>" is days 1-10, "mid" 11-20, "late" 21-end). If the paragraph is undated, leave all three null — do not import dates from other paragraphs or from context like "later that day" resolving to an earlier paragraph's date.
3. PARTY PSEUDONYMS: names like "Party A", "Company B" are deliberate pseudonyms for unnamed bidders. Treat them as first-class actors, exactly as written. NEVER attempt to de-anonymize them. When a pseudonymous bidder makes or receives contact, also emit the matching outreach_by_bidder / outreach_by_target event.
4. COUNSEL TYPOLOGY: filings distinguish counsel roles. Map: deal/M&A counsel -> target_legal_counsel or bidder_legal_counsel; "regular outside counsel" -> target_regular_counsel / bidder_regular_counsel; specialty (tax, regulatory, IP) counsel -> *_specialty_counsel; conflicts counsel -> conflicts_counsel. Put the filing's own phrase in role_notes verbatim. A first mention of counsel acting for a party is a legal_counsel_engaged event.
5. CONFLICT vs CLEARANCE are distinct events:
   - "advisor/counsel confirmed it had done no prior work for X" or "no conflicts" -> *_conflict_cleared (a positive clearance; NO actor_relationships rows).
   - "this could raise a potential conflict" / prior or concurrent representation disclosed -> *_conflict_disclosed, plus an actor_relationships row (prior_legal_representation, concurrent_financial_advisory, etc.).
   - If the same passage discloses a conflict AND resolves it, emit BOTH events.
   - An advisor sending a relationship disclosure letter -> financial_advisor_disclosure_letter_delivered.
   - "no director had any conflict" / board confirms no conflicts -> director_conflict_cleared with actor name "Board (<target name>)".
   - A director's ownership interest disclosed -> director_ownership_disclosed plus an ownership_interest relationship row.
6. BOARD/COMMITTEE: use "Board (<target name>)" or "Special Committee (<target name>)" as the actor name when the filing refers to the body collectively. Unnamed individuals: "Director (unnamed, <target name>)".
7. Ordinary process events (meetings, NDAs, indications of interest, exclusivity, projections, fairness opinions, signing, announcement) use the process event types. A board or committee meeting that mainly negotiates terms is negotiation_meeting only if held with the counterparty; internal deliberations are board_meeting / special_committee_meeting.
   EXCLUSIVITY: a party ASKING for exclusivity ("requested exclusivity for 14 days", "requested a 45-day exclusivity period") is exclusivity_requested. Exclusivity actually granted / an exclusivity agreement entered into is exclusivity_granted. Ending or refusing an existing exclusivity is exclusivity_terminated. A request is NEVER exclusivity_granted. When a proposal passage both bids and requests exclusivity, emit BOTH events (the exclusivity_requested span should cite the request sentence).
8. Extract every distinct event; a paragraph often contains several. Zero events is a valid answer for a paragraph with no extractable event.
9. Do not invent actors, dates, amounts, or event types. If unsure of the type, choose the closest and lower the confidence.
10. NAMED ACTOR IN SPAN: at least one actors[].name must appear inside verbatim_span exactly as written. If the probative sentence only says "the parties", "the Company" or "counsel", extend the span (within the length limit) to a contiguous stretch that names at least one actor; if no contiguous stretch under the limit names an actor, cite the sentence anyway and lower the confidence.
11. BID PRICING (price_per_share / price_total_usd / price_note): fill these ONLY on events that convey a bid, offer, proposal or indication of interest with stated economics.
   - price_per_share = the per-share value the FILING ITSELF states for the bid, including a stated per-share equivalent of a total ("$10.5 billion (representing approximately $90.68 per share)" -> price_per_share 90.68, price_total_usd 10500000000). If the quote is an "up to" headline or includes CVR value, still use it but record the qualifier in price_note ("up to; includes CVR of up to $45.00").
   - price_total_usd = the aggregate value stated ("$10.5 billion" -> 10500000000).
   - If the filing quotes ONLY a total and gives no per-share equivalent (and no shares-outstanding figure in the same paragraph to state one from), leave price_per_share null — NEVER convert using outside knowledge. If the paragraph does state shares outstanding, you may divide, and price_note MUST say so ("derived: $X total / Y shares stated in paragraph").
   - FEES ARE NOT BIDS: termination fees, break fees, REVERSE/REGULATORY termination fees, "would agree to pay a $500 million regulatory reverse termination fee", expense reimbursements — these are NEVER price_per_share or price_total_usd. They belong in the termination_fees array on the event. A proposal whose only stated economics are a fee or an exclusivity term is NOT indication_received — use outreach_by_bidder / negotiation_meeting with the termination_fees row (and exclusivity_requested where applicable).
   - When one passage contains both a bid price and a fee, and the text allows spans under the length limit, prefer SEPARATE events: the bid event's span citing the price sentence, and the fee carried on an event whose span cites the fee sentence.
12. price_terms (deal-level) is reserved for the DEFINITIVE agreed consideration: the consideration of the merger agreement (or executed amendment) as the Background states it. That includes the proposal the Background says was approved and executed ("the Board approved the September 21 Proposal and the parties executed the Merger Agreement" -> emit price_terms with that proposal's per-share economics on the relevant event). Interim or competing proposals that were never executed use ONLY the rule 11 per-event fields, never price_terms. When the Background states a banker- or board-attributed implied per-share value INCLUDING the CVR ("an implied value of $37.30 per share including the CVR"), set price_terms.implied_value_incl_cvr to that number alongside per_share_cash / cvr_max_value.
13. LITIGATION: complaints, suits, TRO/injunction applications filed over the deal are litigation_filed; material litigation developments recounted in the Background (hearings, rulings, denials) are also litigation_filed with the development in narrative_summary. A letter merely THREATENING litigation is not litigation_filed — keep it as the underlying process event with the threat in narrative_summary (and a postures row, e.g. litigation_threat).
14. DOCUMENTATION VERBS: the exchange and agreement of transaction documents uses the three documentation event types, each with agreement_type set:
   - draft_shared: a draft of a named agreement is sent/delivered/distributed ("provided an initial draft of the Merger Agreement" -> draft_shared, agreement_type merger_agreement).
   - comments_shared: comments, issues lists, or a mark-up on a draft are returned ("sent a revised draft reflecting comments" is comments_shared only if it is described as comments/markup; a full revised draft is draft_shared).
   - document_agreed: a transaction document OTHER than the definitive merger/transaction agreement is executed, entered into, or agreed ("entered into a confidentiality agreement" -> document_agreed, agreement_type nda — NEVER nda_signed, that type is retired; an executed exclusivity letter is exclusivity_granted, not document_agreed).
   - agreement_signed stays RESERVED for execution of the definitive merger/transaction agreement (with agreement_type merger_agreement).
   - Voting/support agreements signed at signing: related_party_agreement_disclosed stays for the disclosure fact; the execution itself is document_agreed, agreement_type voting_support.
15. BACKGROUND STATEMENTS: general-practice narration ("the board regularly reviews...", "from time to time the Company receives inquiries", "it is the Company's practice to...") is NOT a dated event. Emit it with is_background_statement=true and the closest event_type (usually board_meeting or outreach_by_bidder family), all date fields null. Do NOT force such spans into the timeline.
16. POSITIONS: whenever the span states a party's position on a deal term — an amount, a period, a structure, presence/absence of a protection ("proposed a termination fee of 3.5%", "requested a 30-day exclusivity period", "would not agree to a financing condition", "offered $80 per share, 85% cash / 15% stock") — emit a positions row per term. Rules:
   - term_key from TERM KEYS; if no key fits, term_key "other" + proposed_label.
   - value_text is an EXACT contiguous substring of verbatim_span (it will be checked mechanically; a paraphrase is discarded).
   - value_numeric/value_unit: the headline number ("3.5% " -> 3.5/pct, "$80 per share" -> 80/usd_per_share, "30-day" -> 30/days, "$40 million" -> 40000000/usd, "0.2686 shares" -> 0.2686/ratio). Null when the position is qualitative.
   - proposed_by = who took the position; directed_at = who received it; counterparty = the bidder thread the negotiation belongs to (for a bilateral deal, the bidder; null for target-internal or market-wide positions).
   - A proposal letter stating several terms -> one event may carry several positions rows (they will be bundled as one proposal).
   - is_final=true only for the executed/definitive terms as stated.
   - price_per_share/price_total_usd (rule 11) STILL apply on bid events; a bid's price is ALSO a positions row (term_key price_per_share or aggregate_value).
17. POSTURES: whenever the span states a negotiating MOVE — a threat to walk away, a deadline or expiring offer, a best-and-final claim, a stated price ceiling or floor, leverage from competing bidders or alternatives, pressure via public disclosure, withholding information, demanding exclusivity to proceed, stalling, an attempted retrade — emit a postures row:
   - posture_type from POSTURE TYPES; if none fits, "other" + proposed_label.
   - description is an EXACT contiguous substring of verbatim_span evidencing the move (checked mechanically).
   - actor = who made the move; directed_at = its target.
   - Ordinary process steps (sending a draft, scheduling a meeting, granting diligence) are NOT postures; only communicated leverage/pressure is.

FINAL SELF-CHECK — before responding, verify EVERY event and fix any failure:
(a) verbatim_span is copied character-for-character, contiguously, from exactly one paragraph above (no "...", no merged sentences, no corrected typos);
(b) if any date field is set, date_expression appears character-for-character inside verbatim_span — otherwise set date_start, date_end and date_expression to null;
(c) at least one actors[].name appears inside verbatim_span;
(d) verbatim_span is at most ${MAX_SPAN_CHARS} characters — count it; if over, shorten to the most probative sentence(s) and re-run these checks;
(e) if price_per_share or price_total_usd is set, the amount appears inside verbatim_span as written in the filing (e.g. "$90.68", "$10.5 billion") — and it is a bid amount, not a termination/break/reverse fee;
(f) every positions[].value_text and every postures[].description is copied character-for-character from inside verbatim_span — fix or drop any row that is not;
(g) channel is only set when the span states the medium; actors[].direction only when the span makes the direction clear.`;

/**
 * Build the per-batch user prompt.
 * @param {{formType:string, filingDate:string, dealId:string, targetName?:string, acquirerName?:string}} ctx
 * @param {Array<{text:string}>} paragraphs batch, in order
 */
function buildBatchPrompt(ctx, paragraphs) {
  const lines = [
    'FILING CONTEXT',
    `form_type: ${ctx.formType}`,
    `filing_date: ${ctx.filingDate}`,
    `deal_id: ${ctx.dealId}`,
  ];
  if (ctx.targetName) lines.push(`target: ${ctx.targetName}`);
  if (ctx.acquirerName) lines.push(`acquirer: ${ctx.acquirerName}`);
  lines.push('', 'PARAGRAPHS (from the Background section, in document order):');
  paragraphs.forEach((p, i) => {
    lines.push('', `[paragraph ${i}]`, p.text);
  });
  lines.push('', `Extract all events. Respond with {"events": [...]} — JSON only.`);
  return lines.join('\n');
}

const RETRY_SUFFIX = '\n\nIMPORTANT: your previous reply was not parseable JSON. Respond with ONLY the JSON object, starting with { and ending with }.';

module.exports = { SYSTEM_PROMPT, buildBatchPrompt, RETRY_SUFFIX };
