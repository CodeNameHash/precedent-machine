// WP10 orchestrator: parse -> six review dimensions -> review object +
// markdown document. Pure given its inputs (corpus contexts, rule pack,
// corpus fires); all DB access lives in lib/review/load.js. Deterministic
// for structured drafts — the gate-9 test relies on that.

const { parseDraft } = require('./parse');
const { selectCohort, buildNorms } = require('./norms');
const { coverageMatrix } = require('./coverage');
const { sequenceIssues } = require('./sequence');
const { ambiguityFlags } = require('./ambiguity');
const { privilegeScan } = require('./privilege');
const { storylinePreview } = require('./preview');
const { corpusComparators } = require('./comparators');

const REVIEWER_VERSION = 'chronology-reviewer-v0.1.0';
const WATERMARK = 'DRAFT — ATTORNEY WORK PRODUCT — PRIVILEGED & CONFIDENTIAL';

const POSTURES = ['internal', 'adversarial', 'regulator'];

const POSTURE_NOTES = {
  internal: 'Internal partner review: flags are advisory; privilege YELLOWs may stay if the document never leaves the firm.',
  adversarial:
    'Adversarial posture: assume opposing counsel reads every line. Treat every YELLOW privilege flag as a RED, and resolve every ambiguity flag before circulation.',
  regulator:
    'Regulator posture: SEC readiness. Coverage gaps and undated events are the priority — the staff compares Backgrounds against exactly these norms.',
};

/**
 * Run the full six-dimension review.
 *
 * @param {object} args
 * @param {string|Array} args.draft free text, JSON string, or structured item array
 * @param {object} args.dealFacts {deal_id?, target, acquirer, announce_date?, sector?, filings?}
 * @param {string} [args.posture] internal | adversarial | regulator
 * @param {Array} args.corpusCtxs WP5-loader deal contexts (the comparison corpus)
 * @param {Array} args.rules loaded WP4 rule pack
 * @param {object} [args.corpusFires] rule_name -> deals where it actually fired
 * @param {object} [args.backend] LLM backend for free-text parsing (optional)
 */
async function reviewChronology({ draft, dealFacts = {}, posture = 'internal', corpusCtxs, rules, corpusFires = {}, backend = null }) {
  if (!Array.isArray(corpusCtxs)) throw new Error('reviewChronology: corpusCtxs required');
  if (!POSTURES.includes(posture)) posture = 'internal';

  const parsed = await parseDraft(draft, { dealFacts, backend });
  const { items } = parsed;

  const cohort = selectCohort(corpusCtxs, dealFacts);
  const norms = buildNorms(cohort.ctxs);
  const cohortDealIds = new Set(cohort.ctxs.map((c) => c.deal.deal_id));

  const dealsById = new Map(corpusCtxs.map((c) => [c.deal.deal_id, c.deal]));
  const allEvents = corpusCtxs.flatMap((c) =>
    (c.events || []).map((e) => (e.deal_id ? e : { ...e, deal_id: c.deal.deal_id }))
  );

  const coverage = coverageMatrix(items, norms);
  const sequence = sequenceIssues(items, norms);
  const ambiguity = ambiguityFlags(items);
  const privilege = privilegeScan(items);
  const storylines = storylinePreview(items, dealFacts, rules, corpusFires);
  const comparators = corpusComparators(items, { events: allEvents, dealsById }, {
    cohortDealIds,
    excludeDealId: dealFacts.deal_id || null,
    totalDeals: corpusCtxs.length,
  });

  const review = {
    meta: {
      reviewer_version: REVIEWER_VERSION,
      watermark: WATERMARK,
      posture,
      posture_note: POSTURE_NOTES[posture],
      parse_mode: parsed.mode,
      parse_caveat: parsed.caveat || null,
      deal: {
        deal_id: dealFacts.deal_id || null,
        target: dealFacts.target || null,
        acquirer: dealFacts.acquirer || null,
        announce_date: dealFacts.announce_date || null,
        sector: dealFacts.sector || null,
      },
      cohort: { dimension: cohort.dimension, value: cohort.value, n: cohort.n },
      draft_item_count: items.length,
    },
    items,
    sections: { coverage, sequence, ambiguity, privilege, storylines, comparators },
  };
  review.revised_draft = applySuggestedFixes(review);
  return review;
}

/** Deterministic "apply suggested fixes": RED privilege lines are replaced
 * with their rewrite guidance, date-inverted lines get a CHECK DATE marker.
 * Never invents facts — markers over guesses. */
function applySuggestedFixes(review) {
  const redByLine = new Map(
    review.sections.privilege.lines.filter((l) => l.level === 'RED').map((l) => [l.line, l])
  );
  const invertedLines = new Set(review.sections.sequence.issues.filter((i) => i.type === 'date_inversion').map((i) => i.line));
  return review.items.map((it) => {
    if (redByLine.has(it.line)) {
      return `[LINE ${it.line} REMOVED — privilege RED: ${redByLine.get(it.line).reasons.join('; ')}. ${redByLine.get(it.line).rewrite}]`;
    }
    let text = it.text;
    if (invertedLines.has(it.line)) text += ' [CHECK DATE — sequence review flagged an inversion here]';
    return text;
  });
}

// ---------------------------------------------------------------------------
// Markdown rendering
// ---------------------------------------------------------------------------

const IN_DRAFT_MARK = { yes: '✅', partial: '⚠️', no: '❌' };

function fmtPct(rate) {
  return `${Math.round(rate * 100)}%`;
}

function renderMarkdown(review) {
  const m = review.meta;
  const s = review.sections;
  const out = [];
  const dealLabel = [m.deal.target, m.deal.acquirer].filter(Boolean).join(' / ') || 'unidentified deal';

  out.push(`> **${m.watermark}**`);
  out.push('');
  out.push(`# Chronology review — ${dealLabel}`);
  out.push('');
  out.push(`Posture: **${m.posture}**. ${m.posture_note}`);
  out.push('');
  out.push(
    `Cohort: ${m.cohort.dimension === 'sector' ? `${m.cohort.value} deals` : 'full corpus'} (n=${m.cohort.n}). ` +
      `Draft parsed as ${m.parse_mode} (${m.draft_item_count} events). Reviewer ${m.reviewer_version}.`
  );
  if (m.parse_caveat) out.push(`\n> ⚠️ ${m.parse_caveat}`);
  out.push('');

  // Section 1
  out.push('## 1. Coverage matrix');
  out.push('');
  if (s.coverage.rows.length === 0) {
    out.push('_No canonical events computed — the comparison cohort is empty. Ingest corpus deals before relying on coverage._');
  } else {
    out.push('| Canonical event | Corpus presence | In draft? | Notes |');
    out.push('|---|---|---|---|');
    for (const r of s.coverage.rows) {
      const inDraft = `${IN_DRAFT_MARK[r.in_draft]}${r.lines.length ? ` (line ${r.lines.join(', ')})` : ''}`;
      out.push(`| \`${r.event_type}\` | ${fmtPct(r.corpus_presence)} | ${inDraft} | ${r.note} |`);
    }
  }
  out.push('');

  // Section 2
  out.push('## 2. Sequence issues');
  out.push('');
  if (s.sequence.issues.length === 0) {
    out.push('_No sequence issues found: dates are monotonic and the draft follows cohort motifs._');
  } else {
    for (const issue of s.sequence.issues) out.push(`> **${issue.type.replace(/_/g, ' ')}.** ${issue.message}`, '');
  }
  out.push('');

  // Section 3
  out.push('## 3. Ambiguity flags');
  out.push('');
  if (s.ambiguity.flags.length === 0) {
    out.push('_No ambiguity flags: every event is dated and attributed._');
  } else {
    for (const f of s.ambiguity.flags) {
      out.push(`- **[${f.type}]** ${f.message}${f.suggestion ? ` _Fix: ${f.suggestion}_` : ''}`);
    }
  }
  out.push('');

  // Section 4
  out.push('## 4. Privilege risk');
  out.push('');
  out.push(
    `${s.privilege.counts.RED} RED · ${s.privilege.counts.YELLOW} YELLOW · ${s.privilege.counts.GREEN} GREEN. ` +
      '_Heuristic scan — the hardened local scanner (ENTERPRISE-CLAUDE §7) gates any go-live on live matter data._'
  );
  out.push('');
  const flagged = s.privilege.lines.filter((l) => l.level !== 'GREEN');
  if (flagged.length === 0) {
    out.push('_All lines GREEN._');
  } else {
    for (const l of flagged) {
      out.push(`- **${l.level}** — line ${l.line}: "${l.text.length > 160 ? `${l.text.slice(0, 160)}…` : l.text}"`);
      out.push(`  - Why: ${l.reasons.join('; ')}`);
      out.push(`  - Rewrite: ${l.rewrite}`);
    }
  }
  out.push('');

  // Section 5
  out.push('## 5. Storyline preview');
  out.push('');
  if (s.storylines.fires.length === 0) {
    out.push('_No Storylines rule would fire on this draft as written. (Rules that read deal-term tables — fees, price, contingent arrangements — cannot fire from a chronology.)_');
  } else {
    for (const f of s.storylines.fires) {
      out.push(`> **\`${f.rule_name}\`** (severity ${f.severity}) would fire on line ${f.lines.join(', ')}: ${f.headline}`);
      out.push(`> Is that the impression you want to leave?${f.corpus_deals.length ? ` Corpus deals where this storyline fired: ${f.corpus_deals.map((d) => `${d.target} / ${d.acquirer}`).join('; ')}.` : ''}`);
      out.push('');
    }
  }
  out.push('');

  // Section 6
  out.push('## 6. Corpus comparators');
  out.push('');
  if (s.comparators.byType.length === 0) {
    out.push('_No typed events in the draft to compare. (Was the draft parsed heuristically? See the parse caveat above.)_');
  } else {
    for (const t of s.comparators.byType) {
      out.push(`### \`${t.event_type}\``);
      out.push('');
      if (!t.available) {
        out.push(`_${t.note}_`);
      } else {
        for (const c of t.comparators) {
          out.push(`> ${c.verbatim_span}`);
          out.push(
            `> — ${c.target} / ${c.acquirer}, ${c.date_start || 'undated'} ` +
              `(filing_version ${c.filing_version_id}, chars ${c.char_start}–${c.char_end})${c.in_cohort ? '' : ' _[outside cohort]_'}`
          );
          out.push('');
        }
      }
      out.push('');
    }
  }

  return out.join('\n');
}

module.exports = { reviewChronology, renderMarkdown, applySuggestedFixes, REVIEWER_VERSION, WATERMARK, POSTURES };
