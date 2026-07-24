#!/usr/bin/env node
// step-6/7 enrichment: pull filing text + Background sections + current actions
// into a local scratch cache so the enrichment pass reasons over real text.
// PostgREST + Supabase Storage reads only. No writes.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { loadEnvLocal } = require('../resolve/env');
const { SupabaseRest } = require('../../lib/mapping/apply-rest');

const OUT = process.env.ENRICH_CACHE || path.join('/tmp/claude-0/-home-user-deal-storylines/e165ad2b-9b5d-51b2-8c7a-a91984e1cbd9/scratchpad', 'corpus');

async function fetchText(url, key, storageUrl) {
  const p = String(storageUrl).replace(/^storage:\/\//, '');
  const r = await fetch(`${url}/storage/v1/object/${p}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`storage ${p} -> ${r.status}`);
  return r.text();
}

async function main() {
  const { url, key } = loadEnvLocal();
  const rest = new SupabaseRest(url, key);
  fs.mkdirSync(OUT, { recursive: true });

  const deals = await rest.selectAll('deals_local', 'select=deal_id,pm_target,pm_acquirer,pm_announce_date&order=pm_target');
  const actions = await rest.selectAll('actions', 'superseded_by_id=is.null&superseded_at=is.null&select=*&order=deal_id,occurred_on,char_start');
  const parts = await rest.selectAll('action_participants', 'select=*&order=action_id');
  const actors = await rest.selectAll('actors', 'select=*');
  const fvs = await rest.selectAll('filing_versions', 'select=id,filing_id,char_count,normalized_text_url,section_map');
  const filings = await rest.selectAll('filings', 'select=*');

  const partsBy = new Map();
  for (const p of parts) { if (!partsBy.has(p.action_id)) partsBy.set(p.action_id, []); partsBy.get(p.action_id).push(p); }
  const actorById = new Map(actors.map((a) => [a.id, a]));
  const fvById = new Map(fvs.map((f) => [f.id, f]));

  fs.writeFileSync(path.join(OUT, 'actors.json'), JSON.stringify(actors, null, 1));
  fs.writeFileSync(path.join(OUT, 'filings.json'), JSON.stringify({ filings, filing_versions: fvs.map(({ section_map, ...r }) => ({ ...r, background: section_map && section_map.background })) }, null, 1));

  for (const d of deals) {
    const acts = actions.filter((a) => a.deal_id === d.deal_id);
    const slug = d.pm_target.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const fvIds = [...new Set(acts.map((a) => a.filing_version_id).filter(Boolean))];
    const dir = path.join(OUT, slug);
    fs.mkdirSync(dir, { recursive: true });

    for (const fvId of fvIds) {
      const fv = fvById.get(fvId);
      if (!fv) continue;
      const cache = path.join(dir, `${fvId}.txt`);
      if (!fs.existsSync(cache)) {
        const t = await fetchText(url, key, fv.normalized_text_url);
        fs.writeFileSync(cache, t);
      }
      const t = fs.readFileSync(cache, 'utf8');
      const bg = fv.section_map && fv.section_map.background;
      if (bg && bg.length === 2) {
        fs.writeFileSync(path.join(dir, `${fvId}.background.txt`), t.slice(bg[0], bg[1]));
        fs.writeFileSync(path.join(dir, `${fvId}.background.offsets.json`), JSON.stringify({ filing_version_id: fvId, start: bg[0], end: bg[1], char_count: fv.char_count }));
      }
    }

    const rows = acts.map((a) => ({
      id: a.id, type: a.action_type, on: a.occurred_on, date_kind: a.date_kind,
      lo: a.date_lo, hi: a.date_hi, channel: a.channel, valence: a.valence,
      agreement_type: a.agreement_type, document_stage: a.document_stage, cause: a.cause,
      attrs: a.attrs, fv: a.filing_version_id, cs: a.char_start, ce: a.char_end,
      ctx: [a.context_start, a.context_end], span: a.verbatim_span,
      guard: a.guard_passed, unverified_reason: a.unverified_reason,
      ev: a.extractor_version, rv: a.row_version,
      participants: (partsBy.get(a.id) || []).map((p) => ({
        pid: p.party_id, name: (actorById.get(p.party_id) || {}).canonical_name || (actorById.get(p.party_id) || {}).name || null,
        role: p.role, side: p.side, card: p.cardinality, cohort_note: p.cohort_note, prow: p.id,
      })),
    }));
    fs.writeFileSync(path.join(dir, 'actions.json'), JSON.stringify({ deal: d, count: rows.length, actions: rows }, null, 1));
    console.log(`${slug}: actions=${rows.length} filing_versions=${fvIds.length}`);
  }
  console.log('cache ->', OUT);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
