#!/usr/bin/env node
// Phase-1 corpus scan for the positions + posturing layer (DATA-MODEL-V2 §9:
// "open term-key registry seeded from a corpus vocabulary scan").
//
// Two passes over the CURRENT mention spans (superseded rows excluded):
//   1. Deterministic keyword families (this file, data-driven) -> frequency +
//      one example span per family.
//   2. Optional LLM sweep (--llm): one call per deal over that deal's mention
//      spans, asking for term/posture vocabulary the keyword families missed.
//      Every proposed item must quote a verbatim snippet; snippets are
//      mechanically verified against the deal's spans (contains-guard
//      philosophy) before they are reported.
//
// Output: docs/reports/term-posture-vocabulary.md (+ JSON next to it).
// The approved registries then live in lib/resolve/taxonomy.js as data.
//
// Usage: node scripts/scan-term-posture-vocabulary.js [--llm] [--json]

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const fs = require('node:fs');
const path = require('node:path');
const { connectPg } = require('../lib/pg');

/* ---------------- deterministic keyword families ----------------
 * term families -> candidate term_key registry entries
 * posture families -> candidate posture_type registry entries
 * Each: { key, label, re, negRe? } — negRe vetoes a hit (e.g. "termination
 * fee" hits that are actually the reverse fee).
 */

const TERM_FAMILIES = [
  { key: 'price_per_share', label: 'Per-share consideration', re: /\$\d[\d,.]*(?:\d)?\s*(?:per|a)\s+share|per[- ]share (?:price|consideration|value|amount)/i },
  { key: 'aggregate_value', label: 'Aggregate deal value', re: /\$\d[\d,.]*\s*(?:billion|million)\b(?!\s*(?:termination|break|reverse))/i, negRe: /termination fee|break-?up fee|reverse/i },
  { key: 'consideration_mix', label: 'Cash/stock mix, exchange ratio', re: /all[- ]cash|all[- ]stock|cash and stock|stock[- ]for[- ]stock|exchange ratio|stock consideration|mix of cash|cash[- ]election|fixed[- ]value|fixed exchange/i },
  { key: 'cvr', label: 'Contingent value right / milestone consideration', re: /contingent value right|\bCVRs?\b|milestone payment|earn-?out/ },
  { key: 'collar', label: 'Collar on stock consideration', re: /\bcollar\b/i },
  { key: 'termination_fee', label: 'Company termination / break-up fee', re: /(?:termination|break-?up|break) fee/i, negRe: /reverse|regulatory (?:termination|break)/i },
  { key: 'reverse_termination_fee', label: 'Reverse / regulatory termination fee', re: /reverse (?:regulatory )?termination fee|regulatory (?:reverse )?termination fee|reverse (?:break-?up )?fee/i },
  { key: 'expense_reimbursement', label: 'Expense reimbursement', re: /expense reimbursement|reimburse(?:ment of)? .{0,40}expenses/i },
  { key: 'ticking_fee', label: 'Ticking fee', re: /ticking fee/i },
  { key: 'exclusivity', label: 'Exclusivity period / agreement', re: /exclusiv(?:ity|e)\b/i },
  { key: 'no_shop', label: 'No-shop / non-solicitation', re: /no-?shop|non-?solicit/i },
  { key: 'go_shop', label: 'Go-shop', re: /go-?shop/i },
  { key: 'window_shop', label: 'Window-shop', re: /window-?shop/i },
  { key: 'matching_rights', label: 'Matching rights / match period', re: /match(?:ing)? (?:rights?|period)|right to match|opportunity to match/i },
  { key: 'fiduciary_out', label: 'Fiduciary out / superior proposal', re: /fiduciary out|superior (?:proposal|offer)|fiduciary (?:duties|obligations?).{0,60}(?:terminat|withdraw|change)/i },
  { key: 'board_recommendation_change', label: 'Change of recommendation right', re: /change (?:of|in|its) recommendation|adverse recommendation|withdraw (?:its|the) recommendation/i },
  { key: 'mac_definition', label: 'MAC/MAE definition & carveouts', re: /[Mm]aterial [Aa]dverse (?:[Ee]ffect|[Cc]hange)|\bMAE\b|\bMAC\b(?![a-z])/ },
  { key: 'financing_condition', label: 'Financing condition (presence/absence)', re: /financing condition|conditioned (?:up)?on .{0,40}financing|not .{0,40}subject to .{0,40}financing/i },
  { key: 'financing_commitment', label: 'Financing commitments (debt/equity)', re: /commitment letter|debt financing|equity financing|equity commitment|bridge (?:loan|facility|financing)|fully financed|financing sources/i },
  { key: 'guarantee', label: 'Guarantee (sponsor/parent)', re: /limited guarant\w+|parent guarant\w+|\bguarant(?:ee|y|ies)\b/i },
  { key: 'escrow', label: 'Escrow / holdback', re: /\bescrow\b|holdback/i },
  { key: 'specific_performance', label: 'Specific performance', re: /specific performance/i },
  { key: 'antitrust_efforts', label: 'Antitrust / regulatory efforts covenant', re: /hell[- ]or[- ]high[- ]water|(?:reasonable )?best efforts.{0,80}(?:antitrust|regulatory|approvals?|clearance)|(?:antitrust|regulatory).{0,60}(?:efforts|covenant|undertaking|commitment)/i },
  { key: 'divestiture_cap', label: 'Divestiture / remedy cap', re: /divest\w*|remedial action|remedy package/i },
  { key: 'outside_date', label: 'Outside / end date', re: /outside date|end date|termination date|drop-?dead date|long-?stop date/i },
  { key: 'closing_conditions', label: 'Closing conditions (other)', re: /conditions? to (?:the )?closing|closing conditions?|minimum (?:tender )?condition|majority of the minority/i },
  { key: 'due_diligence_scope', label: 'Due diligence access / scope / period', re: /due diligence/i },
  { key: 'voting_support', label: 'Voting / support agreement terms', re: /voting (?:and support )?agreement|support agreement|voting commitment/i },
  { key: 'rollover', label: 'Equity rollover', re: /roll(?:ing)? over|rollover/i },
  { key: 'management_retention', label: 'Management retention / employment terms', re: /retention (?:bonus|program|awards?|agreements?)|employment agreement|severance/i },
  { key: 'treatment_of_awards', label: 'Treatment of equity awards', re: /(?:stock )?options?.{0,40}(?:vest|convert|cash(?:ed)? out|cancel)|restricted stock|RSUs?\b|equity awards?/i },
  { key: 'dividend_policy', label: 'Dividends pending closing', re: /dividend/i },
  { key: 'nda_standstill', label: 'Standstill (in NDA or otherwise)', re: /standstill/i },
  { key: 'dont_ask_dont_waive', label: "Don't-ask-don't-waive", re: /don'?t[- ]ask[,]?[- ]don'?t[- ]waive/i },
  { key: 'confidentiality_terms', label: 'Confidentiality agreement terms', re: /confidentiality agreement|non-?disclosure agreement|clean[- ]team/i },
  { key: 'appraisal_rights', label: 'Appraisal / dissenters rights', re: /appraisal rights|dissenters'? rights/i },
  { key: 'proration', label: 'Proration / election mechanics', re: /prorat\w+|election deadline/i },
  { key: 'premium', label: 'Premium (stated)', re: /premium of|premium to|% premium|percent premium/i },
];

const POSTURE_FAMILIES = [
  { key: 'walk_away_threat', label: 'Threat to walk away / terminate discussions', re: /walk away|walked away|(?:would|prepared to|willing to) (?:terminate|cease|end|discontinue|abandon) (?:the |all |its )?(?:discussions|negotiations|process|participation|pursuit)|withdraw (?:from the process|its (?:proposal|offer|interest))|no longer (?:interested|willing to|prepared to)|cease (?:discussions|negotiations|further)/i },
  { key: 'deadline_ultimatum', label: 'Deadline / expiring offer', re: /(?:proposal|offer) (?:would|will) (?:expire|be withdrawn|terminate|lapse)|expir(?:e[sd]?|ing|ation) (?:of (?:its|the|their) (?:proposal|offer)|at|on) |respond (?:by|no later than)|deadline (?:of|for)|by the end of the (?:day|week)|only (?:remain open|be available) (?:until|through)/i },
  { key: 'best_and_final', label: 'Best-and-final claim', re: /best and final|final (?:offer|proposal|price)\b|last,? best|would not (?:be (?:willing|prepared|able) to )?(?:increase|raise|improve|further increase)|no (?:further|additional) (?:increases?|room)|highest (?:price|offer) (?:it|they) (?:was|were) (?:willing|prepared)/i },
  { key: 'price_ceiling_claim', label: 'Price ceiling / cannot-justify claim', re: /(?:would|could) not (?:pay|offer|justify|support|go) (?:more than|above|higher|beyond)|maximum (?:price|value|amount) (?:it|they)|not (?:be )?in a position to (?:pay|offer|increase)|could not justify|stretch(?:ed)? (?:to|beyond)/i },
  { key: 'price_floor_demand', label: 'Price floor demand / not engage below', re: /would not (?:engage|be prepared to engage|transact|proceed|be interested) (?:in .{0,40})?(?:below|at|unless)|(?:at least|no less than|minimum of) \$\d|would (?:need|have) to (?:be|see|start with)/i },
  { key: 'competing_alternative_leverage', label: 'Leverage via competing bidders / alternatives', re: /other (?:interested )?(?:parties|bidders|potential (?:acquirers|buyers|counterparties))|(?:multiple|other|competing) (?:proposals|offers|indications|bids)|alternatives? (?:available|under consideration)|strategic alternatives (?:including|other than)|other strategic (?:options|alternatives)/i },
  { key: 'public_pressure', label: 'Pressure via public disclosure', re: /publicly (?:disclose|announce|release)|make (?:its|the|their) (?:proposal|offer|letter) public|public(?:ly)? (?:disclosed?|announcement of) (?:its|the|their) (?:proposal|offer)|open letter|press release (?:disclos|announc)/i },
  { key: 'take_it_or_leave_it', label: 'Take-it-or-leave-it / refusal to negotiate terms', re: /take[- ]it[- ]or[- ]leave[- ]it|not (?:negotiable|subject to negotiation)|refus(?:ed|al) to (?:negotiate|engage|discuss|consider)|declined? to (?:engage|negotiate|make a counter)|unwilling to (?:negotiate|engage|discuss)/i },
  { key: 'exclusivity_demand', label: 'Exclusivity as condition of proceeding', re: /(?:require|request|demand|insist)\w* (?:on |upon )?exclusiv|exclusivity (?:as a )?(?:condition|requirement|prerequisite)|condition(?:ed)? (?:up)?on exclusiv|only (?:proceed|continue|engage).{0,40}exclusiv/i },
  { key: 'urgency_pressure', label: 'Speed / certainty as pressure', re: /(?:speed|certainty) (?:of|to) (?:execution|closing|signing)|(?:sign|announce|execute).{0,30}(?:within|before|by) |expeditious\w*|accelerated (?:timeline|timetable|process)|move (?:quickly|swiftly|expeditiously)/i },
  { key: 'bypass_board_threat', label: 'Going hostile / direct-to-shareholders threat', re: /tender offer directly|directly to (?:the )?(?:shareholders|stockholders)|hostile|unsolicited (?:tender )?offer.{0,40}(?:directly|without)|nominate (?:directors|a slate)|proxy (?:contest|fight)/i },
  { key: 'improved_terms_signal', label: 'Signal of willingness to improve', re: /(?:would|might|could|prepared to) (?:be (?:willing|prepared) to )?(?:consider )?(?:increas|improv|rais)\w+ (?:its|the|their) (?:proposal|offer|price)|room to (?:increase|improve|move)|open to (?:a higher|improving|increasing)/i },
];

/* ---------------- scan machinery ---------------- */

function scanFamilies(spans, families) {
  const results = new Map(families.map((f) => [f.key, { ...f, count: 0, deals: new Set(), examples: [] }]));
  for (const s of spans) {
    for (const f of families) {
      if (!f.re.test(s.verbatim_span)) continue;
      if (f.negRe && f.negRe.test(s.verbatim_span) && !f.re.test(s.verbatim_span.replace(f.negRe, ''))) continue;
      const r = results.get(f.key);
      r.count += 1;
      r.deals.add(s.target);
      if (r.examples.length < 3) {
        r.examples.push({ target: s.target, event_type: s.event_type, id: s.id, span: s.verbatim_span });
      }
    }
  }
  return [...results.values()].sort((a, b) => b.count - a.count);
}

/* ---------------- LLM sweep ---------------- */

const SWEEP_SYSTEM = [
  'You are surveying SEC merger-proxy Background sections to build two vocabularies:',
  '(1) DEAL TERMS that parties take negotiating positions on (fees, exclusivity, MAC,',
  'financing, efforts covenants, consideration structure, guarantees, escrows, caps, etc.);',
  '(2) POSTURING moves (walk-away threats, deadlines/ultimatums, best-and-final claims,',
  'price ceilings, leverage from competing alternatives, public-disclosure pressure, etc.).',
  'You will be given verbatim narrative snippets from ONE deal. Respond STRICT JSON only:',
  '{"terms":[{"proposed_key":"snake_case","label":"...","quote":"<VERBATIM substring copied',
  'character-for-character from ONE snippet>"}],',
  '"postures":[{"proposed_key":"snake_case","label":"...","quote":"<verbatim substring>"}]}',
  'Only report items a lawyer would recognize as a negotiated term or a negotiating tactic.',
  'The quote MUST be copied exactly from a snippet — it will be checked mechanically.',
  'Skip anything already obvious (price per share, termination fee) unless the phrasing is unusual.',
].join(' ');

async function llmSweep(spansByDeal) {
  const { createLlmBackend } = require('../lib/extract/llm');
  const backend = createLlmBackend();
  console.error(`LLM sweep backend: ${backend.name} (${backend.model})`);
  const out = [];
  const tasks = [...spansByDeal.entries()].map(async ([target, spans]) => {
    // All of one deal's spans, numbered; cap ~90k chars to stay comfortable.
    let body = '';
    for (const s of spans) {
      const line = `[${s.id.slice(0, 8)}] ${s.verbatim_span.replace(/\s+/g, ' ')}\n`;
      if (body.length + line.length > 90000) break;
      body += line;
    }
    const prompt = `DEAL: ${target}\nSNIPPETS (verbatim, one per line):\n${body}\nRespond with the JSON object only.`;
    try {
      const raw = await backend.complete({ system: SWEEP_SYSTEM, prompt });
      const m = /\{[\s\S]*\}/.exec(raw);
      const parsed = m ? JSON.parse(m[0]) : null;
      if (!parsed) return console.error(`  ${target}: unparseable sweep reply`);
      const all = spans.map((s) => s.verbatim_span.replace(/\s+/g, ' ')).join('\n');
      for (const kind of ['terms', 'postures']) {
        for (const item of parsed[kind] || []) {
          if (!item || !item.quote || !item.proposed_key) continue;
          const verified = all.includes(String(item.quote).replace(/\s+/g, ' ').trim());
          out.push({ kind, target, verified, ...item });
        }
      }
      console.error(`  ${target}: sweep ok (${(parsed.terms || []).length} terms, ${(parsed.postures || []).length} postures)`);
    } catch (err) {
      console.error(`  ${target}: sweep FAILED ${err.message}`);
    }
  });
  await Promise.all(tasks);
  return out;
}

/* ---------------- report ---------------- */

function mdEscape(s) {
  return String(s).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

function familyTable(rows) {
  const lines = ['| key | label | mentions | deals | example (truncated) |', '|---|---|---|---|---|'];
  for (const r of rows) {
    const ex = r.examples[0] ? `${r.examples[0].target}: "${mdEscape(r.examples[0].span).slice(0, 160)}…"` : '—';
    lines.push(`| \`${r.key}\` | ${r.label} | ${r.count} | ${r.deals.size} | ${ex} |`);
  }
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const doLlm = args.includes('--llm');
  const c = await connectPg();
  const res = await c.query(`
    select e.id, e.event_type::text as event_type, e.verbatim_span, d.pm_target as target
    from events e join deals_local d on d.deal_id = e.deal_id
    where e.superseded_by_id is null and e.superseded_at is null
    order by d.pm_target, e.char_start`);
  await c.end();
  const spans = res.rows;
  console.error(`scanning ${spans.length} current mention spans across ${new Set(spans.map((s) => s.target)).size} deals`);

  const termRows = scanFamilies(spans, TERM_FAMILIES);
  const postureRows = scanFamilies(spans, POSTURE_FAMILIES);

  let sweep = [];
  if (doLlm) {
    const byDeal = new Map();
    for (const s of spans) {
      if (!byDeal.has(s.target)) byDeal.set(s.target, []);
      byDeal.get(s.target).push(s);
    }
    sweep = await llmSweep(byDeal);
  }

  const now = new Date().toISOString().slice(0, 10);
  const md = [];
  md.push(`# Term + posture vocabulary scan (Phase 1, positions layer)`);
  md.push('');
  md.push(`Generated ${now} by \`scripts/scan-term-posture-vocabulary.js\` over the ${spans.length} current mention spans (12-deal seed corpus, extractor v0.3.0). Method: deterministic keyword families${doLlm ? ' + one guarded LLM sweep per deal (quotes mechanically verified against spans; unverified quotes are marked and not trusted)' : ''}. This report seeds the \`term_key\` and \`posture_type\` registries in \`lib/resolve/taxonomy.js\` — the registries there are the reviewable source of truth.`);
  md.push('');
  md.push('## Deal-term vocabulary (keyword families)');
  md.push('');
  md.push(familyTable(termRows));
  md.push('');
  md.push('## Posturing vocabulary (keyword families)');
  md.push('');
  md.push(familyTable(postureRows));
  if (doLlm) {
    md.push('');
    md.push('## LLM sweep proposals (per deal, quote-verified)');
    md.push('');
    md.push('| kind | proposed_key | label | deal | quote verified | quote |');
    md.push('|---|---|---|---|---|---|');
    for (const p of sweep.sort((a, b) => a.kind.localeCompare(b.kind) || a.proposed_key.localeCompare(b.proposed_key))) {
      md.push(`| ${p.kind} | \`${p.proposed_key}\` | ${mdEscape(p.label || '')} | ${p.target} | ${p.verified ? 'yes' : 'NO'} | "${mdEscape(p.quote).slice(0, 140)}…" |`);
    }
  }
  md.push('');

  const outPath = path.join(__dirname, '..', 'docs', 'reports', 'term-posture-vocabulary.md');
  fs.writeFileSync(outPath, md.join('\n'));
  fs.writeFileSync(outPath.replace(/\.md$/, '.json'), JSON.stringify({ termRows: termRows.map(({ re, negRe, deals, ...r }) => ({ ...r, deals: [...deals] })), postureRows: postureRows.map(({ re, negRe, deals, ...r }) => ({ ...r, deals: [...deals] })), sweep }, null, 2));
  console.error(`wrote ${outPath}`);

  // Console summary
  for (const [name, rows] of [['TERMS', termRows], ['POSTURES', postureRows]]) {
    console.log(`\n=== ${name} ===`);
    for (const r of rows) console.log(`${String(r.count).padStart(5)}  ${r.key} (${r.deals.size} deals)`);
  }
}

main().catch((err) => {
  console.error(err.stack || err);
  process.exit(1);
});
