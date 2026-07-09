// WP10 unit tests: parser paths, coverage matrix semantics, sequence
// checks, ambiguity flags, privilege classifier (incl. the spec's verify
// bullets), storyline preview dry-run, comparators evidence gate, docx
// container validity.

const test = require('node:test');
const assert = require('node:assert');
const { parseStructured, parseHeuristic, extractDate, guessEventType } = require('../lib/review/parse');
const { selectCohort, buildNorms } = require('../lib/review/norms');
const { coverageMatrix } = require('../lib/review/coverage');
const { sequenceIssues } = require('../lib/review/sequence');
const { ambiguityFlags } = require('../lib/review/ambiguity');
const { privilegeScan, classifyLine } = require('../lib/review/privilege');
const { storylinePreview, draftToRuleContext } = require('../lib/review/preview');
const { corpusComparators } = require('../lib/review/comparators');
const { reviewMarkdownToDocx } = require('../lib/review/docx');
const { loadRulePack } = require('../lib/rules/loader');

function item(over = {}) {
  return { line: 1, date: '2024-01-10', event_type: 'board_meeting', actors: [{ name: 'Board', role: 'director' }], text: 'The board met.', ...over };
}

function ctx(dealId, sector, events) {
  return {
    deal: { deal_id: dealId, target: `T-${dealId}`, acquirer: `A-${dealId}`, sector, announce_date: '2024-06-01' },
    events: events.map((e, i) => ({
      id: `${dealId}-e${i}`,
      deal_id: dealId,
      event_type: e.type,
      date_start: e.date || null,
      verbatim_span: e.span || `span of ${e.type} number ${i} with enough length to be quotable in a review.`,
      char_start: i * 100,
      char_end: i * 100 + 80,
      filing_version_id: `fv-${dealId}`,
      hallucination_check_passed: e.unverified ? false : true,
    })),
  };
}

// --- parse ------------------------------------------------------------------

test('parseStructured: accepts arrays and JSON strings, normalizes bad enums', () => {
  const parsed = parseStructured(
    JSON.stringify([
      { line: 3, date: '2024-05-01', event_type: 'nda_signed', actors: [{ name: 'X', role: 'not_a_role' }], text: 'NDA signed.' },
      { date: 'May 1', event_type: 'bogus_type', text: 'Something happened.' },
    ])
  );
  assert.strictEqual(parsed.mode, 'structured');
  assert.strictEqual(parsed.items[0].line, 3);
  assert.strictEqual(parsed.items[0].actors[0].role, 'other');
  assert.strictEqual(parsed.items[1].date, null);
  assert.strictEqual(parsed.items[1].event_type, null);
});

test('parseStructured: rejects non-draft input', () => {
  assert.strictEqual(parseStructured('just prose, not JSON'), null);
  assert.strictEqual(parseStructured([{ noText: true }]), null);
});

test('extractDate handles ISO, long-form, and month-year dates', () => {
  assert.strictEqual(extractDate('On March 12, 2015, the board met.'), '2015-03-12');
  assert.strictEqual(extractDate('2015-03-12 — board meeting'), '2015-03-12');
  assert.strictEqual(extractDate('In early March 2015 the parties spoke.'), '2015-03-01');
  assert.strictEqual(extractDate('The parties spoke at some point.'), null);
});

test('parseHeuristic: dates, keyword typing, deal-fact actors', () => {
  const { mode, items } = parseHeuristic(
    'On March 12, 2015, Kraft and Heinz executed a mutual confidentiality agreement.\n\nOn April 1, 2015, the Kraft board met to review the proposal.',
    { target: 'Kraft Foods Group, Inc.', acquirer: 'H.J. Heinz Holding Corporation' }
  );
  assert.strictEqual(mode, 'heuristic');
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].event_type, 'nda_signed');
  assert.strictEqual(items[0].date, '2015-03-12');
  assert.ok(items[0].actors.some((a) => a.role === 'target'));
  assert.strictEqual(items[1].event_type, 'board_meeting');
});

test('guessEventType: specific beats generic', () => {
  assert.strictEqual(guessEventType('The parties signed the definitive merger agreement.'), 'agreement_signed');
  assert.strictEqual(guessEventType('Representatives met to negotiate price.'), 'negotiation_meeting');
});

// --- norms + coverage -------------------------------------------------------

const CORPUS = [
  ctx('d1', 'Biopharma', [
    { type: 'nda_signed', date: '2024-01-01' },
    { type: 'indication_received', date: '2024-01-10' },
    { type: 'board_meeting', date: '2024-01-12' },
    { type: 'agreement_signed', date: '2024-02-01' },
  ]),
  ctx('d2', 'Biopharma', [
    { type: 'nda_signed', date: '2024-02-01' },
    { type: 'indication_received', date: '2024-02-10' },
    { type: 'board_meeting', date: '2024-02-12' },
    { type: 'agreement_signed', date: '2024-03-01' },
  ]),
  ctx('d3', 'Biopharma', [
    { type: 'nda_signed', date: '2024-03-01' },
    { type: 'indication_received', date: '2024-03-05' },
    { type: 'board_meeting', date: '2024-03-06' },
    { type: 'special_committee_formed', date: '2024-03-07' },
    { type: 'agreement_signed', date: '2024-04-01' },
  ]),
  ctx('d4', 'Technology', [{ type: 'nda_signed', date: '2024-01-01' }]),
];

test('selectCohort: sector stratum when n>=3, excludes the deal under review', () => {
  const cohort = selectCohort(CORPUS, { deal_id: 'd9', sector: 'Biopharma' });
  assert.strictEqual(cohort.dimension, 'sector');
  assert.strictEqual(cohort.n, 3);
  const fallback = selectCohort(CORPUS, { deal_id: 'd4', sector: 'Technology' });
  assert.strictEqual(fallback.dimension, 'all');
  assert.ok(!fallback.ctxs.some((c) => c.deal.deal_id === 'd4'));
});

test('coverage: yes / partial / missing-gap / rare rows with notes', () => {
  const norms = buildNorms(selectCohort(CORPUS, { sector: 'Biopharma' }).ctxs);
  const items = [
    item({ line: 1, event_type: 'nda_signed', date: '2024-05-01' }),
    item({ line: 2, event_type: 'indication_received', date: null }),
  ];
  const { rows } = coverageMatrix(items, norms);
  const byType = Object.fromEntries(rows.map((r) => [r.event_type, r]));
  assert.strictEqual(byType.nda_signed.in_draft, 'yes');
  assert.strictEqual(byType.indication_received.in_draft, 'partial');
  assert.match(byType.indication_received.note, /undated/);
  assert.strictEqual(byType.agreement_signed.in_draft, 'no');
  assert.match(byType.agreement_signed.note, /Missing; present in 100%/);
  assert.match(byType.special_committee_formed.note, /Rare for this cohort; not a gap/);
});

// --- sequence ----------------------------------------------------------------

test('date inversion detection is deterministic and line-accurate', () => {
  const norms = { motifs: [], negotiation_median: 0, presence: new Map(), n: 0 };
  const items = [
    item({ line: 1, date: '2024-01-01' }),
    item({ line: 2, date: '2024-01-15' }),
    item({ line: 3, date: '2024-01-10' }), // inverted vs line 2
    item({ line: 4, date: '2024-01-20' }),
    item({ line: 5, date: null }), // undated lines never flag
  ];
  const { issues } = sequenceIssues(items, norms);
  const inv = issues.filter((i) => i.type === 'date_inversion');
  assert.strictEqual(inv.length, 1);
  assert.strictEqual(inv[0].line, 3);
  assert.strictEqual(inv[0].prior_line, 2);
  assert.match(inv[0].message, /Line 3 \(2024-01-10\) comes before line 2 \(2024-01-15\)/);
});

test('motif order deviation flags only when all types are present out of order', () => {
  const norms = {
    motifs: [
      { pattern: ['nda_signed', 'indication_received'], support: 0.9 },
      { pattern: ['nda_signed', 'agreement_signed'], support: 0.9 },
      { pattern: ['nda_signed', 'fairness_opinion_delivered'], support: 0.4 }, // below floor
    ],
    negotiation_median: 0,
  };
  const items = [
    item({ line: 1, event_type: 'indication_received' }),
    item({ line: 2, event_type: 'nda_signed' }), // NDA after indication: deviation
  ];
  const { issues } = sequenceIssues(items, norms);
  const dev = issues.filter((i) => i.type === 'order_deviation');
  assert.strictEqual(dev.length, 1);
  assert.deepStrictEqual(dev[0].pattern, ['nda_signed', 'indication_received']);
});

test('compression: indication -> signing with too few negotiation events', () => {
  const norms = { motifs: [], negotiation_median: 4 };
  const items = [
    item({ line: 1, event_type: 'indication_received', date: '2024-01-01' }),
    item({ line: 2, event_type: 'agreement_signed', date: '2024-01-20' }),
  ];
  const { issues } = sequenceIssues(items, norms);
  const comp = issues.filter((i) => i.type === 'compression');
  assert.strictEqual(comp.length, 1);
  assert.match(comp[0].message, /cohort median is 4/);
});

// --- ambiguity ----------------------------------------------------------------

test('ambiguity: missing date/actor, vague phrasing, collapsed actors', () => {
  const items = [
    item({ line: 1, date: null, actors: [], text: 'At some point the parties spoke.' }),
    item({ line: 2, text: 'Representatives of the financial advisor conveyed the proposal.' }),
  ];
  const { flags } = ambiguityFlags(items);
  const types = flags.map((f) => `${f.line}:${f.type}`);
  assert.ok(types.includes('1:missing_date'));
  assert.ok(types.includes('1:missing_actor'));
  assert.ok(types.includes('1:vague_phrasing'));
  assert.ok(types.includes('2:collapsed_actors'));
});

test('ambiguity: pseudonyms are undefined until introduced in quotes', () => {
  const undefinedItems = [item({ line: 1, text: 'Party B raised its offer.' })];
  assert.strictEqual(ambiguityFlags(undefinedItems).flags.filter((f) => f.type === 'undefined_party').length, 1);

  const definedItems = [
    item({ line: 1, text: 'A strategic acquirer ("Party B") submitted an indication.' }),
    item({ line: 2, text: 'Party B raised its offer.' }),
  ];
  assert.strictEqual(ambiguityFlags(definedItems).flags.filter((f) => f.type === 'undefined_party').length, 0);

  const referred = [
    item({ line: 1, text: 'A sponsor, referred to herein as Company D, made contact.' }),
    item({ line: 2, text: 'Company D raised its offer.' }),
  ];
  assert.strictEqual(ambiguityFlags(referred).flags.filter((f) => f.type === 'undefined_party').length, 0);
});

// --- privilege -----------------------------------------------------------------

test('privilege: WP10 verify bullet — "our counsel advised us not to disclose X" is RED with rewrite', () => {
  const { lines } = privilegeScan([item({ line: 1, text: 'Our counsel advised us not to disclose the Company B discussions.' })]);
  assert.strictEqual(lines[0].level, 'RED');
  assert.ok(lines[0].rewrite.length > 10);
});

test('privilege: explicit markers and quoted counsel communications are RED', () => {
  for (const text of [
    'This section is protected by the attorney-client privilege.',
    'The memo was marked attorney work product.',
    'Counsel warned that the go-shop was unusually short.',
    'Outside counsel stated that "the standstill should never be waived."',
  ]) {
    assert.strictEqual(classifyLine(text).level, 'RED', text);
  }
  // A quote attributed to a law firm is recognized by actor ROLE, not by
  // firm name (names never live in code).
  const byRole = classifyLine('The firm stated that "the standstill should never be waived."', { counselActor: true });
  assert.strictEqual(byRole.level, 'RED');
});

test('privilege: bare counsel mentions are YELLOW, process facts are GREEN', () => {
  assert.strictEqual(classifyLine('The board met with outside counsel to review the agreement.').level, 'YELLOW');
  assert.strictEqual(classifyLine('The board approved the merger agreement on March 24, 2015.').level, 'GREEN');
});

// --- storyline preview -----------------------------------------------------------

test('storyline preview: exclusivity ultimatum in a draft fires the WP4 rule with line pointers', () => {
  const rules = loadRulePack();
  const items = [
    item({
      line: 41,
      event_type: 'negotiation_meeting',
      date: '2024-03-01',
      actors: [{ name: 'Acquirer Co.', role: 'bidder' }],
      text: 'The bidder stated this was its best and final offer unless Target agreed to exclusivity by 5pm.',
    }),
  ];
  const { fires } = storylinePreview(items, { target: 'Target Co.', acquirer: 'Acquirer Co.' }, rules, {
    exclusivity_ultimatum: [{ deal_id: 'x', target: 'Dyax Corp.', acquirer: 'Shire plc' }],
  });
  const ult = fires.find((f) => f.rule_name === 'exclusivity_ultimatum');
  assert.ok(ult, 'exclusivity_ultimatum fires');
  assert.deepStrictEqual(ult.lines, [41]);
  assert.strictEqual(ult.corpus_deals[0].target, 'Dyax Corp.');
});

test('draftToRuleContext: draft lines become verified cited events', () => {
  const ctx1 = draftToRuleContext([item({ line: 7 })], { target: 'T', acquirer: 'A' });
  assert.strictEqual(ctx1.events[0].id, 'draft-L7');
  assert.strictEqual(ctx1.events[0].hallucination_check_passed, true);
  assert.strictEqual(ctx1.termination_fees.length, 0);
});

// --- comparators ------------------------------------------------------------------

test('comparators: cohort-preferred, never the deal under review, rare types say so', () => {
  const corpusEvents = CORPUS.flatMap((c) => c.events);
  const dealsById = new Map(CORPUS.map((c) => [c.deal.deal_id, c.deal]));
  const items = [
    item({ line: 1, event_type: 'nda_signed' }),
    item({ line: 2, event_type: 'litigation_filed' }),
  ];
  const { byType } = corpusComparators(items, { events: corpusEvents, dealsById }, {
    cohortDealIds: new Set(['d2', 'd3']),
    excludeDealId: 'd1',
    totalDeals: 4,
  });
  const nda = byType.find((t) => t.event_type === 'nda_signed');
  assert.ok(nda.available);
  assert.ok(nda.comparators.length >= 1 && nda.comparators.length <= 2);
  assert.ok(nda.comparators.every((c) => c.deal_id !== 'd1'));
  assert.ok(nda.comparators.every((c) => c.filing_version_id && c.verbatim_span));
  const lit = byType.find((t) => t.event_type === 'litigation_filed');
  assert.strictEqual(lit.available, false);
  assert.match(lit.note, /No corpus comparator available for litigation_filed \(present in 0\/4 deals\)/);
});

// --- docx ---------------------------------------------------------------------------

test('docx export: valid zip container with document.xml and watermark first', () => {
  const buf = reviewMarkdownToDocx('# Review\n\n> a quote\n\nplain line', 'DRAFT — ATTORNEY WORK PRODUCT');
  assert.strictEqual(buf.readUInt32LE(0), 0x04034b50, 'zip local header signature');
  const text = buf.toString('latin1');
  assert.ok(text.includes('word/document.xml'));
  assert.ok(text.includes('[Content_Types].xml'));
  const xml = buf.toString('utf8');
  assert.ok(xml.indexOf('ATTORNEY WORK PRODUCT') < xml.indexOf('Review'), 'watermark paragraph leads');
  assert.strictEqual(buf.readUInt32LE(buf.length - 22), 0x06054b50, 'end-of-central-directory record');
});
