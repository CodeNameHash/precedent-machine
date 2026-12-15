// WP8: BM25 retrieval — honesty floor, require groups, variant matching.

const test = require('node:test');
const assert = require('node:assert');
const { contentTerms, buildIndex, search, variantsOf } = require('../lib/canon/retrieve');

const DOCS = [
  { id: 'signed1', text: 'On March 1, 2024, the parties entered into a confidentiality agreement with customary standstill terms.' },
  { id: 'signed2', text: 'The company executed a confidentiality agreement with Party B to facilitate diligence.' },
  { id: 'refused', text: 'Party C declined to execute the confidentiality agreement and refused to participate further in the process.' },
  { id: 'board', text: 'The board of directors held a meeting to discuss the proposed transaction with its advisors.' },
  { id: 'fee', text: 'The parties reduced the termination fee from $50 million to $40 million after further negotiation.' },
  { id: 'noise1', text: 'Representatives of the financial advisor delivered a fairness opinion to the board.' },
  { id: 'noise2', text: 'The special committee met with counsel to review the merger agreement terms.' },
];

test('contentTerms drops stopwords and question scaffolding', () => {
  const terms = contentTerms('How do we say the target refused to sign an NDA?');
  assert.ok(terms.includes('refused'));
  assert.ok(terms.includes('nda'));
  assert.ok(!terms.includes('how'));
  assert.ok(!terms.includes('the'));
});

test('search ranks the on-topic doc first and floors off-topic docs', () => {
  const index = buildIndex(DOCS);
  const hits = search(index, ['confidentiality', 'agreement', 'declined', 'refused']);
  assert.ok(hits.length >= 1);
  assert.strictEqual(hits[0].doc.id, 'refused');
  // the pure board-meeting doc shares no query terms and must not appear
  assert.ok(!hits.some((h) => h.doc.id === 'board'));
});

test('require groups enforce stance: NDA question with refusal facet excludes signed NDAs', () => {
  const index = buildIndex(DOCS);
  const hits = search(index, ['confidentiality', 'agreement', 'declined', 'refused'], {
    requireGroups: [['confidentiality', 'nda'], ['declined', 'refused', 'rejected']],
  });
  assert.deepStrictEqual(hits.map((h) => h.doc.id), ['refused']);
});

test('honesty floor: single generic term match is not a hit', () => {
  const index = buildIndex(DOCS);
  // "agreement" alone appears across docs; a one-term generic match is floored
  const hits = search(index, ['agreement', 'zugzwang']);
  assert.strictEqual(hits.length, 0);
});

test('variants match inflected forms (request/requested, reduce/reduced)', () => {
  assert.ok(variantsOf('request').includes('requested'));
  assert.ok(variantsOf('requested').includes('request'));
  assert.ok(variantsOf('reduce').includes('reduced'));
  const index = buildIndex(DOCS);
  const hits = search(index, ['termination', 'fee', 'reduce']);
  assert.strictEqual(hits[0].doc.id, 'fee');
  assert.ok(hits[0].matched_terms.includes('reduce')); // matched via "reduction"? no — via reduced? doc says "reduction"
});

test('empty index returns no hits', () => {
  const index = buildIndex([]);
  assert.deepStrictEqual(search(index, ['anything', 'else']), []);
});
