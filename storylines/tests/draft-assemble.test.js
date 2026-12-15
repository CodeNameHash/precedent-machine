const test = require('node:test');
const assert = require('node:assert');
const { assembleDocument, WATERMARK } = require('../lib/draft/assemble');
const { runCitationGuard } = require('../lib/draft/provenance');

function build() {
  const byLine = new Map([
    [1, { text: 'September 10, 2015 — Shire called Dyax with an unsolicited $33.50 per share proposal.' }],
  ]);
  const draft = {
    paragraphs: [
      {
        sentences: [
          { text: 'On September 10, 2015, Shire called Dyax with an unsolicited $33.50 per share proposal.', cites: [1] },
          { text: 'The proposal valued the company generously.', cites: [] },
        ],
      },
    ],
    omissions: [],
  };
  const guard = runCitationGuard({ draft, byLine, flaggedSet: new Set(), dealFacts: { target: 'Dyax Corp.', bidder: 'Shire plc' } });
  return assembleDocument({
    dealFacts: { target: 'Dyax Corp.', bidder: 'Shire plc' },
    draft,
    guard,
    gapReport: {
      cohort_key: 'all_deals', cohort_n: 12, attempted_cohorts: ['sector:Biopharma'], presence_threshold: 0.5,
      gaps: [{ event_type: 'nda_signed', missing_element: 'NDA signed', presence_rate: 0.92, corpus_frequency: 'present in 11 of 12 corpus deals', suggested_question: 'When was the NDA executed?', example: { deal: 'A / B', filing_version_id: 'fv-1', char_start: 1, char_end: 50, verbatim: 'entered into a confidentiality agreement' }, conditional: false, condition_note: null }],
    },
    omissions: [{ line_no: 6, text: 'Retention discussed.', reason: 'Interests of D&O.', needs_review: false, source: 'rule' }],
    flaggedLines: [{ line_no: 9, text: 'Counsel advised rejection.', matches: ['attorney advice content'] }],
    rejectedItems: [],
    meta: { generatedAt: '2026-07-09T00:00:00Z', model: 'test/model', normsVersion: 'v-test' },
  });
}

test('document carries watermark and all four zones plus the privilege box', () => {
  const doc = build();
  assert.ok(doc.startsWith(`> ${WATERMARK}`), 'watermark must be the first line');
  for (const zone of [
    '## Zone 1 — Draft Background',
    '## Zone 2 — Provenance annotations',
    '## Zone 3 — Gap report',
    '## Zone 4 — Intentional-omissions log',
    '## Flagged for legal review',
  ]) assert.ok(doc.includes(zone), `missing ${zone}`);
});

test('every footnote marker in zone 1 resolves in zone 2; failures annotated', () => {
  const doc = build();
  const zone1 = doc.split('## Zone 2')[0];
  const zone2 = doc.split('## Zone 2')[1].split('## Zone 3')[0];
  const markers = [...zone1.matchAll(/\[(\d+)\]/g)].map((m) => m[1]);
  assert.ok(markers.length >= 2);
  for (const n of markers) assert.ok(zone2.includes(`**[${n}]**`), `footnote [${n}] missing from zone 2`);
  assert.ok(zone1.includes('[UNVERIFIED — see provenance]'), 'guard-failing sentence must be annotated, not dropped');
  assert.ok(zone2.includes('GUARD FAILED'));
});

test('gap entries cite corpus exemplars with filing_version + char span', () => {
  const doc = build();
  assert.ok(doc.includes('filing_version fv-1, chars 1-50'));
  assert.ok(doc.includes('present in 11 of 12 corpus deals'));
});
