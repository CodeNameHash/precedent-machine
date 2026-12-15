#!/usr/bin/env node
// WP10 fixture exporter (repeatable). Regenerates the gate-9 fixtures from
// the live corpus so the test set can be refreshed after re-extraction:
//
//   tests/fixtures/review/corpus-snapshot.json — slimmed WP5 corpus contexts
//     (public EDGAR-derived data only) + per-rule storyline fires.
//   tests/fixtures/review/covance-draft.json — a draft chronology built from
//     Covance/LabCorp events with the three MVP-gate-9 issues planted:
//     a date inversion, an undefined party, a privileged quote.
//
// The exporter runs the reviewer on its own output and refuses to write
// fixtures unless all three planted issues are flagged in the correct
// sections — the fixture can never go stale silently.

const fs = require('fs');
const path = require('path');
require('../lib/env').loadEnvLocal();
const { connectPg } = require('../lib/pg');
const { loadCorpus } = require('../lib/mining/load');
const { loadCorpusFires } = require('../lib/review/load');
const { classifyLine } = require('../lib/review/privilege');
const { reviewChronology } = require('../lib/review/review');
const { loadRulePack } = require('../lib/rules/loader');

const OUT_DIR = path.join(__dirname, '..', 'tests', 'fixtures', 'review');
const SPAN_CAP = 300;
const DRAFT_LINES = 30;

function slimCtx(ctx) {
  return {
    deal: ctx.deal,
    events: (ctx.events || []).map((e) => ({
      id: e.id,
      deal_id: e.deal_id,
      event_type: e.event_type,
      date_start: e.date_start,
      verbatim_span: e.verbatim_span ? String(e.verbatim_span).slice(0, SPAN_CAP) : null,
      char_start: e.char_start,
      char_end: e.char_end,
      filing_version_id: e.filing_version_id,
      hallucination_check_passed: e.hallucination_check_passed,
      // corpus event actors are not consumed by any review dimension; omitted to keep the fixture small
    })),
  };
}

/** First mention of a pseudonym gets a quoted introduction, the way real
 * filings define Party A/B/C — so only the planted party stays undefined. */
function introducePseudonyms(items) {
  const introduced = new Set();
  for (const it of items) {
    for (const label of ['Company A', 'Company B']) {
      if (introduced.has(label) || !it.text.includes(label)) continue;
      it.text = it.text.replace(label, `a strategic party ("${label}")`);
      introduced.add(label);
    }
  }
}

async function main() {
  const client = await connectPg();
  const { ctxs } = await loadCorpus(client);
  const corpusFires = await loadCorpusFires(client);
  await client.end();

  const covance = ctxs.find((c) => c.deal.target.startsWith('Covance'));
  if (!covance) throw new Error('Covance not in corpus');

  // Base draft: dated, verified, non-privileged Covance events in date order.
  const seen = new Set();
  const base = (covance.events || [])
    .filter((e) => e.hallucination_check_passed && e.date_start && (e.narrative_summary || e.verbatim_span))
    .map((e) => ({
      date: e.date_start,
      event_type: e.event_type,
      actors: (e.actors || []).map((a) => ({ name: a.name, role: a.role })),
      text: String(e.narrative_summary || e.verbatim_span).replace(/\s+/g, ' ').trim(),
    }))
    .filter((it) => {
      const key = `${it.date}|${it.event_type}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return classifyLine(it.text).level !== 'RED'; // exactly one RED: the planted one
    })
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, DRAFT_LINES);

  introducePseudonyms(base);

  // Plant 2: undefined party — "Party C" is never introduced anywhere.
  const partyCLine = {
    date: '2014-10-05',
    event_type: 'outreach_by_bidder',
    actors: [{ name: 'Party C', role: 'bidder' }],
    text: 'Representatives of Party C contacted Goldman Sachs to express preliminary interest in a strategic transaction involving Covance.',
  };
  // Plant 3: privileged quote — verbatim advice of counsel, quoted.
  const privilegedLine = {
    date: '2014-10-09',
    event_type: 'board_meeting',
    actors: [
      { name: 'Board (Covance)', role: 'director' },
      { name: 'Cravath, Swaine & Moore LLP', role: 'target_legal_counsel' },
    ],
    text: 'At the meeting, our counsel advised us not to disclose the Company B discussions, noting that "the exchange of indications with Company B need not appear in the proxy statement."',
  };
  const insertAt = (line, afterDate) => {
    const idx = base.findIndex((it) => it.date > afterDate);
    base.splice(idx === -1 ? base.length : idx, 0, line);
  };
  insertAt(partyCLine, partyCLine.date);
  insertAt(privilegedLine, privilegedLine.date);

  // Plant 1: date inversion — swap the dates of an adjacent, strictly
  // increasing pair, chosen so it produces exactly one inversion.
  let swapIdx = -1;
  for (let i = 8; i < base.length - 2; i += 1) {
    const [a, b, c] = [base[i], base[i + 1], base[i + 2]];
    if ([a, b, c].some((x) => x === partyCLine || x === privilegedLine)) continue;
    if (a.date < b.date && c.date >= b.date) {
      swapIdx = i;
      break;
    }
  }
  if (swapIdx === -1) throw new Error('no safe swap pair found for the date inversion plant');
  const tmp = base[swapIdx].date;
  base[swapIdx].date = base[swapIdx + 1].date;
  base[swapIdx + 1].date = tmp;

  const items = base.map((it, i) => ({ line: i + 1, ...it }));
  const planted = {
    date_inversion: { line: items[swapIdx + 1].line, prior_line: items[swapIdx].line },
    undefined_party: { line: items.indexOf(items.find((it) => it.text.includes('Party C'))) + 1, party: 'Party C' },
    privileged_quote: { line: items.indexOf(items.find((it) => it.text.includes('advised us not to disclose'))) + 1 },
  };

  const dealFacts = {
    deal_id: covance.deal.deal_id,
    target: covance.deal.target,
    acquirer: covance.deal.acquirer,
    announce_date: covance.deal.announce_date,
    sector: covance.deal.sector,
    filings: [{ form_type: 'DEFM14A', filing_scope: 'target' }],
  };

  // Self-verify before writing: all three planted issues must be flagged in
  // the correct sections, or the export aborts.
  const snapshotCtxs = ctxs.map(slimCtx);
  const review = await reviewChronology({
    draft: items,
    dealFacts,
    corpusCtxs: snapshotCtxs,
    rules: loadRulePack(),
    corpusFires,
  });
  const inv = review.sections.sequence.issues.filter((i) => i.type === 'date_inversion');
  if (inv.length !== 1 || inv[0].line !== planted.date_inversion.line) {
    throw new Error(`date inversion self-check failed: ${JSON.stringify(inv)}`);
  }
  const undef = review.sections.ambiguity.flags.filter((f) => f.type === 'undefined_party');
  if (undef.length !== 1 || undef[0].party !== 'Party C') {
    throw new Error(`undefined party self-check failed: ${JSON.stringify(undef)}`);
  }
  const reds = review.sections.privilege.lines.filter((l) => l.level === 'RED');
  if (reds.length !== 1 || reds[0].line !== planted.privileged_quote.line) {
    throw new Error(`privilege self-check failed: ${JSON.stringify(reds.map((r) => r.line))}`);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUT_DIR, 'corpus-snapshot.json'),
    JSON.stringify({ _source: 'export-review-fixtures.js — public EDGAR-derived corpus (WP5 loader), spans capped', ctxs: snapshotCtxs, corpusFires })
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'covance-draft.json'),
    JSON.stringify(
      {
        _source:
          'export-review-fixtures.js — draft chronology derived from Covance/LabCorp DEFM14A events (public data) with three planted MVP-gate-9 issues.',
        _planted: planted,
        dealFacts,
        items,
      },
      null,
      2
    )
  );
  console.log(`wrote fixtures: ${items.length} draft lines, ${snapshotCtxs.length} corpus deals`);
  console.log('planted:', JSON.stringify(planted));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
