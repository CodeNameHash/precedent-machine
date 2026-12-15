// R2 canonicalization unit tests (DATA-MODEL-V2.md §4.2 R2). No DB, no LLM.
const test = require('node:test');
const assert = require('node:assert');
const { resolveOccurrences, detectRetrospection } = require('../lib/resolve/occurrences');

const FV = 'fv-1';
let nextId = 0;
function mention(over) {
  nextId += 1;
  return {
    id: `m-${nextId}`,
    filing_version_id: FV,
    filing_seq: 0,
    char_start: over.char_start,
    char_end: over.char_start + (over.verbatim_span || 'x').length,
    event_type: 'negotiation_meeting',
    date_start: null,
    date_end: null,
    date_expression: null,
    verbatim_span: 'x',
    hallucination_check_passed: true,
    unverified_reason: null,
    actors: [{ actor_id: 'a-board', role: 'target', name: 'Board' }],
    ...over,
  };
}

const PARAS = [...Array(20)].map((_, i) => ({
  filing_version_id: FV,
  para_index: i,
  char_start: i * 200,
  char_end: (i + 1) * 200,
}));

test('R2 step 2: pluperfect + "previously" cues detect retrospection on undated mentions', () => {
  const retro = mention({
    char_start: 0,
    verbatim_span:
      'The board noted that Party A had previously submitted an indication of interest and had been granted access to the data room.',
  });
  assert.strictEqual(detectRetrospection(retro, '2024-05-01').isRetro, true);
  const narration = mention({
    char_start: 0,
    verbatim_span: 'Representatives of the parties negotiated the terms of the merger agreement.',
  });
  assert.strictEqual(detectRetrospection(narration, '2024-05-01').isRetro, false);
});

test('R2 step 2: date regression marks a dated mention retrospective', () => {
  const m = mention({
    char_start: 0,
    date_start: '2024-01-05',
    date_end: '2024-01-05',
    verbatim_span: 'On January 5, 2024, the parties had entered into a confidentiality agreement.',
  });
  const det = detectRetrospection(m, '2024-04-01');
  assert.strictEqual(det.isRetro, true);
  assert.ok(det.cues.includes('date_regression'));
});

test('R2 step 3: dated recap folds into the matching occurrence as a reference', () => {
  const original = mention({
    char_start: 0,
    event_type: 'indication_received',
    date_start: '2024-04-10',
    date_end: '2024-04-10',
    verbatim_span: 'On April 10, 2024, Party A submitted an indication of interest of $50.00 per share.',
    actors: [{ actor_id: 'a-pa', role: 'bidder', name: 'Party A' }],
  });
  const later = mention({
    char_start: 400,
    event_type: 'board_meeting',
    date_start: '2024-05-01',
    date_end: '2024-05-01',
    verbatim_span: 'On May 1, 2024, the board met to discuss the process with its advisors.',
  });
  const recap = mention({
    char_start: 800,
    event_type: 'indication_received',
    date_start: '2024-04-10',
    date_end: '2024-04-10',
    verbatim_span:
      'The board reviewed the April 10, 2024 proposal that Party A had submitted at $50.00 per share.',
    actors: [{ actor_id: 'a-pa', role: 'bidder', name: 'Party A' }],
  });
  const res = resolveOccurrences({ mentions: [original, later, recap], paragraphs: PARAS });
  const ref = res.references.find((r) => r.mention_id === recap.id);
  assert.ok(ref, 'recap should be a reference, not a new occurrence');
  const target = res.occurrences.find((o) => o.key === ref.occurrence_key);
  assert.strictEqual(target.primary_mention.id, original.id);
  assert.strictEqual(ref.matched_by, 'deterministic');
  assert.ok(!res.occurrences.some((o) => o.primary_mention.id === recap.id));
});

test('R2 step 4: unmatched retro WITH its own date becomes stated_retrospectively occurrence', () => {
  const anchor = mention({
    char_start: 0,
    event_type: 'board_meeting',
    date_start: '2024-05-01',
    date_end: '2024-05-01',
    verbatim_span: 'On May 1, 2024, the board met.',
  });
  const backstory = mention({
    char_start: 400,
    event_type: 'nda_signed',
    date_start: '2023-11-20',
    date_end: '2023-11-20',
    verbatim_span:
      'The parties had entered into a confidentiality agreement on November 20, 2023 in connection with a prior process involving the Board.',
  });
  const res = resolveOccurrences({ mentions: [anchor, backstory], paragraphs: PARAS });
  const occ = res.occurrences.find((o) => o.primary_mention.id === backstory.id);
  assert.ok(occ, 'legitimately learned history becomes its own occurrence');
  assert.strictEqual(occ.date_kind, 'stated');
  assert.strictEqual(occ.date_start, '2023-11-20');
  assert.strictEqual(occ.resolution.method, 'stated_retrospectively');
});

test('R2 step 4: unmatched UNDATED retro is flagged retrospective_unmatched, never guessed', () => {
  const anchor = mention({
    char_start: 0,
    event_type: 'board_meeting',
    date_start: '2024-05-01',
    date_end: '2024-05-01',
    verbatim_span: 'On May 1, 2024, the board met.',
  });
  const orphan = mention({
    char_start: 400,
    event_type: 'exclusivity_granted',
    verbatim_span:
      'The board noted that the Company had previously granted exclusivity to another party in an unrelated process.',
    actors: [{ actor_id: 'a-x', role: 'target', name: 'Board' }],
  });
  const res = resolveOccurrences({ mentions: [anchor, orphan], paragraphs: PARAS });
  const occ = res.occurrences.find((o) => o.primary_mention.id === orphan.id);
  assert.strictEqual(occ.date_kind, 'unresolved');
  const flag = res.flags.find((f) => f.flag === 'retrospective_unmatched');
  assert.ok(flag);
  assert.strictEqual(flag.occurrence_key, occ.key);
  assert.strictEqual(flag.mention_id, orphan.id);
});

test('R2 step 5: same-filing duplicate (type + date + actors) folds as duplicate reference', () => {
  const summary = mention({
    char_start: 0,
    event_type: 'agreement_signed',
    date_start: '2024-06-15',
    date_end: '2024-06-15',
    verbatim_span: 'On June 15, 2024, the Company and Parent executed the merger agreement.',
    actors: [
      { actor_id: 'a-t', role: 'target', name: 'Company' },
      { actor_id: 'a-b', role: 'bidder', name: 'Parent' },
    ],
  });
  const body = mention({
    char_start: 2000,
    event_type: 'agreement_signed',
    date_start: '2024-06-15',
    date_end: '2024-06-15',
    verbatim_span:
      'Following final approvals, on June 15, 2024, the Company and Parent executed and delivered the merger agreement.',
    actors: [
      { actor_id: 'a-t', role: 'target', name: 'Company' },
      { actor_id: 'a-b', role: 'bidder', name: 'Parent' },
    ],
  });
  const res = resolveOccurrences({ mentions: [summary, body], paragraphs: PARAS });
  assert.strictEqual(res.occurrences.filter((o) => o.event_type === 'agreement_signed').length, 1);
  const ref = res.references.find((r) => r.mention_id === body.id);
  assert.strictEqual(ref.reference_kind, 'duplicate');
});

test('invariant §5.3: references never remove mentions from the occurrence graph inputs', () => {
  // Every input mention is either a primary mention or a reference — none vanish.
  const a = mention({
    char_start: 0,
    event_type: 'board_meeting',
    date_start: '2024-05-01',
    date_end: '2024-05-01',
    verbatim_span: 'On May 1, 2024, the board met.',
  });
  const b = mention({
    char_start: 400,
    verbatim_span: 'The board had previously discussed these matters at its May 1, 2024 meeting.',
    event_type: 'board_meeting',
  });
  const res = resolveOccurrences({ mentions: [a, b], paragraphs: PARAS });
  const covered = new Set([
    ...res.occurrences.map((o) => o.primary_mention.id),
    ...res.references.map((r) => r.mention_id),
  ]);
  assert.ok(covered.has(a.id) && covered.has(b.id));
});
