#!/usr/bin/env node
// LEDGER REPAIR — anaphoric date inheritance.
//
// WHY (Ben, 2026-07-27). The ledger carries live actions with no date whose
// verbatim_span OPENS by pointing at the previous dated event in the same
// filing: "Later on the same day, Party 2 sent…", "Following the meeting,
// representatives of Metsera…", "Following discussion, the Board determined…".
// The document states which occasion these belong to. Leaving them undated is
// not caution, it is discarding evidence the filing supplies in words.
//
// WHAT. A corpus-wide, TEXT-ONLY rule (decisions in lib/enrich/anaphora-dates.js,
// fixture-tested) in two honesty tiers, plus one hard guard:
//
//   STRONG  span states the DAY ("later on the same day", "later that
//           afternoon") -> occurred_on = anchor day, date_kind 'contained',
//           date_method 'contained_in_dated_occasion'.
//   WEAK    span states the OCCASION ("following the meeting", "at that
//           meeting") -> occurred_on = anchor day, but written as the
//           degenerate interval date_lo = date_hi = day with date_method
//           'narrative_interval', whose UI label is "Bounded by the surrounding
//           dated events in narrative order". Placed, marked fuzzy, not asserted.
//   GUARD   a full "Month d, yyyy" in the span's opening -> NEVER inherit.
//           That row was dateable at extraction and the pipeline missed it;
//           inheriting a neighbour's date could write the WRONG day over an
//           extraction defect. Reported separately as an extraction miss.
//
// There is NO positional rule anywhere. Sitting next to a dated row is not
// evidence; only the words at the head of the span are.
//
// FRAGMENTS (rule 4). An undated bullet fragment continuing a dated meeting
// ("(i) the value of the August 16 Party 2 Proposal…") is not a dating problem
// at all — it is half a sentence that was minted as its own action. Those are
// handed to the board-continuation merge (lib/enrich/board-merge.js with
// `{ includeUndated: true }`, applied by
// scripts/enrich/merge-board-continuations.js --include-undated), where the
// dated survivor absorbs them and they acquire the date by SUPERSESSION rather
// than by a date being written onto a row that should not exist. This script
// verifies each such range against the filing text byte-for-byte, reports it,
// and refuses to patch those rows itself.
//
// CONTRACT (REBUILD-ROADMAP II.2 / II.8, CLAUDE.md project law):
//   * ONE pipeline_runs row for the pass, 'begun' before any write -> 'ok'/'partial'.
//   * produced_by_run_id on every row written.
//   * EXACTLY ONE l2_revisions row per actions.row_version bump, quoting the
//     matched opener and naming the anchor action id and day.
//   * idempotent: an already-inherited row is no longer a candidate (it has a
//     date), so a second run is a no-op.
//
// DRY RUN IS THE DEFAULT. Writes happen only under an explicit --apply.
//
// Usage: node scripts/enrich/inherit-anaphora-dates.js [--apply] [--deal <uuid>]
//                                     [--report <path>] [--max-distance N] [--no-merge-check]

'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { loadEnvLocal } = require('../resolve/env');
const { SupabaseRest } = require('../../lib/mapping/apply-rest');
const { sanitizeQuote } = require('../../lib/mapping/lineage');
const {
  detectMergeGroups,
  verifyMergedSpan,
  findIntruders,
  gapDateline,
  MEETING_TYPES,
  MAX_GAP: MERGE_MAX_GAP,
} = require('../../lib/enrich/board-merge');
const { readMergedRange, gitRef } = require('./merge-board-continuations');
const { planDeal, MAX_ANCHOR_DISTANCE } = require('../../lib/enrich/anaphora-dates');

const PASS_REF = 'anaphoric date inheritance (scripts/enrich/inherit-anaphora-dates.js)';

/**
 * The date_kind/date_method pairs this pass writes MUST already be how the
 * ledger spells those states — a new enum value would be a vocabulary change,
 * which only Ben-approved seeds may make (Principle 7). Verified against live
 * rows before any write; the pass refuses to run if the corpus disagrees.
 */
const REQUIRED_PAIRS = [
  { date_kind: 'contained', date_method: 'contained_in_dated_occasion', tier: 'strong' },
  { date_kind: 'interval', date_method: 'narrative_interval', tier: 'weak' },
];

const head = (s, n = 140) => {
  const t = sanitizeQuote(String(s || ''));
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/* ---------------------------------- main ---------------------------------- */

async function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply'); // DRY IS THE DEFAULT
  const dry = !apply;
  const onlyDeal = argv.includes('--deal') ? argv[argv.indexOf('--deal') + 1] : null;
  const reportPath = argv.includes('--report') ? argv[argv.indexOf('--report') + 1] : null;
  const maxDistance = argv.includes('--max-distance')
    ? Number(argv[argv.indexOf('--max-distance') + 1])
    : MAX_ANCHOR_DISTANCE;
  const mergeCheck = !argv.includes('--no-merge-check');
  const mergeMaxGap = argv.includes('--merge-max-gap')
    ? Number(argv[argv.indexOf('--merge-max-gap') + 1])
    : MERGE_MAX_GAP;

  const { url, key } = loadEnvLocal();
  const rest = new SupabaseRest(url, key);
  const runId = randomUUID();
  const now = new Date().toISOString();
  const L = [];
  const say = (s = '') => { L.push(s); console.log(s); };

  const counts = {
    live_actions: 0,
    candidates: 0,
    strong: 0,
    weak: 0,
    merge: 0,
    skipped: 0,
    revisions: 0,
  };
  const skipReasons = {};

  /* --- 0. vocabulary gate ---------------------------------------------- */
  // Read the ledger's OWN spelling of these states rather than trusting the
  // migration's CHECK constraint: the constraint permits values the corpus does
  // not use, and mirroring the corpus is the instruction.
  const pairProbe = [];
  for (const p of REQUIRED_PAIRS) {
    /* eslint-disable no-await-in-loop */
    const n = await rest.count(
      'actions',
      `superseded_at=is.null&superseded_by_id=is.null&date_kind=eq.${p.date_kind}&date_method=eq.${p.date_method}&select=id`
    );
    /* eslint-enable no-await-in-loop */
    pairProbe.push({ ...p, live_rows: n });
  }
  const badPair = pairProbe.find((p) => p.live_rows === 0);

  /* --- 1. corpus -------------------------------------------------------- */
  const dealFilter = onlyDeal ? `&deal_id=eq.${onlyDeal}` : '';
  const live = await rest.selectAll(
    'actions',
    `superseded_at=is.null&superseded_by_id=is.null${dealFilter}` +
      `&select=id,deal_id,filing_version_id,action_type,occurred_on,date_kind,date_lo,date_hi,date_method,` +
      `char_start,char_end,verbatim_span,row_version,superseded_at,superseded_by_id`
  );
  counts.live_actions = live.length;

  // Filing dates for narrative order — the same embed byNarrative uses
  // (lib/server/merger-brief-adapter.js): filing_versions -> filings(filing_date).
  const fvIds = [...new Set(live.map((r) => r.filing_version_id).filter(Boolean))];
  const fvRows = fvIds.length
    ? await rest.selectIn('filing_versions', 'id', fvIds, 'select=id,normalized_text_url,char_count,filings(filing_date)')
    : [];
  const filingDateByVersion = new Map(
    fvRows.map((fv) => [fv.id, (fv.filings && fv.filings.filing_date) || null]).filter(([, d]) => d)
  );
  const fvById = new Map(fvRows.map((r) => [r.id, r]));

  const deals = [...new Set(live.map((r) => r.deal_id))].sort();

  // A READABLE deal label for the report only — nothing is decided from it.
  // There is no deals table; the nearest thing to a deal's name is the company
  // that appears most often on the target side of its actions.
  const dealNames = new Map();
  {
    const dealOfAction = new Map(live.map((a) => [a.id, a.deal_id]));
    const parts = await rest.selectIn('action_participants', 'action_id', [...dealOfAction.keys()],
      'side=eq.target&select=action_id,party_id');
    const partyIds = [...new Set(parts.map((p) => p.party_id))];
    const actors = partyIds.length
      ? await rest.selectIn('actors', 'id', partyIds, 'actor_type=eq.company&is_pseudonym=eq.false&select=id,canonical_name')
      : [];
    const nameOf = new Map(actors.map((a) => [a.id, a.canonical_name]));
    const tally = new Map();
    for (const p of parts) {
      const d = dealOfAction.get(p.action_id);
      const n = nameOf.get(p.party_id);
      if (!d || !n) continue;
      if (!tally.has(d)) tally.set(d, new Map());
      tally.get(d).set(n, (tally.get(d).get(n) || 0) + 1);
    }
    for (const [d, t] of tally) dealNames.set(d, [...t].sort((a, b) => b[1] - a[1])[0][0]);
  }
  const dealLabel = (id) => `${dealNames.get(id) || 'deal'} (\`${id}\`)`;

  /* --- 2. undated continuation fragments -> the merge ------------------- */
  // Detected here so the two passes cannot both claim the same row, and
  // VERIFIED here against the filing's own bytes so the report states a fact
  // about the document rather than a hope about the offsets.
  const mergeVerified = [];
  const mergeUnverified = [];
  const excludeIds = new Set();
  if (mergeCheck) {
    const meetingRows = live.filter((r) => MEETING_TYPES.includes(r.action_type));
    const { mergeGroups } = detectMergeGroups(meetingRows, { includeUndated: true, maxGap: mergeMaxGap });
    const withUndated = mergeGroups.filter((g) => g.undatedMerged && g.undatedMerged.length);
    for (const g of withUndated) {
      const fv = fvById.get(g.filing_version_id);
      if (!fv || !fv.normalized_text_url) {
        mergeUnverified.push({ group: g, reason: 'filing_version has no normalized_text_url' });
        continue;
      }
      // GUARD (c) — pure, so it runs BEFORE the network read.
      const intruders = findIntruders({
        rows: g.rows,
        charStart: g.charStart,
        charEnd: g.charEnd,
        filingVersionId: g.filing_version_id,
        dealId: g.deal_id,
        liveActions: live,
      });
      const strictIntruders = findIntruders({
        rows: g.rows,
        charStart: g.charStart,
        charEnd: g.charEnd,
        filingVersionId: g.filing_version_id,
        dealId: g.deal_id,
        liveActions: live,
        mode: 'any',
      });
      if (intruders.length) {
        mergeUnverified.push({
          group: g,
          reason: 'intruder_span',
          detail: `another live action's span sits in the text this merge would swallow: ` +
            intruders.map((i) => `${i.id} (${i.action_type}) ${i.char_start}–${i.char_end}`).join('; '),
          intruders,
        });
        continue;
      }
      const last = g.rows[g.rows.length - 1];
      /* eslint-disable no-await-in-loop */
      const read = await readMergedRange({
        url,
        key,
        storageUrl: fv.normalized_text_url,
        charStart: g.charStart,
        charEnd: g.charEnd,
        anchorSpan: g.survivor.verbatim_span,
        charCount: fv.char_count,
      });
      /* eslint-enable no-await-in-loop */
      if (!read.ok) {
        mergeUnverified.push({ group: g, reason: `ranged read failed: ${read.reason}` });
        continue;
      }
      const check = verifyMergedSpan({
        fetched: read.text,
        survivorSpan: g.survivor.verbatim_span,
        lastSpan: last.verbatim_span,
      });
      if (!check.ok) {
        mergeUnverified.push({ group: g, reason: 'span_verification_failed', detail: check.reason });
        continue;
      }
      // GUARD (d) — needs the filing's real text, so it runs last.
      const dl = gapDateline({ fetched: read.text, rows: g.rows, charStart: g.charStart, charEnd: g.charEnd });
      if (dl.found) {
        mergeUnverified.push({
          group: g,
          reason: 'gap_contains_dateline',
          detail: `the unextracted gap opens a dated occasion: ${JSON.stringify(dl.dateline)}`,
          gapText: dl.gapText,
        });
        continue;
      }
      mergeVerified.push({ group: g, mode: check.mode, span: check.span, strictIntruders });
      // Only a VERIFIED group claims its rows. An unverified group's fragments
      // fall through to the anaphor rule, which is the correct fallback: if we
      // cannot prove the range, we have not proved they are one sentence.
      for (const id of g.undatedMerged) excludeIds.add(id);
    }
  }

  /* --- 3. plan per deal ------------------------------------------------- */
  const byDeal = new Map();
  for (const r of live) {
    if (!byDeal.has(r.deal_id)) byDeal.set(r.deal_id, []);
    byDeal.get(r.deal_id).push(r);
  }
  const all = [];
  for (const dealId of deals) {
    const { results } = planDeal(byDeal.get(dealId), filingDateByVersion, { maxDistance, excludeIds });
    for (const r of results) all.push({ dealId, ...r });
  }
  counts.candidates = all.length;
  for (const r of all) {
    if (r.decision === 'strong') counts.strong += 1;
    else if (r.decision === 'weak') counts.weak += 1;
    else if (r.decision === 'merge') counts.merge += 1;
    else {
      counts.skipped += 1;
      skipReasons[r.reason] = (skipReasons[r.reason] || 0) + 1;
    }
  }
  const patches = all.filter((r) => r.patch);

  /* --- 3a. how much narrative sits between anchor and candidate? --------- */
  // The distance limit alone does not say what is IN the gap. Characters
  // between the anchor and the candidate that NO live row covers are narrative
  // the extractor did not turn into actions — and an unextracted sentence can
  // easily be "On September 4, 2025, the Board held a meeting…", i.e. the real
  // anchor. This is the number a reviewer needs to judge a WEAK inheritance, so
  // it is computed and reported rather than silently folded into the threshold.
  const rowsByFv = new Map();
  for (const r of live) {
    if (!rowsByFv.has(r.filing_version_id)) rowsByFv.set(r.filing_version_id, []);
    rowsByFv.get(r.filing_version_id).push(r);
  }
  const unextractedBetween = (anchor, cand) => {
    const lo = anchor.char_end;
    const hi = cand.char_start;
    if (hi <= lo) return 0;
    const spans = (rowsByFv.get(cand.filing_version_id) || [])
      .filter((r) => r.char_end > lo && r.char_start < hi)
      .map((r) => [Math.max(lo, r.char_start), Math.min(hi, r.char_end)])
      .sort((a, b) => a[0] - b[0]);
    let covered = 0;
    let at = lo;
    for (const [s, e] of spans) {
      if (e <= at) continue;
      covered += e - Math.max(s, at);
      at = Math.max(at, e);
    }
    return hi - lo - covered;
  };
  for (const r of all) {
    r.unextracted = r.anchor ? unextractedBetween(r.anchor, r.row) : null;
  }

  /* --- 4. report -------------------------------------------------------- */
  say(`# Anaphoric date inheritance — ${dry ? 'DRY RUN' : 'APPLY'}`);
  say('');
  say(`- run id: \`${runId}\`${dry ? ' (not written — dry run)' : ''}`);
  say(`- generated: ${now}`);
  say(`- git ref: \`${gitRef()}\``);
  say(`- anchor distance limit: ${maxDistance} characters (candidate.char_start − anchor.char_end)`);
  say(`- merge contiguity threshold: **${mergeMaxGap}** characters`);
  say(`- fragment merge groups: **${mergeVerified.length}** verified, **${mergeUnverified.length}** blocked by a guard`);
  say(`- live actions read: **${counts.live_actions}** across ${deals.length} deals`);
  say(`- undated / unresolved candidates: **${counts.candidates}**`);
  say('');
  say('## Vocabulary gate (Principle 7 — no invented enum values)');
  say('');
  say('| tier | date_kind | date_method | live rows already carrying this pair |');
  say('| --- | --- | --- | --- |');
  for (const p of pairProbe) say(`| ${p.tier} | \`${p.date_kind}\` | \`${p.date_method}\` | ${p.live_rows} |`);
  say('');
  if (badPair) {
    say(`**GATE FAILS**: no live row carries \`${badPair.date_kind}\`/\`${badPair.date_method}\`. ` +
      'This pass will refuse to apply rather than mint a spelling the corpus does not use.');
    say('');
  }

  /* 4a. the patches, by deal */
  say('## Inheritances');
  say('');
  for (const dealId of deals) {
    const rows = all.filter((r) => r.dealId === dealId && (r.decision === 'strong' || r.decision === 'weak'));
    if (!rows.length) continue;
    say(`### ${dealLabel(dealId)} — ${rows.length}`);
    say('');
    for (const r of rows) {
      const tier = r.decision === 'strong' ? '**STRONG** (span states the day)' : '_weak_ (span states the occasion)';
      say(`- ${tier} — \`${r.row.id}\` \`${r.row.action_type}\` chars ${r.row.char_start}–${r.row.char_end}`);
      say(`  - opener matched: ${JSON.stringify(r.opener)}`);
      say(`  - anchor: \`${r.anchor.id}\` \`${r.anchor.action_type}\` day **${r.day}**, ${r.distance} chars back` +
        ` (filing_version \`${r.row.filing_version_id}\`)`);
      say(`  - unextracted narrative between anchor and candidate: **${r.unextracted}** chars` +
        `${r.unextracted > 400 ? ' — REVIEW: enough room for an intervening dated event the extractor missed' : ''}`);
      say(`  - anchor span: ${head(r.anchor.verbatim_span, 110)}`);
      say(`  - writes: ${JSON.stringify(r.patch)}`);
      say(`  - span: ${head(r.row.verbatim_span, 200)}`);
      say('');
    }
  }
  if (!patches.length) say('_none_');
  say('');

  /* 4b. merge-eligible fragments */
  say('## Continuation fragments handed to the board-continuation merge');
  say('');
  say('These are UNDATED `board_met` / `special_committee_met` rows that are literally the');
  say('middle of a dated meeting\'s sentence. They are NOT patched here: the merge supersedes');
  say('them into the dated survivor, which is how they acquire the date honestly.');
  say('Apply with: `node scripts/enrich/merge-board-continuations.js --include-undated --apply`');
  say('');
  if (!mergeVerified.length) say('_none verified_');
  for (const v of mergeVerified) {
    const g = v.group;
    say(`### ${dealLabel(g.deal_id)} — ${g.action_type} — survivor day **${g.occurred_on}**`);
    say('');
    say(`- merged range **${g.charStart}–${g.charEnd}** (${g.charEnd - g.charStart} chars), ${g.rows.length} rows -> 1`);
    say(`- span verification against the filing's own text: **${v.mode}**`);
    g.rows.forEach((r, i) => {
      const gap = i === 0 ? null : r.char_start - g.rows[i - 1].char_end;
      const tag = i === 0 ? '**SURVIVOR**' : (r.occurred_on ? 'merged (dated)  ' : 'merged (UNDATED)');
      say(`  - ${tag} \`${r.id}\` ${r.char_start}–${r.char_end}${gap === null ? '' : ` (gap ${gap})`}`);
      say(`    > ${head(r.verbatim_span, 160)}`);
    });
    say('');
  }
  if (mergeUnverified.length) {
    say('#### Fragment groups BLOCKED by a guard (fall through to the anaphor rule)');
    say('');
    for (const u of mergeUnverified) {
      say(`- **\`${u.reason}\`** — ${dealLabel(u.group.deal_id)} ${u.group.action_type} ` +
        `${u.group.charStart}–${u.group.charEnd} (${u.group.rows.length} rows)`);
      if (u.detail) say(`  - ${u.detail}`);
      if (u.gapText) say(`  - gap text: ${JSON.stringify(head(u.gapText, 220))}`);
      for (const r of u.group.rows) {
        say(`  - \`${r.id}\` ${r.char_start}–${r.char_end} ${r.occurred_on || '(undated)'} — ${head(r.verbatim_span, 110)}`);
      }
    }
    say('');
  }
  const strictBlocked = mergeVerified.filter((v) => v.strictIntruders && v.strictIntruders.length);
  say(`Strict-overlap reading (\`mode: 'any'\` — ANY live action overlapping the merged range,`);
  say('including the extractor\'s co-extensive twins that already overlap the survivor today)');
  say(`would additionally block **${strictBlocked.length}** of the ${mergeVerified.length} verified groups.`);
  say('');

  /* 4b-ii. fragments that ALMOST merged */
  // Ben's own example — Metsera's "(i) the value of the August 16 Party 2
  // Proposal…" — lands here, not in the merge: it sits 184 characters after
  // the dated Aug-16 board_met, and the contiguity threshold is 80. The rule
  // did not miss it; the threshold excluded it, and its own text carries no
  // anaphor to fall back on. That is a THRESHOLD decision for review, so the
  // exact gap is reported rather than left to be rediscovered.
  say('## Undated meeting rows that did NOT merge — distance to the nearest preceding same-type row');
  say('');
  say(`Contiguity threshold in force: **${mergeMaxGap}** characters (\`--merge-max-gap\` to test another).`);
  say('');
  const nearMiss = live
    .filter((r) => MEETING_TYPES.includes(r.action_type) && !r.occurred_on && !excludeIds.has(r.id))
    .map((r) => {
      const prior = (rowsByFv.get(r.filing_version_id) || [])
        .filter((p) => p.action_type === r.action_type && p.deal_id === r.deal_id && p.char_end <= r.char_start && p.id !== r.id)
        .sort((a, b) => b.char_end - a.char_end)[0];
      return { row: r, prior, gap: prior ? r.char_start - prior.char_end : null };
    })
    .sort((a, b) => (a.gap === null ? 1 : b.gap === null ? -1 : a.gap - b.gap));
  if (!nearMiss.length) say('_none_');
  for (const m of nearMiss) {
    say(`- ${dealLabel(m.row.deal_id)} \`${m.row.id}\` \`${m.row.action_type}\` chars ${m.row.char_start}–${m.row.char_end}` +
      ` — gap to nearest preceding same-type row: **${m.gap === null ? 'n/a' : m.gap}**` +
      `${m.gap !== null && m.gap > mergeMaxGap ? ` (> ${mergeMaxGap}, blocked)` : ''}`);
    if (m.prior) {
      say(`  - would-be survivor \`${m.prior.id}\` ${m.prior.char_start}–${m.prior.char_end} day ${m.prior.occurred_on || '(undated)'}`);
      say(`    > ${head(m.prior.verbatim_span, 130)}`);
    }
    say(`  > ${head(m.row.verbatim_span, 160)}`);
  }
  say('');

  /* 4c. skips */
  say('## Skipped candidates');
  say('');
  say('| reason | count | meaning |');
  say('| --- | --- | --- |');
  const MEANING = {
    explicit_date_present: 'span opening already states a full date — EXTRACTION MISS, must not be papered over',
    no_anaphor: 'span opening does not point at the previous occasion; no positional guess is made',
    no_anchor: 'no preceding dated row in the same filing version',
    anchor_too_far: `nearest dated row is more than ${maxDistance} characters back`,
  };
  for (const [k, v] of Object.entries(skipReasons).sort((a, b) => b[1] - a[1])) {
    say(`| \`${k}\` | ${v} | ${MEANING[k] || ''} |`);
  }
  if (!Object.keys(skipReasons).length) say('| _none_ | 0 | |');
  say('');

  const misses = all.filter((r) => r.reason === 'explicit_date_present');
  say('### `explicit_date_present` — the guard, and whether it caught an extraction miss');
  say('');
  say('A row here quotes a full date in its opening, so no date is inherited onto it. Two');
  say('very different cases hide under that one reason, and only the first is a defect:');
  say('');
  say('- **conflict** — the span ALSO opens with an anaphor. The text says two things at');
  say('  once; extraction should have dated the row and a human should look.');
  say('- **no-op guard** — the span has no anaphor either, so it was never going to inherit.');
  say('  The quoted date is typically a deadline or horizon, not the date of the event.');
  say('');
  if (!misses.length) say('_none_');
  for (const r of misses) {
    const tag = r.wouldHaveAnaphor ? `**CONFLICT** (also a ${r.wouldHaveAnaphor} anaphor)` : 'no-op guard (no anaphor either)';
    say(`- ${tag} — ${dealLabel(r.dealId)} \`${r.row.id}\` \`${r.row.action_type}\` — quotes ${JSON.stringify(r.opener)}`);
    say(`  > ${head(r.row.verbatim_span, 220)}`);
  }
  say('');

  say('### Every other skip');
  say('');
  for (const r of all.filter((x) => x.decision === 'skip' && x.reason !== 'explicit_date_present')) {
    say(`- \`${r.reason}\` — ${dealLabel(r.dealId)} \`${r.row.id}\` \`${r.row.action_type}\` chars ${r.row.char_start}–${r.row.char_end}`);
    if (r.anchor) say(`  - nearest dated row \`${r.anchor.id}\` day ${r.day}, ${r.distance} chars back`);
    say(`  > ${head(r.row.verbatim_span, 160)}`);
  }
  say('');

  /* 4d. totals */
  say('## Totals');
  say('');
  say('| metric | count |');
  say('| --- | --- |');
  say(`| live actions read | ${counts.live_actions} |`);
  say(`| undated/unresolved candidates | ${counts.candidates} |`);
  say(`| STRONG (contained_in_dated_occasion) | ${counts.strong} |`);
  say(`| WEAK (narrative_interval) | ${counts.weak} |`);
  say(`| handed to the merge (verified fragments) | ${counts.merge} |`);
  say(`| skipped | ${counts.skipped} |`);
  for (const [k, v] of Object.entries(skipReasons).sort((a, b) => b[1] - a[1])) say(`| &nbsp;&nbsp;— \`${k}\` | ${v} |`);
  say(`| rows to patch | ${patches.length} |`);
  say(`| l2_revisions to write | ${patches.length} |`);
  say('');

  if (reportPath) {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${L.join('\n')}\n`);
    console.log(`\nreport -> ${reportPath}`);
  }

  if (dry) {
    console.log('\n_DRY RUN — nothing was written. Re-run with `--apply` to write._');
    return;
  }

  /* ======================= APPLY (explicit --apply) ====================== */

  if (badPair) {
    throw new Error(
      `vocab gate: no live row carries date_kind='${badPair.date_kind}' with date_method='${badPair.date_method}' — refusing to write`
    );
  }

  await rest.insert('pipeline_runs', [{
    run_id: runId,
    stage: 'resolve',
    deal_id: onlyDeal || null,
    input_refs: {
      packet: 'anaphoric date inheritance',
      script: 'scripts/enrich/inherit-anaphora-dates.js',
      detector: 'lib/enrich/anaphora-dates.js',
      detector_params: {
        max_anchor_distance: maxDistance,
        anchor_rule: 'nearest preceding action in (filing_date, char_start) order, same filing_version_id, with a single resolved day',
        tiers: { strong: 'contained/contained_in_dated_occasion', weak: 'interval/narrative_interval (date_lo=date_hi)' },
        guard: 'explicit "Month d, yyyy" in the first 200 characters blocks inheritance',
        positional_inference: false,
      },
      consumed: ['actions', 'filing_versions', 'filings(filing_date)'],
    },
    code_version: 'anaphora-dates-v1',
    git_ref: gitRef(),
    model_id: 'claude-opus-5[1m]',
    status: 'begun',
    notes: 'anaphoric date inheritance: same-day (strong) and same-occasion (weak) openers',
  }], { returning: false });
  console.log(`pipeline_runs receipt ${runId} (begun)`);

  const revisions = [];
  try {
    for (const r of patches) {
      const causeRef =
        `${PASS_REF} — ${r.decision === 'strong' ? 'STRONG same-day' : 'WEAK same-occasion'} anaphor ` +
        `${JSON.stringify(r.opener)} at the head of this span; inherited ${r.day} from anchor action ` +
        `${r.anchor.id} (${r.anchor.action_type}, ${r.day}), ${r.distance} characters earlier in ` +
        `filing_version ${r.row.filing_version_id}`;
      /* eslint-disable no-await-in-loop */
      const upd = await rest.patch('actions', `id=eq.${r.row.id}`, {
        ...r.patch,
        row_version: r.row.row_version + 1,
        produced_by_run_id: runId,
      });
      /* eslint-enable no-await-in-loop */
      revisions.push({
        table_name: 'actions',
        row_id: String(r.row.id),
        row_version: upd[0].row_version,
        row: upd[0],
        cause: 'resolver',
        cause_ref: causeRef,
        produced_by_run_id: runId,
      });
    }

    if (revisions.length) {
      await rest.insert('l2_revisions', revisions, { returning: false });
      counts.revisions = revisions.length;
    }

    const ok = counts.revisions === patches.length;
    console.log('counts', JSON.stringify(counts));
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: ok ? 'ok' : 'partial',
      finished_at: new Date().toISOString(),
      output_counts: { ...counts, skip_reasons: skipReasons },
      notes: ok
        ? 'anaphoric date inheritance applied; one revision per row_version bump'
        : `anaphoric date inheritance applied with caveats: revisions ${counts.revisions}/${patches.length}`,
    }, { returning: false });
    console.log(`receipt ${runId} -> ${ok ? 'ok' : 'partial'}`);
    if (!ok) process.exitCode = 3;
  } catch (err) {
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: 'failed',
      finished_at: new Date().toISOString(),
      output_counts: { ...counts, skip_reasons: skipReasons },
      notes: `anaphoric date inheritance failed: ${String(err.message).slice(0, 450)}`,
    }, { returning: false }).catch(() => {});
    throw err;
  }
}

if (require.main === module) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}

module.exports = { main };
