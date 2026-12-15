// Paragraph classifier (spec: WP2-ingest.md, v2 defect #12).
//
// Classes: event_paragraph | context_paragraph | boilerplate_paragraph |
//          related_party_paragraph | interests_paragraph
// Only event_paragraph and related_party_paragraph go to the WP3 extractor;
// the rest are indexed for retrieval only.
//
// Deviation from spec: the spec suggests a small LLM (Haiku-class). The WP0
// env contract defers the LLM runtime decision to WP3 ("unused in WP0-WP2"),
// so the default backend here is a deterministic heuristic (cost $0, under
// the <$0.001/deal target). The backend is pluggable: pass {backend} to
// classifyParagraphs to swap in an LLM classifier in WP3 without touching
// callers. classifier_version is stored per row so backends can coexist.

const CLASSIFIER_VERSION = 'heuristic-v1';

const MONTHS = '(?:january|february|march|april|may|june|july|august|september|october|november|december)';
const DATE_ANCHOR = new RegExp(
  [
    `\\b(?:on|in|by|between|from|during|until|through)\\s+(?:early\\s+|mid-?\\s*|late\\s+)?${MONTHS}\\b`,
    `\\b${MONTHS}\\s+\\d{1,2}(?:\\s*,\\s*\\d{4})?\\b`,
    '\\b(?:later|earlier) (?:that|the same) (?:day|evening|morning|week)\\b',
    '\\bthe (?:next|following) (?:day|morning|week)\\b',
    '\\b(?:that same|the same) day\\b',
    '\\bon \\d{1,2} ' + MONTHS + '\\b',
    '\\b(?:19|20)\\d{2}\\b',
  ].join('|'),
  'i'
);

const ACTOR_ANCHOR = new RegExp(
  [
    '\\b(?:mr|ms|mrs|dr)\\.\\s+[A-Z]',
    '\\brepresentatives? of\\b',
    '\\bthe (?:board|special committee|transaction committee|company|parties)\\b',
    '\\bmanagement\\b',
    '\\b(?:directors?|officers?|advisors?|counsel)\\b',
    '\\bparty [a-z]\\b',
    '[A-Z][a-z]+ (?:and|met|sent|delivered|proposed|contacted|discussed|executed|signed|indicated|agreed)',
  ].join('|'),
  'i'
);

const RELATED_PARTY = new RegExp(
  [
    'conflicts? of interest',
    'disclosure letter',
    'relationships? (?:with|between)',
    'prior (?:work|engagement|representation)',
    'no prior work',
    'related part(?:y|ies)',
    'affiliat(?:e|ed|ion)',
    'family member',
    'ownership interest',
    'recus(?:e|al|ed)',
    'contingent (?:fee|payment|arrangement|value)',
    'engagement letter',
    'regular outside (?:legal )?counsel',
    'conflicts counsel',
  ].join('|'),
  'i'
);

const INTERESTS = new RegExp(
  [
    'interests? of (?:the )?(?:directors|executive officers|officers|certain persons)',
    'golden parachute',
    '280g',
    'severance',
    'change[- ]in[- ]control (?:payments?|benefits?|agreements?)',
    'equity awards?',
    'retention (?:bonus|award)',
    'may be deemed to have interests',
    'interests that (?:are|may be) different from',
  ].join('|'),
  'i'
);

const BOILERPLATE = new RegExp(
  [
    'forward[- ]looking statements?',
    'safe harbor',
    'incorporated (?:herein )?by reference',
    'does not constitute an offer',
    'you should (?:read|not rely)',
    'cautionary statement',
    'no assurances? can be given',
    'the following (?:summary|discussion|description) (?:is qualified|does not purport)',
    'qualified in its entirety',
    'this (?:proxy statement|information statement|prospectus|document) (?:is|does|contains)',
  ].join('|'),
  'i'
);

/**
 * Split a located section of normalized text into paragraphs with offsets.
 * Heading marker lines are skipped (they are not extractable paragraphs).
 * @param {string} normalizedText full normalized text
 * @param {[number, number]} span [char_start, char_end] from section_map
 * @returns {Array<{char_start:number, char_end:number, text:string}>} offsets are absolute in normalizedText
 */
function splitSectionParagraphs(normalizedText, span) {
  const [start, end] = span;
  const body = normalizedText.slice(start, end);
  const out = [];
  let cursor = 0;
  for (const part of body.split('\n\n')) {
    const partStart = cursor;
    cursor += part.length + 2;
    const trimmedLeft = part.length - part.trimStart().length;
    const text = part.trim();
    if (!text) continue;
    if (/^<h_synth level=\d>/.test(text)) continue;
    out.push({
      char_start: start + partStart + trimmedLeft,
      char_end: start + partStart + trimmedLeft + text.length,
      text,
    });
  }
  return out;
}

function classifyOne(text) {
  const hasDate = DATE_ANCHOR.test(text);
  const hasActor = ACTOR_ANCHOR.test(text);
  if (RELATED_PARTY.test(text)) return 'related_party_paragraph';
  if (hasDate && hasActor) return 'event_paragraph';
  if (INTERESTS.test(text)) return 'interests_paragraph';
  if (BOILERPLATE.test(text)) return 'boilerplate_paragraph';
  return 'context_paragraph';
}

function heuristicBackend(paragraphs) {
  return paragraphs.map((p) => classifyOne(p.text));
}

/**
 * Classify paragraphs. Backend contract: (paragraphs) => classifications[],
 * same length/order; may be async.
 * @returns {Promise<Array<{char_start, char_end, text, classification, classifier_version}>>}
 */
async function classifyParagraphs(paragraphs, { backend = heuristicBackend, version = CLASSIFIER_VERSION } = {}) {
  const classes = await backend(paragraphs);
  if (!Array.isArray(classes) || classes.length !== paragraphs.length) {
    throw new Error('classifier backend must return one class per paragraph');
  }
  return paragraphs.map((p, i) => ({ ...p, classification: classes[i], classifier_version: version }));
}

const EXTRACTABLE_CLASSES = new Set(['event_paragraph', 'related_party_paragraph']);

module.exports = {
  splitSectionParagraphs,
  classifyParagraphs,
  classifyOne,
  EXTRACTABLE_CLASSES,
  CLASSIFIER_VERSION,
};
