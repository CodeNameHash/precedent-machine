#!/usr/bin/env node
// FLAGSHIP acceptance check, end to end on LIVE data.
//
//   "How do people phrase turning down exclusivity?"
//     -> lib/query-nl compile()  (NL -> Query IR, concept_ref)
//     -> lib/query-exec execute() (IR -> cited rows, live head)
//
// Prints the compiled IR, the row count, every citation (deal, filing version,
// char range, span snippet) and the coverage block, so the answer can be
// audited against the filings rather than trusted.
//
// Read-only. Usage: node scripts/enrich/verify-flagship.js ["question"]
'use strict';

const { loadEnvLocal } = require('../resolve/env');
const { SupabaseRest } = require('../../lib/mapping/apply-rest');
const { compile } = require('../../lib/query-nl');
const { execute } = require('../../lib/query-exec');

const FLAGSHIP = 'How do people phrase turning down exclusivity?';

async function main() {
  const question = process.argv[2] || FLAGSHIP;
  const { url, key } = loadEnvLocal();
  const rest = new SupabaseRest(url, key);

  const compiled = await compile(question);
  console.log(`question: ${question}`);
  console.log(`compiled: ok=${compiled.ok !== false} concept_ref=${compiled.ir ? compiled.ir.concept_ref : null} kind=${compiled.ir ? compiled.ir.kind : null}`);
  if (!compiled.ir) {
    console.log(JSON.stringify(compiled, null, 2));
    process.exitCode = 2;
    return;
  }

  const dealNames = new Map(
    (await rest.selectAll('deals_local', 'select=deal_id,pm_target')).map((d) => [d.deal_id, d.pm_target])
  );
  const payload = await execute(compiled.ir, { client: rest });
  const rows = payload.rows || [];
  console.log(`rows: ${rows.length}`);
  rows.forEach((r, i) => {
    const c = r.citation || {};
    const span = (c.verbatim_span || '').replace(/\s+/g, ' ');
    const stated = ((r.record && r.record.value_text) || '').replace(/\s+/g, ' ');
    // Guard flags travel WITH the quote (M1 review): a served row that failed
    // the extraction guard must never look like a clean one.
    const flags = [
      `guard_passed=${c.guard_passed === undefined ? 'unknown' : c.guard_passed}`,
      c.unverified_reason ? `unverified_reason=${c.unverified_reason}` : null,
      r.stale_span ? 'stale_span=true' : null,
      r.date && r.date.fuzzy ? 'date_fuzzy=true' : null,
      r.requires_prior && r.requires_prior.satisfied_by_fuzzy_date ? 'prior_satisfied_by_fuzzy_date=true' : null,
      r.record && r.record.stance ? `stance=${r.record.stance}` : null,
    ].filter(Boolean).join(' | ');
    console.log(
      `\n[${i + 1}] ${dealNames.get(r.deal_id) || r.deal_id} | ${r.source}:${r.label.dimension}=${r.label.key} | branch ${r.branch}\n` +
        `    flags: ${flags}\n` +
        `    filing_version ${c.filing_version_id} chars ${c.char_start}-${c.char_end}\n` +
        `    stated: "${stated.slice(0, 120)}${stated.length > 120 ? '…' : ''}"\n` +
        `    span:   "${span.slice(0, 120)}${span.length > 120 ? '…' : ''}"`
    );
  });
  console.log(`\ncoverage: ${JSON.stringify(payload.coverage)}`);
  console.log(`release: ${JSON.stringify(payload.release)}`);
  if (payload.concept) console.log(`concept: ${payload.concept.key}@${payload.concept.version} (${payload.concept.status})`);
  if (!rows.length) process.exitCode = 4;
}

if (require.main === module) main().catch((e) => { console.error(e.stack || e.message); process.exitCode = 1; });
module.exports = { FLAGSHIP };
