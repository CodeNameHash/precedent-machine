#!/usr/bin/env node
// LEDGER REPAIR — board/committee continuation merge + the Aug-4 enrichment.
//
// WHY. The extractor minted one `board_met` / `special_committee_met` action
// per narrated PARAGRAPH. One meeting therefore appears in the ledger as 2–7
// live action rows with adjacent spans (Metsera 2025-01-23: rows 167b10a6…
// "…the Board held a meeting at which…" and 5153a251… "Following discussion,
// the Board determined to inform Party 1…" — one meeting, two rows). That
// inflates meeting counts, splits participants across phantom actions, and
// scatters a single deliberation across the storyline.
//
// WHAT. Chain paragraph-continuations back into ONE action (detector in
// lib/enrich/board-merge.js, fixture-tested), supersede the continuations to
// the survivor, widen the survivor's span, and re-point everything that
// referenced a continuation.
//
// THE SPAN IS THE POINT. The survivor's merged verbatim_span is NOT a
// concatenation this script assembles — a concatenation would invent the join
// and break the derivation chain back to the filing. It is the filing's own
// text for [survivor.char_start, max(char_end)), pulled by a ranged read of
// the normalized text in Supabase Storage, and PROVEN to be that range: it
// must open with the survivor's stored span and close with the last merged
// row's stored span. A group whose range cannot be proven is SKIPPED, never
// patched.
//
// CONTRACT (REBUILD-ROADMAP II.2 / II.8, CLAUDE.md project law):
//   * ONE pipeline_runs row for the pass, 'begun' before any write -> 'ok'/'partial'.
//   * produced_by_run_id on every row written.
//   * EXACTLY ONE l2_revisions row per actions.row_version bump.
//   * idempotent: rows already superseded are detected and no-op'd.
//
// DRY RUN IS THE DEFAULT. Writes happen only under an explicit --apply.
//
// UNDATED FRAGMENTS (--include-undated, Ben 2026-07-27). The same defect also
// left the bullet-list fragments of a dated meeting as their own UNDATED rows
// ("(i) the value of the August 16 Party 2 Proposal…"). Under the flag the
// detector will chain such a row into its DATED survivor; the survivor keeps
// its date and the fragment is superseded exactly like any other continuation,
// which is the honest way for it to acquire the date — by ceasing to be a
// separate action rather than by having one written onto it. Off by default.
//
// Usage: node scripts/enrich/merge-board-continuations.js [--apply] [--deal <uuid>]
//                                    [--report <path>] [--max-gap N] [--include-undated]

'use strict';

const { execSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { loadEnvLocal } = require('../resolve/env');
const { SupabaseRest } = require('../../lib/mapping/apply-rest');
const { sanitizeQuote } = require('../../lib/mapping/lineage');
const { parseStorageUrl, nearestIndexOf } = require('../../lib/server/filing-text');
const { detectMergeGroups, verifyMergedSpan, MAX_GAP, MEETING_TYPES } = require('../../lib/enrich/board-merge');

const PASS_REF = 'board-continuation merge (scripts/enrich/merge-board-continuations.js)';
const AUG4_REF = 'Aug-4 approach_made terms_indicated enrichment (Ben-directed 2026-07-27)';
const AUG4_DEAL = '885edae5-49e8-464a-9f33-edd229119d7c';
const AUG4_SPAN_PREFIX = 'During the week of August 4, 2025';

/** Padding either side of the estimated byte offset for a ranged read. */
const BASE_PAD = 24 * 1024;
const MAX_PAD = 512 * 1024;

function gitRef() {
  try {
    return execSync('git rev-parse HEAD', { cwd: path.join(__dirname, '..', '..') }).toString().trim();
  } catch {
    return null;
  }
}

/* ------------------------- ranged normalized-text read -------------------- */

/**
 * One ranged GET against Supabase Storage (HTTP 206), mirroring the pattern in
 * lib/server/filing-text.js.
 */
async function fetchRange({ url, key, storageUrl, start, end }) {
  const { bucket, path: objectPath } = parseStorageUrl(storageUrl);
  const objectUrl = `${String(url).replace(/\/$/, '')}/storage/v1/object/${bucket}/${objectPath}`;
  const res = await fetch(objectUrl, {
    method: 'GET',
    headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `bytes=${start}-${end}` },
  });
  if (!res.ok && res.status !== 206) throw new Error(`storage GET -> HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const contentRange = res.headers.get('content-range');
  let rangeStart = start;
  let totalBytes = null;
  if (contentRange) {
    const m = /bytes (\d+)-(\d+)\/(\d+|\*)/.exec(contentRange);
    if (m) {
      rangeStart = Number(m[1]);
      totalBytes = m[3] === '*' ? null : Number(m[3]);
    }
  }
  return { text: buf.toString('utf8'), rangeStart, totalBytes };
}

/**
 * The filing's OWN text for the character range [charStart, charEnd).
 *
 * char_start/char_end are CHARACTER offsets; Range is a BYTE range, and these
 * filings carry enough multi-byte glyphs that a byte slice taken at the
 * character offset lands in the wrong paragraph (Metsera's DEFM14A: ~11k
 * characters of drift over the document). So: estimate the byte offset from
 * the filing's bytes-per-character ratio, pull a padded chunk, and LOCATE the
 * survivor's stored span inside it (exact — the ledger stores it verbatim),
 * taking the occurrence nearest the estimate so a sentence repeated elsewhere
 * in the filing cannot capture the window. The merged text is then the
 * (charEnd - charStart) characters from that anchor.
 */
async function readMergedRange({ url, key, storageUrl, charStart, charEnd, anchorSpan, charCount }) {
  const wantChars = charEnd - charStart;
  let pad = BASE_PAD;
  let lastErr = "survivor's stored verbatim_span was not found in the filing window";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const ratio = charCount && charCount > 0 ? null : 1.01;
    let estimate = ratio ? Math.floor(charStart * ratio) : charStart;
    const start = Math.max(0, estimate - pad);
    const end = start + pad * 2 + wantChars * 2;
    /* eslint-disable no-await-in-loop */
    const { text, rangeStart, totalBytes } = await fetchRange({ url, key, storageUrl, start, end });
    if (charCount && totalBytes) estimate = Math.floor(charStart * (totalBytes / charCount));
    const at = nearestIndexOf(text, anchorSpan, estimate - rangeStart);
    if (at !== -1) {
      const slice = text.slice(at, at + wantChars);
      // A short slice means the chunk ended mid-range: widen and retry rather
      // than verify against a truncated tail.
      if (slice.length === wantChars || (totalBytes !== null && rangeStart + Buffer.byteLength(text, 'utf8') >= totalBytes)) {
        return { text: slice, ok: true };
      }
      lastErr = `chunk ended mid-range (${slice.length}/${wantChars} chars)`;
    } else {
      // Diagnostic, NOT a relaxation: if a leading fragment of the anchor is
      // present but the whole anchor is not, the stored span itself diverges
      // from the filing — the row is not verbatim, which is a defect this
      // pass must report rather than paper over. We still skip the group.
      const probe = anchorSpan.slice(0, Math.min(120, anchorSpan.length));
      const p = text.indexOf(probe);
      if (p !== -1) {
        const raw = text.slice(p, p + anchorSpan.length);
        let k = 0;
        while (k < anchorSpan.length && raw[k] === anchorSpan[k]) k += 1;
        lastErr =
          `survivor's stored verbatim_span is NOT verbatim filing text — diverges at character ${k} of ${anchorSpan.length}: ` +
          `stored ${JSON.stringify(anchorSpan.slice(Math.max(0, k - 40), k + 20))} vs filing ${JSON.stringify(raw.slice(Math.max(0, k - 40), k + 20))}`;
      }
    }
    /* eslint-enable no-await-in-loop */
    pad *= 4;
    if (pad > MAX_PAD) break;
  }
  return { text: null, ok: false, reason: lastErr };
}

/* --------------------------------- report -------------------------------- */

const head = (s, n = 120) => {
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
  const maxGap = argv.includes('--max-gap') ? Number(argv[argv.indexOf('--max-gap') + 1]) : MAX_GAP;
  const includeUndated = argv.includes('--include-undated');

  const { url, key } = loadEnvLocal();
  const rest = new SupabaseRest(url, key);
  const runId = randomUUID();
  const now = new Date().toISOString();
  const L = []; // report lines
  const say = (s = '') => { L.push(s); console.log(s); };

  const counts = {
    day_groups: 0,
    day_groups_multi_row: 0,
    merge_groups: 0,
    merge_groups_verified: 0,
    merge_groups_skipped: 0,
    survivors_patched: 0,
    rows_superseded: 0,
    participants_copied: 0,
    action_links_repointed: 0,
    consideration_packages_repointed: 0,
    positions_repointed: 0,
    revisions: 0,
    already_merged_noop: 0,
    aug4_updated: 0,
    aug4_noop: 0,
  };

  /* --- 0. candidates --------------------------------------------------- */
  const typeFilter = `action_type=in.(${MEETING_TYPES.map((t) => `"${t}"`).join(',')})`;
  const dealFilter = onlyDeal ? `&deal_id=eq.${onlyDeal}` : '';
  const datedFilter = includeUndated ? '' : '&occurred_on=not.is.null';
  const live = await rest.selectAll(
    'actions',
    `${typeFilter}&superseded_at=is.null&superseded_by_id=is.null${datedFilter}${dealFilter}` +
      `&select=id,deal_id,filing_version_id,occurred_on,action_type,char_start,char_end,verbatim_span,row_version,superseded_at,superseded_by_id`
  );

  const { mergeGroups, dayGroups, candidateCount } = detectMergeGroups(live, { maxGap, includeUndated });
  counts.day_groups = dayGroups.length;
  counts.day_groups_multi_row = dayGroups.filter((g) => g.rowCount > 1).length;
  counts.merge_groups = mergeGroups.length;

  say(`# Board-continuation merge — ${dry ? 'DRY RUN' : 'APPLY'}`);
  say('');
  say(`- run id: \`${runId}\`${dry ? ' (not written — dry run)' : ''}`);
  say(`- generated: ${now}`);
  say(`- git ref: \`${gitRef()}\``);
  say(`- contiguity threshold: ${maxGap} characters`);
  say(`- undated continuation fragments: ${includeUndated ? '**INCLUDED** (`--include-undated`)' : 'excluded (default)'}`);
  say(`- live ${includeUndated ? '' : 'dated '}\`board_met\`/\`special_committee_met\` rows: **${candidateCount}**`);
  say(`- day-groups (deal × filing_version × date × type): **${dayGroups.length}**, of which **${counts.day_groups_multi_row}** hold more than one row`);
  say(`- chains of >= 2 rows (merge candidates): **${mergeGroups.length}**`);
  say('');

  /* --- 1. filing text pointers ----------------------------------------- */
  const fvIds = [...new Set(mergeGroups.map((g) => g.filing_version_id))];
  const fvRows = fvIds.length
    ? await rest.selectIn('filing_versions', 'id', fvIds, 'select=id,normalized_text_url,char_count')
    : [];
  const fvById = new Map(fvRows.map((r) => [r.id, r]));

  /* --- 2. verify each group's merged range against the filing ---------- */
  const verified = [];
  const skipped = [];
  for (const g of mergeGroups) {
    const fv = fvById.get(g.filing_version_id);
    if (!fv || !fv.normalized_text_url) {
      skipped.push({ group: g, reason: 'filing_version has no normalized_text_url — cannot verify the merged range' });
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
      skipped.push({ group: g, reason: `ranged read failed: ${read.reason}` });
      continue;
    }
    const check = verifyMergedSpan({
      fetched: read.text,
      survivorSpan: g.survivor.verbatim_span,
      lastSpan: last.verbatim_span,
    });
    if (!check.ok) {
      skipped.push({ group: g, reason: `span verification failed: ${check.reason}` });
      continue;
    }
    verified.push({ group: g, span: check.span, mode: check.mode });
  }
  counts.merge_groups_verified = verified.length;
  counts.merge_groups_skipped = skipped.length;

  /* --- 3. dependents referencing a to-be-merged row --------------------- */
  const mergedIds = verified.flatMap((v) => v.group.merged.map((r) => r.id));
  const survivorOf = new Map();
  for (const v of verified) for (const r of v.group.merged) survivorOf.set(r.id, v.group.survivor.id);

  const linksFrom = mergedIds.length ? await rest.selectIn('action_links', 'from_action_id', mergedIds, 'select=id,from_action_id,to_action_id,link_type,row_version') : [];
  const linksTo = mergedIds.length ? await rest.selectIn('action_links', 'to_action_id', mergedIds, 'select=id,from_action_id,to_action_id,link_type,row_version') : [];
  const pkgs = mergedIds.length ? await rest.selectIn('consideration_packages', 'as_of_action_id', mergedIds, 'select=id,as_of_action_id,deal_id') : [];
  const posns = mergedIds.length ? await rest.selectIn('positions', 'action_id', mergedIds, 'select=id,action_id,row_version') : [];

  const mergedParts = mergedIds.length ? await rest.selectIn('action_participants', 'action_id', mergedIds, 'select=*') : [];
  const survivorIds = verified.map((v) => v.group.survivor.id);
  const survivorParts = survivorIds.length ? await rest.selectIn('action_participants', 'action_id', survivorIds, 'select=*') : [];
  const survivorPartyIds = new Map(); // survivor id -> Set(party_id)
  for (const p of survivorParts) {
    if (!survivorPartyIds.has(p.action_id)) survivorPartyIds.set(p.action_id, new Set());
    survivorPartyIds.get(p.action_id).add(p.party_id);
  }

  // Participants to copy: a party WHOLLY ABSENT from the survivor in any role.
  // A party already on the survivor under a different role is left alone — the
  // survivor's own role assignment is the extractor's read of the meeting and
  // is not ours to overwrite.
  const partCopies = [];
  for (const v of verified) {
    const sid = v.group.survivor.id;
    const have = survivorPartyIds.get(sid) || new Set();
    const seen = new Set(have);
    for (const r of v.group.merged) {
      for (const p of mergedParts.filter((x) => x.action_id === r.id)) {
        if (seen.has(p.party_id)) continue;
        seen.add(p.party_id);
        partCopies.push({ survivor: sid, from_action: r.id, row: p });
      }
    }
  }

  /* --- 4. idempotence probe -------------------------------------------- */
  // Rows this pass already superseded in an earlier run are no longer LIVE, so
  // they never reach the detector — that is the no-op. Count them for proof.
  const priorlyMerged = await rest.count(
    'actions',
    `${typeFilter}&superseded_at=not.is.null&superseded_by_id=not.is.null${dealFilter}&select=id`
  );
  counts.already_merged_noop = priorlyMerged;

  /* --- 5. report: merge groups ----------------------------------------- */
  say('## Merge groups');
  say('');
  if (!verified.length) say('_none verified_');
  let n = 0;
  for (const v of verified) {
    const g = v.group;
    n += 1;
    const links = linksFrom.filter((l) => g.merged.some((r) => r.id === l.from_action_id)).length +
      linksTo.filter((l) => g.merged.some((r) => r.id === l.to_action_id)).length;
    const pk = pkgs.filter((p) => g.merged.some((r) => r.id === p.as_of_action_id)).length;
    const po = posns.filter((p) => g.merged.some((r) => r.id === p.action_id)).length;
    const pc = partCopies.filter((p) => p.survivor === g.survivor.id).length;
    say(`### ${n}. ${g.action_type} — deal \`${g.deal_id}\` — ${g.occurred_on}`);
    say('');
    say(`- filing_version \`${g.filing_version_id}\``);
    say(`- merged range **${g.charStart}–${g.charEnd}** (${g.charEnd - g.charStart} chars), ${g.rows.length} rows -> 1`);
    say(`- span verification: **${v.mode}** (fetched text opens with the survivor's span and closes with the last row's span)`);
    say(`- dependents: action_links ${links}, consideration_packages ${pk}, positions ${po}; participant copies ${pc}`);
    say('');
    g.rows.forEach((r, i) => {
      const gap = i === 0 ? null : r.char_start - g.rows[i - 1].char_end;
      say(`  ${i === 0 ? '**SURVIVOR**' : 'merged   '} \`${r.id}\` ${r.char_start}–${r.char_end}` +
        `${gap === null ? '' : ` (gap ${gap})`} rv${r.row_version}`);
      say(`  > ${head(r.verbatim_span)}`);
      say('');
    });
    say(`  MERGED SPAN (${v.span.length} chars, verbatim filing text):`);
    say(`  > ${head(v.span, 240)}`);
    say('');
  }

  /* --- 6. report: skips + chain breaks --------------------------------- */
  say('## Skipped merge groups');
  say('');
  if (!skipped.length) say('_none_');
  for (const s of skipped) {
    const g = s.group;
    say(`- \`${g.deal_id}\` ${g.occurred_on} ${g.action_type} range ${g.charStart}–${g.charEnd} (${g.rows.length} rows): **${s.reason}**`);
    for (const r of g.rows) say(`    - \`${r.id}\` ${r.char_start}–${r.char_end} — ${head(r.verbatim_span, 100)}`);
  }
  say('');

  // A row whose declared character range does not match the length of the span
  // it quotes cannot anchor a merged range — the two disagree about what the
  // row covers. Surfaced because it is the leading cause of a SKIP.
  say('## Span-length integrity of candidate rows');
  say('');
  const ragged = live.filter((r) => r.char_end - r.char_start !== String(r.verbatim_span || '').length);
  say(`${ragged.length} of ${candidateCount} live candidate rows declare a character range that differs from their quoted span length.`);
  for (const r of ragged) {
    say(`- \`${r.id}\` (\`${r.deal_id}\` ${r.occurred_on}) range ${r.char_start}–${r.char_end} = ${r.char_end - r.char_start} chars, but verbatim_span is ${String(r.verbatim_span || '').length} chars`);
  }
  say('');

  say('## Rows that did NOT chain (and why)');
  say('');
  const breaks = [];
  for (const dg of dayGroups) {
    if (dg.rowCount < 2) continue;
    for (const c of dg.chains) for (const b of c.breaks) breaks.push({ dg, b });
  }
  say(`${breaks.length} chain breaks across ${counts.day_groups_multi_row} multi-row day-groups.`);
  say('');
  const byReason = {};
  for (const { b } of breaks) byReason[b.reason] = (byReason[b.reason] || 0) + 1;
  for (const [k, vv] of Object.entries(byReason)) say(`- ${k}: ${vv}`);
  say('');
  for (const { dg, b } of breaks) {
    say(`- \`${b.id}\` (\`${dg.deal_id}\` ${dg.occurred_on} ${dg.action_type}) — ${b.reason}: ${b.detail}`);
  }
  say('');

  /* --- 7. Aug-4 enrichment (separate section) --------------------------- */
  say('## Aug-4 enrichment (Ben-directed, separate from the merge)');
  say('');
  const aug4Rows = await rest.selectAll(
    'actions',
    `deal_id=eq.${AUG4_DEAL}&action_type=eq.approach_made&occurred_on=eq.2025-08-04&superseded_at=is.null&superseded_by_id=is.null&select=id,attrs,row_version,verbatim_span,char_start,char_end`
  );
  const aug4 = aug4Rows.filter((r) => sanitizeQuote(r.verbatim_span || '').startsWith(AUG4_SPAN_PREFIX));

  // Vocabulary gate (Principle 7): the value must already exist in the seed.
  const attributesSeed = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', '..', 'db', 'seeds', 'vocab', 'attributes.json'), 'utf8')
  );
  const dims = Array.isArray(attributesSeed) ? attributesSeed : attributesSeed.dimensions || attributesSeed.attributes || [];
  const dim = dims.find((d) => d.dimension === 'terms_indicated');
  const valueOk = !!dim && (dim.values || []).some((x) => x.key === 'false');
  const appliesOk = !!dim && (dim.applies_to || []).includes('approach_made');
  say(`- registry check: dimension \`terms_indicated\` present=${!!dim}, value \`false\` present=${valueOk}, applies_to includes \`approach_made\`=${appliesOk}`);
  if (!valueOk || !appliesOk) throw new Error('vocab gate: terms_indicated=false is not a seeded value for approach_made — refusing to write');
  say(`- matching live rows: ${aug4.length}`);
  const aug4Plan = [];
  for (const r of aug4) {
    const already = (r.attrs || {}).terms_indicated === 'false';
    say(`  - \`${r.id}\` ${r.char_start}–${r.char_end} rv${r.row_version} attrs=${JSON.stringify(r.attrs || {})} -> ${already ? 'NO-OP (already set)' : "set terms_indicated='false'"}`);
    say(`    > ${head(r.verbatim_span, 200)}`);
    if (already) counts.aug4_noop += 1;
    else aug4Plan.push(r);
  }
  if (aug4.length !== 1) say(`  - **WARNING**: expected exactly 1 matching row, found ${aug4.length}`);
  say('');

  /* --- 8. totals -------------------------------------------------------- */
  const totalLinks = linksFrom.length + linksTo.length;
  say('## Totals');
  say('');
  say(`| metric | count |`);
  say(`| --- | --- |`);
  say(`| live candidate rows | ${candidateCount} |`);
  say(`| day-groups | ${dayGroups.length} |`);
  say(`| multi-row day-groups | ${counts.day_groups_multi_row} |`);
  say(`| merge groups detected | ${mergeGroups.length} |`);
  say(`| merge groups verified | ${verified.length} |`);
  say(`| merge groups skipped | ${skipped.length} |`);
  say(`| rows to be superseded | ${mergedIds.length} |`);
  say(`| survivors to be patched | ${verified.length} |`);
  say(`| participant rows to copy | ${partCopies.length} |`);
  say(`| action_links to re-point | ${totalLinks} |`);
  say(`| consideration_packages to re-point | ${pkgs.length} |`);
  say(`| positions to re-point | ${posns.length} |`);
  say(`| l2_revisions to write | ${verified.length + mergedIds.length + aug4Plan.length} |`);
  say(`| already-superseded meeting rows (idempotence no-op) | ${priorlyMerged} |`);
  say(`| Aug-4 rows to update / already set | ${aug4Plan.length} / ${counts.aug4_noop} |`);
  say('');

  if (dry) {
    say('_DRY RUN — nothing was written. Re-run with `--apply` to write._');
    if (reportPath) {
      fs.mkdirSync(path.dirname(reportPath), { recursive: true });
      fs.writeFileSync(reportPath, `${L.join('\n')}\n`);
      console.log(`\nreport -> ${reportPath}`);
    }
    return;
  }

  /* ======================= APPLY (explicit --apply) ====================== */

  await rest.insert('pipeline_runs', [{
    run_id: runId,
    stage: 'resolve',
    deal_id: null,
    input_refs: {
      packet: 'board-continuation merge + Aug-4 enrichment',
      script: 'scripts/enrich/merge-board-continuations.js',
      detector: 'lib/enrich/board-merge.js',
      detector_params: {
        max_gap: maxGap,
        action_types: MEETING_TYPES,
        include_undated: includeUndated,
        group_by: includeUndated
          ? ['deal_id', 'filing_version_id', 'action_type']
          : ['deal_id', 'filing_version_id', 'occurred_on', 'action_type'],
      },
      span_integrity: 'merged verbatim_span is a ranged read of filing_versions.normalized_text_url, verified to open with the survivor span and close with the last merged span',
      consumed: ['actions', 'action_participants', 'action_links', 'consideration_packages', 'positions', 'filing_versions(normalized text)', 'db/seeds/vocab/attributes.json'],
    },
    code_version: 'board-merge-v1',
    git_ref: gitRef(),
    model_id: 'claude-opus-5[1m]',
    status: 'begun',
    notes: 'board/committee paragraph-continuation merge; Aug-4 terms_indicated enrichment',
  }], { returning: false });
  console.log(`pipeline_runs receipt ${runId} (begun)`);

  const revisions = [];
  const pushRev = (table, row, causeRef) => revisions.push({
    table_name: table,
    row_id: String(row.id),
    row_version: row.row_version,
    row,
    cause: 'resolver',
    cause_ref: causeRef,
    produced_by_run_id: runId,
  });

  try {
    for (const v of verified) {
      const g = v.group;
      const mergedIdList = g.merged.map((r) => r.id);
      const causeRef = `${PASS_REF} — merged ${mergedIdList.length} continuation row(s) into ${g.survivor.id}`;

      // 8a. survivor: widen the span to the verified filing text.
      const upd = await rest.patch('actions', `id=eq.${g.survivor.id}`, {
        char_end: g.charEnd,
        verbatim_span: v.span,
        row_version: g.survivor.row_version + 1,
        produced_by_run_id: runId,
      });
      pushRev('actions', upd[0], `${causeRef}; span verified ${v.mode} against filing range ${g.charStart}-${g.charEnd}; merged action ids: ${mergedIdList.join(', ')}`);
      counts.survivors_patched += 1;

      // 8b. continuations: supersede to the survivor.
      for (const r of g.merged) {
        const su = await rest.patch('actions', `id=eq.${r.id}`, {
          superseded_at: now,
          superseded_by_id: g.survivor.id,
          superseded_reason: 'board-continuation merge: same meeting, adjacent paragraph',
          row_version: r.row_version + 1,
          produced_by_run_id: runId,
        });
        pushRev('actions', su[0], `${PASS_REF} — superseded into survivor ${g.survivor.id}`);
        counts.rows_superseded += 1;
      }
    }

    // 8c. participants absent from the survivor.
    for (const c of partCopies) {
      await rest.insert('action_participants', [{
        action_id: c.survivor,
        party_id: c.row.party_id,
        role: c.row.role,
        side: c.row.side || null,
        cardinality: c.row.cardinality || 1,
        cohort_note: c.row.cohort_note || null,
      }], { returning: false });
      counts.participants_copied += 1;
    }

    // 8d. dependents -> survivor.
    for (const l of linksFrom) {
      const to = survivorOf.get(l.from_action_id);
      if (!to || to === l.from_action_id) continue;
      await rest.patch('action_links', `id=eq.${l.id}`, {
        from_action_id: to, row_version: (l.row_version || 1) + 1, produced_by_run_id: runId,
      }, { returning: false });
      counts.action_links_repointed += 1;
    }
    for (const l of linksTo) {
      const to = survivorOf.get(l.to_action_id);
      if (!to || to === l.to_action_id) continue;
      await rest.patch('action_links', `id=eq.${l.id}`, {
        to_action_id: to, row_version: (l.row_version || 1) + 1, produced_by_run_id: runId,
      }, { returning: false });
      counts.action_links_repointed += 1;
    }
    for (const p of pkgs) {
      const to = survivorOf.get(p.as_of_action_id);
      if (!to) continue;
      await rest.patch('consideration_packages', `id=eq.${p.id}`, {
        as_of_action_id: to, produced_by_run_id: runId,
      }, { returning: false });
      counts.consideration_packages_repointed += 1;
    }
    for (const p of posns) {
      const to = survivorOf.get(p.action_id);
      if (!to) continue;
      await rest.patch('positions', `id=eq.${p.id}`, {
        action_id: to, row_version: (p.row_version || 1) + 1, produced_by_run_id: runId,
      }, { returning: false });
      counts.positions_repointed += 1;
    }

    // 8e. Aug-4 enrichment.
    for (const r of aug4Plan) {
      const au = await rest.patch('actions', `id=eq.${r.id}`, {
        attrs: { ...(r.attrs || {}), terms_indicated: 'false' },
        row_version: r.row_version + 1,
        produced_by_run_id: runId,
      });
      pushRev('actions', au[0], `${AUG4_REF} — span states intent to make a proposal, no terms indicated`);
      counts.aug4_updated += 1;
    }

    // 8f. lineage: exactly one revision per row_version bump.
    if (revisions.length) {
      await rest.insert('l2_revisions', revisions, { returning: false });
      counts.revisions = revisions.length;
    }

    // 8g. verify + receipt.
    const stillLive = await rest.selectIn('actions', 'id', mergedIds.length ? mergedIds : ['00000000-0000-0000-0000-000000000000'],
      'superseded_at=is.null&superseded_by_id=is.null&select=id');
    const expectedRevisions = counts.survivors_patched + counts.rows_superseded + counts.aug4_updated;
    const ok = stillLive.length === 0 && counts.revisions === expectedRevisions && counts.merge_groups_skipped === 0;
    console.log('counts', JSON.stringify(counts));
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: ok ? 'ok' : 'partial',
      finished_at: new Date().toISOString(),
      output_counts: counts,
      notes: ok
        ? 'board-continuation merge applied; every merged row superseded, one revision per row_version bump'
        : `board-continuation merge applied with caveats: ${stillLive.length} merged rows still live, revisions ${counts.revisions}/${expectedRevisions}, ${counts.merge_groups_skipped} groups skipped`,
    }, { returning: false });
    console.log(`receipt ${runId} -> ${ok ? 'ok' : 'partial'}`);
    if (!ok) process.exitCode = 3;
  } catch (err) {
    await rest.patch('pipeline_runs', `run_id=eq.${runId}`, {
      status: 'failed',
      finished_at: new Date().toISOString(),
      output_counts: counts,
      notes: `board-continuation merge failed: ${String(err.message).slice(0, 450)}`,
    }, { returning: false }).catch(() => {});
    throw err;
  }

  if (reportPath) {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, `${L.join('\n')}\n`);
  }
}

// The ranged normalized-text read is the ONE piece of this script the anaphora
// pass also needs (scripts/enrich/inherit-anaphora-dates.js must prove the same
// merged ranges byte-for-byte before it reports a fragment as merge-eligible).
// Exported rather than copied so there is a single implementation of "locate
// the survivor's span in the filing and take the range from there".
module.exports = { fetchRange, readMergedRange, gitRef };

if (require.main === module) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
