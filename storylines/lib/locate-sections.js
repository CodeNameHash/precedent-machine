// Section locator with per-form-type branching.
// Spec: docs/spec/wp/WP2-ingest.md "Section locator" + coverage matrix.
//
// section_map shape (stored on filing_versions.section_map):
//   { [section_key]: [char_start, char_end], _meta: {...} }
// - char offsets index into the normalized text (see lib/normalize.js);
//   char_start is the offset of the section's <h_synth marker, char_end is
//   exclusive (start of the next section-terminating heading or end of text).
// - Repeated sections (one fairness opinion per advisor) get suffixed keys:
//   opinion_of_financial_advisor, opinion_of_financial_advisor_2, ...
// - _meta carries { form_type, locator_version, human_review, path, misses }.

const { parseHeadings } = require('./normalize');

const LOCATOR_VERSION = 'locator-v2';

const SECTION_NAMES = [
  'background',
  'reasons_for_the_merger',
  'recommendation_of_the_board',
  'opinion_of_financial_advisor',
  'prospective_financial_information',
  'interests_of_directors_and_officers',
  'regulatory_approvals',
  'litigation_related_to_the_merger',
];

// Canonical title regexes + fuzzy variants, applied to a normalized heading
// string (lowercased, punctuation stripped, whitespace collapsed).
const SECTION_PATTERNS = {
  background: [
    /^background of the (merger|mergers|transaction|transactions|offer|proposed merger|consent solicitation|solicitation|merger and related transactions)\b/,
    /^background$/,
    /^background of the (merger|transaction)s? and/,
    // Proxy supplements (DEFA14A) in contested deals title the continuation
    // "Update to Background of the Merger" (e.g. amended-bid supplements).
    /^(update|supplement) to (the )?background of the (merger|mergers|transaction|transactions|offer)\b/,
  ],
  reasons_for_the_merger: [
    /reasons? for the (merger|mergers|offer|transaction|transactions|consent solicitation)\b/,
    /^reasons? (for|to approve)\b/,
    /s reasons? for\b/, // "the Company's Reasons for the Merger" (possessive stripped)
  ],
  recommendation_of_the_board: [
    /recommendation of (the|our) ([a-z]+ ){0,3}board/, // "of the Redfin Board"
    /recommendation of the (merger|transaction|offer)\b/,
    /^recommendation of the (company|special committee)/,
    /^board recommendation$/,
    /^recommendation$/,
  ],
  opinion_of_financial_advisor: [
    /^(fairness )?opinion of\b/,
    /^opinions? of (the )?financial advisors?\b/,
    /fairness opinion$/,
  ],
  prospective_financial_information: [
    /prospective financial (information|data)/,
    /^(certain |unaudited |summary of )*(company )?(financial )?(projections|forecasts)\b/,
    /^(certain )?unaudited (prospective financial information|projections|financial projections)/,
    /management projections/,
  ],
  interests_of_directors_and_officers: [
    /interests? of (the )?(company s |our )?(directors|executive officers|officers|certain persons)/,
    /interests? of .* in the (merger|transaction|offer)/,
  ],
  regulatory_approvals: [
    /^regulatory (approvals?|matters|filings)\b/,
    /^(governmental|antitrust) (and regulatory )?(approvals?|matters)/,
    /approvals? required for the (merger|transaction)/,
  ],
  litigation_related_to_the_merger: [
    /litigation (relating|related) to the (merger|transaction)/,
    /^(certain )?(legal proceedings|litigation)\b.*(merger|transaction)/,
    /^litigation$/,
  ],
};

// Opposition filings (DFAN14A / PREC14A / DEFC14A): headings are loose.
const OPPOSITION_BACKGROUND_PATTERNS = [
  /^background\b/,
  /reasons? to vote against/,
  /why (you should )?(vote against|oppose)/,
  /^our (concerns|opposition)/,
];

const PROXY_FAMILY = new Set(['DEFM14A', 'PREM14A', 'DEFR14A', 'DEFM14C', 'DEF 14A', 'DEFA14A', 'PRER14A', 'PREM14C']);
const S4_FAMILY = new Set(['S-4', 'S-4/A', 'S-4MEF', 'F-4', 'F-4/A']);
const TENDER_FAMILY = new Set(['SC 14D9', 'SC 14D9/A']);
const OPPOSITION_FAMILY = new Set(['DFAN14A', 'PREC14A', 'DEFC14A', 'PREN14A', 'DEFN14A']);

// Leading sub-item marker ("a. ", "(b) ", "iv. ", "4. "), stripped before
// matching so "a. Background of the Offer" meets the ^background patterns.
const LEADING_ENUMERATOR = /^\s*(?:\(?[a-z0-9]{1,4}\)|[a-z0-9]{1,4}\.)\s+/i;

function normalizeHeadingText(s) {
  return s
    .replace(LEADING_ENUMERATOR, '')
    .toLowerCase()
    .replace(/[’'“”"()—–-]/g, ' ')
    .replace(/[.,:;!?]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesAny(patterns, normalized) {
  return patterns.some((re) => re.test(normalized));
}

function matchedSectionName(headingText) {
  const norm = normalizeHeadingText(headingText);
  for (const name of SECTION_NAMES) {
    if (matchesAny(SECTION_PATTERNS[name], norm)) return name;
  }
  return null;
}

/**
 * TOC-vs-body disambiguation (spec "Multiple occurrences"): score each
 * candidate heading by the run of text between it and the next heading of any
 * kind. TOC entries are heading-styled lines stacked back to back, so their
 * run is ~0; the real section heading is followed by paragraphs.
 */
function bodyRunLength(headings, idx, textLength) {
  const h = headings[idx];
  const next = headings[idx + 1];
  const until = next ? next.start : textLength;
  return until - h.end;
}

const MIN_BODY_RUN = 200; // chars of body text required to count as a real section start

function pickBodyOccurrence(candidates, headings, textLength) {
  if (candidates.length === 0) return null;
  let best = null;
  let bestRun = -1;
  for (const idx of candidates) {
    const run = bodyRunLength(headings, idx, textLength);
    if (run > bestRun) {
      bestRun = run;
      best = idx;
    }
  }
  return bestRun >= 0 ? { idx: best, run: bestRun } : null;
}

/**
 * Section end: the start of the next heading (after the chosen one) that
 * matches any known section pattern and itself has a real body run — i.e. the
 * next real section. Falls back to the next heading of level <= 3 (or, for an
 * enumerated sub-item, its next enumerated sibling), then EOF.
 */
function sectionEnd(headings, chosenIdx, textLength) {
  for (let i = chosenIdx + 1; i < headings.length; i += 1) {
    const name = matchedSectionName(headings[i].text);
    if (name && bodyRunLength(headings, i, textLength) >= MIN_BODY_RUN) {
      return headings[i].start;
    }
  }
  // An enumerated sub-item ("e. Opinion of Jefferies LLC") also ends at the
  // next enumerated heading of its level or shallower ("f. Intent to Tender").
  const enumerated = (h) => LEADING_ENUMERATOR.test(h.text);
  const subItem = enumerated(headings[chosenIdx]);
  for (let i = chosenIdx + 1; i < headings.length; i += 1) {
    const h = headings[i];
    if (h.level <= 3 || (subItem && h.level <= headings[chosenIdx].level && enumerated(h))) return h.start;
  }
  return textLength;
}

function candidateIndexes(headings, name, { from = 0, to = Infinity } = {}) {
  const out = [];
  for (let i = 0; i < headings.length; i += 1) {
    const h = headings[i];
    if (h.start < from || h.start >= to) continue;
    const norm = normalizeHeadingText(h.text);
    if (matchesAny(SECTION_PATTERNS[name], norm)) out.push(i);
  }
  return out;
}

/** Distinct repeated sections (fairness opinions): group candidates by
 * normalized heading text, pick body occurrence per group. */
function locateRepeats(headings, name, textLength, range) {
  const byText = new Map();
  for (const idx of candidateIndexes(headings, name, range)) {
    const key = normalizeHeadingText(headings[idx].text);
    if (!byText.has(key)) byText.set(key, []);
    byText.get(key).push(idx);
  }
  const spans = [];
  for (const [, idxs] of byText) {
    const picked = pickBodyOccurrence(idxs, headings, textLength);
    if (picked && picked.run >= MIN_BODY_RUN) {
      spans.push([headings[picked.idx].start, sectionEnd(headings, picked.idx, textLength)]);
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  return spans;
}

function locateSingle(headings, name, textLength, range) {
  const idxs = candidateIndexes(headings, name, range);
  const picked = pickBodyOccurrence(idxs, headings, textLength);
  if (!picked || picked.run < MIN_BODY_RUN) return null;
  return [headings[picked.idx].start, sectionEnd(headings, picked.idx, textLength)];
}

/** Find the range of an enclosing super-section, e.g. S-4 "The Merger" or
 * SC 14D9 "Item 4". Returns {from, to} or null. */
function superSectionRange(headings, patterns, textLength) {
  const idxs = [];
  for (let i = 0; i < headings.length; i += 1) {
    if (matchesAny(patterns, normalizeHeadingText(headings[i].text))) idxs.push(i);
  }
  const picked = pickBodyOccurrence(idxs, headings, textLength);
  if (!picked) return null;
  const h = headings[picked.idx];
  // Super-section ends at the next heading of a strictly shallower level.
  let to = textLength;
  for (let i = picked.idx + 1; i < headings.length; i += 1) {
    if (headings[i].level < h.level) {
      to = headings[i].start;
      break;
    }
  }
  return { from: h.start, to };
}

const S4_SUPER_PATTERNS = [/^the (merger|mergers|transaction|transactions)$/, /^the merger$/];
const SC14D9_ITEM4_PATTERNS = [/^item 4\b/];
const SC14D9_BACKGROUND_PATTERNS = [
  /^background of the (offer|solicitation|merger|transaction)/,
  /^background$/,
];

/**
 * Locate known sections in normalized text.
 * @param {string} normalizedText
 * @param {string} formType e.g. 'DEFM14A', 'DEFM14C', 'S-4/A', 'SC 14D9', 'DFAN14A'
 * @param {Array} [headings] optional pre-computed heading list
 * @returns {{section_map: object, misses: string[]}}
 */
function locateSections(normalizedText, formType, headings) {
  const hs = headings || parseHeadings(normalizedText);
  const L = normalizedText.length;
  const map = {};
  const misses = [];
  let path = 'proxy';
  let humanReview = false;

  const put = (name, span) => {
    if (span) map[name] = span;
    else misses.push(name);
  };

  if (OPPOSITION_FAMILY.has(formType)) {
    path = 'opposition';
    humanReview = true; // spec: locate loosely, always flag for human review
    const idxs = [];
    for (let i = 0; i < hs.length; i += 1) {
      if (matchesAny(OPPOSITION_BACKGROUND_PATTERNS, normalizeHeadingText(hs[i].text))) idxs.push(i);
    }
    const picked = pickBodyOccurrence(idxs, hs, L);
    if (picked && picked.run > 0) {
      map.background = [hs[picked.idx].start, sectionEnd(hs, picked.idx, L)];
    } else {
      misses.push('background');
    }
  } else if (TENDER_FAMILY.has(formType)) {
    path = 'sc14d9';
    const item4 = superSectionRange(hs, SC14D9_ITEM4_PATTERNS, L);
    const range = item4 ? { from: item4.from, to: item4.to } : undefined;
    // Background sub-heading inside Item 4; fall back to whole-document match.
    let bg = null;
    const idxs = [];
    for (let i = 0; i < hs.length; i += 1) {
      const h = hs[i];
      if (range && (h.start < range.from || h.start >= range.to)) continue;
      if (matchesAny(SC14D9_BACKGROUND_PATTERNS, normalizeHeadingText(h.text))) idxs.push(i);
    }
    const picked = pickBodyOccurrence(idxs, hs, L);
    if (picked && picked.run >= MIN_BODY_RUN) {
      bg = [hs[picked.idx].start, sectionEnd(hs, picked.idx, L)];
    }
    put('background', bg || locateSingle(hs, 'background', L, undefined));
    for (const name of SECTION_NAMES.slice(1)) {
      if (name === 'opinion_of_financial_advisor') continue;
      const span = locateSingle(hs, name, L, undefined);
      if (span) map[name] = span;
    }
    locateRepeats(hs, 'opinion_of_financial_advisor', L, undefined).forEach((span, i) => {
      map[i === 0 ? 'opinion_of_financial_advisor' : `opinion_of_financial_advisor_${i + 1}`] = span;
    });
  } else if (S4_FAMILY.has(formType)) {
    path = 's4';
    // Prefer sections inside "The Merger" super-section; fall back to whole doc.
    const sup = superSectionRange(hs, S4_SUPER_PATTERNS, L);
    const range = sup ? { from: sup.from, to: sup.to } : undefined;
    for (const name of SECTION_NAMES) {
      if (name === 'opinion_of_financial_advisor') continue;
      const span = locateSingle(hs, name, L, range) || locateSingle(hs, name, L, undefined);
      put(name, span);
    }
    const spans = (() => {
      const inRange = locateRepeats(hs, 'opinion_of_financial_advisor', L, range);
      return inRange.length ? inRange : locateRepeats(hs, 'opinion_of_financial_advisor', L, undefined);
    })();
    if (spans.length === 0) misses.push('opinion_of_financial_advisor');
    spans.forEach((span, i) => {
      map[i === 0 ? 'opinion_of_financial_advisor' : `opinion_of_financial_advisor_${i + 1}`] = span;
    });
  } else {
    // Proxy family: DEFM14A / PREM14A / DEFR14A / DEFM14C / DEFA14A.
    path = PROXY_FAMILY.has(formType) ? 'proxy' : 'proxy_fallback';
    if (formType === 'DEFA14A') humanReview = true; // supplemental, not a primary source
    for (const name of SECTION_NAMES) {
      if (name === 'opinion_of_financial_advisor') continue;
      put(name, locateSingle(hs, name, L, undefined));
    }
    const spans = locateRepeats(hs, 'opinion_of_financial_advisor', L, undefined);
    if (spans.length === 0) misses.push('opinion_of_financial_advisor');
    spans.forEach((span, i) => {
      map[i === 0 ? 'opinion_of_financial_advisor' : `opinion_of_financial_advisor_${i + 1}`] = span;
    });
  }

  map._meta = {
    form_type: formType,
    locator_version: LOCATOR_VERSION,
    path,
    human_review: humanReview,
    misses,
    preliminary: formType.startsWith('PRE'),
  };
  return { section_map: map, misses };
}

/**
 * Enumerate located sections from a stored section_map (WP3 entry point).
 * @returns {Array<{key:string, name:string, index:number, char_start:number, char_end:number}>}
 */
function enumerateSections(sectionMap) {
  const out = [];
  for (const [key, span] of Object.entries(sectionMap || {})) {
    if (key.startsWith('_') || !Array.isArray(span)) continue;
    const m = /^(.*?)(?:_(\d+))?$/.exec(key);
    out.push({
      key,
      name: m[1],
      index: m[2] ? parseInt(m[2], 10) : 1,
      char_start: span[0],
      char_end: span[1],
    });
  }
  out.sort((a, b) => a.char_start - b.char_start);
  return out;
}

module.exports = {
  locateSections,
  enumerateSections,
  matchedSectionName,
  normalizeHeadingText,
  SECTION_NAMES,
  LOCATOR_VERSION,
  MIN_BODY_RUN,
};
