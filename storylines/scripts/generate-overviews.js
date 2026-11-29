#!/usr/bin/env node
// WP6: generate per-deal AI overviews (3-5 key takeaways, each citing the
// event ids it rests on) via the existing WP3 LLM backend. Idempotent upsert
// into deal_overviews. Usage:
//   node scripts/generate-overviews.js [--deal <deal_id>] [--force]

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { getLocalClient } = require('../lib/db');
const { createLlmBackend } = require('../lib/extract/llm');

const GENERATOR_VERSION = 'overview-v0.1.0';

const SYSTEM = `You are an M&A associate summarizing the negotiation history of a public-company deal for a partner. You are given extracted events (with ids) and fired storyline patterns from the target's SEC proxy Background section.

Produce STRICT JSON only — no prose, no markdown fences:
{"takeaways": [{"text": "...", "event_ids": ["..."]}]}

Rules:
- 3 to 5 takeaways. Each is one to two sentences, specific and factual: process shape, competition, price movement, conflicts, unusual features.
- Every takeaway cites the event ids (from the provided list) that support it in "event_ids". Cite 1-4 events each. Only use ids from the list.
- If something notable is an ABSENCE (no competing bidder, no market check), say so; cite the closest relevant events or use an empty array.
- No speculation beyond the provided events. US spelling. No emojis.`;

function buildPrompt(deal, events, storylines) {
  const lines = events.map((e) => {
    const summary = (e.narrative_summary || e.verbatim_span || '').slice(0, 220);
    return `${e.id} | ${e.date_start || 'undated'} | ${e.event_type} | ${summary}`;
  });
  const stories = storylines.map((s) => `- ${s.rule_name}: ${s.headline}`);
  return [
    `Deal: ${deal.pm_target} acquired by ${deal.pm_acquirer} (announced ${deal.pm_announce_date}, sector ${deal.pm_sector}).`,
    '',
    `Events (id | date | type | summary):`,
    ...lines,
    '',
    stories.length ? `Fired storylines:\n${stories.join('\n')}` : 'Fired storylines: none.',
    '',
    'Return the JSON now.',
  ].join('\n');
}

function parseTakeaways(raw, validIds) {
  let text = raw.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('{');
  if (start > 0) text = text.slice(start);
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed.takeaways) || parsed.takeaways.length === 0) {
    throw new Error('no takeaways array');
  }
  return parsed.takeaways.slice(0, 5).map((t) => ({
    text: String(t.text || '').trim(),
    event_ids: (Array.isArray(t.event_ids) ? t.event_ids : []).filter((id) => validIds.has(id)),
  })).filter((t) => t.text);
}

async function generateForDeal(c, backend, deal, force) {
  if (!force) {
    const { data: existing } = await c
      .from('deal_overviews')
      .select('deal_id, generator_version')
      .eq('deal_id', deal.deal_id)
      .maybeSingle();
    if (existing && existing.generator_version === GENERATOR_VERSION) {
      return { deal: deal.pm_target, status: 'skipped (exists)' };
    }
  }

  const { data: events, error: eErr } = await c
    .from('events')
    .select('id, date_start, event_type, narrative_summary, verbatim_span, hallucination_check_passed')
    .eq('deal_id', deal.deal_id)
    .is('superseded_by_id', null)
    .is('superseded_at', null)
    .order('date_start', { ascending: true, nullsFirst: false })
    .limit(1000);
  if (eErr) throw new Error(eErr.message);
  if (!events || events.length === 0) {
    return { deal: deal.pm_target, status: 'skipped (0 events — extraction incomplete)' };
  }

  const { data: storylines } = await c
    .from('storylines')
    .select('rule_name, headline')
    .eq('deal_id', deal.deal_id)
    .is('superseded_by_id', null);

  const validIds = new Set(events.map((e) => e.id));
  const prompt = buildPrompt(deal, events, storylines || []);

  let takeaways;
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await backend.complete({ system: SYSTEM, prompt });
    try {
      const parsed = parseTakeaways(raw, validIds);
      // Hallucinated ids are filtered by parseTakeaways; if none survive the
      // overview is fully uncited — treat as a failed attempt and retry.
      if (!parsed.some((t) => t.event_ids.length > 0)) {
        throw new Error('no valid event_id citations survived filtering');
      }
      takeaways = parsed;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!takeaways) throw new Error(`unparseable overview for ${deal.pm_target}: ${lastErr.message}`);

  const { error: upErr } = await c.from('deal_overviews').upsert({
    deal_id: deal.deal_id,
    takeaways,
    model: `${backend.name}:${backend.model}`,
    event_count: events.length,
    storyline_count: (storylines || []).length,
    generator_version: GENERATOR_VERSION,
    generated_at: new Date().toISOString(),
  });
  if (upErr) throw new Error(upErr.message);
  const cited = takeaways.reduce((n, t) => n + t.event_ids.length, 0);
  return { deal: deal.pm_target, status: `ok (${takeaways.length} takeaways, ${cited} citations)` };
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const dealArg = args.includes('--deal') ? args[args.indexOf('--deal') + 1] : null;

  const c = getLocalClient();
  const backend = createLlmBackend();
  console.log(`backend: ${backend.name} (${backend.model}), generator ${GENERATOR_VERSION}`);

  let q = c.from('deals_local').select('*').order('pm_announce_date');
  if (dealArg) q = q.eq('deal_id', dealArg);
  const { data: deals, error } = await q;
  if (error) throw new Error(error.message);

  const results = await Promise.all(
    deals.map((deal) =>
      generateForDeal(c, backend, deal, force).catch((err) => ({
        deal: deal.pm_target,
        status: `ERROR: ${err.message.slice(0, 200)}`,
      }))
    )
  );
  for (const r of results) console.log(`${r.deal}: ${r.status}`);
  const failed = results.filter((r) => r.status.startsWith('ERROR')).length;
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
