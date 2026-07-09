// WP5 Level 4 — bounded LLM concept discovery.
// Samples high-perplexity spans + narrative summaries not attached to any
// storyline, asks the WP3 LLM backend (claude CLI / API, no OpenAI) to
// propose candidate event_types or rules. Output lands in concept_candidates
// with status='pending' — promotion is always a human decision.

const MAX_SAMPLES_EACH = 200;
const BATCH_SIZE = 40;

const SYSTEM = `You are an M&A disclosure analyst mining SEC proxy "Background of the Merger" extracts for recurring concepts the existing taxonomy misses. You respond with strict JSON only — no prose, no code fences.`;

function buildConceptPrompt({ samples, knownEventTypes, knownRules }) {
  const lines = samples.map((s, i) => `[${i}] (${s.source}) ${s.text.replace(/\s+/g, ' ').slice(0, 500)}`);
  const prompt = [
    `Known event types (do NOT re-propose these): ${knownEventTypes.join(', ')}`,
    `Known storyline rules (do NOT re-propose these): ${knownRules.join(', ')}`,
    '',
    'Below are extracts from merger background sections that either scored as',
    'phrasing anomalies or were not matched by any storyline rule. Propose 0-8',
    'candidate NEW concepts that recur or would be valuable to track:',
    '- kind "event_type": a discrete disclosable occurrence missing from the enum.',
    '- kind "rule": a cross-event pattern an M&A partner would want flagged.',
    'Only propose a concept if at least one extract is direct evidence for it.',
    '',
    'Respond with a JSON array of objects:',
    '{"kind": "event_type"|"rule", "name": "snake_case_name", "description": "...", "evidence_indices": [ints]}',
    'Return [] if nothing qualifies.',
    '',
    'EXTRACTS:',
    ...lines,
  ].join('\n');
  return { system: SYSTEM, prompt };
}

function parseConceptResponse(text) {
  let body = String(text || '').trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(body);
  if (fence) body = fence[1].trim();
  const start = body.indexOf('[');
  const end = body.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) return [];
  let parsed;
  try {
    parsed = JSON.parse(body.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (c) =>
      c &&
      ['event_type', 'rule'].includes(c.kind) &&
      typeof c.name === 'string' &&
      /^[a-z0-9_]+$/.test(c.name) &&
      Array.isArray(c.evidence_indices)
  );
}

/**
 * Pick the Level 4 sample set: up to maxEach high-perplexity spans and up to
 * maxEach narrative summaries from events no storyline rule touched.
 */
function selectSamples({ scoredSpans, events, storylineEventIds, maxEach = MAX_SAMPLES_EACH }) {
  const byPerplexity = [...scoredSpans].sort((a, b) => b.perplexity - a.perplexity).slice(0, maxEach);
  const highPerp = byPerplexity.map((s) => ({
    source: 'high_perplexity_span',
    event_id: s.id,
    text: s.text,
  }));
  const attached = storylineEventIds instanceof Set ? storylineEventIds : new Set(storylineEventIds);
  const unclustered = events
    .filter((e) => e.narrative_summary && !attached.has(e.id))
    .slice(0, maxEach)
    .map((e) => ({ source: 'unclustered_summary', event_id: e.id, text: e.narrative_summary }));
  return [...highPerp, ...unclustered];
}

/** Run discovery over the sample set in batches through the given backend. */
async function discoverConcepts({ backend, samples, knownEventTypes, knownRules, batchSize = BATCH_SIZE }) {
  const candidates = [];
  for (let i = 0; i < samples.length; i += batchSize) {
    const batch = samples.slice(i, i + batchSize);
    const { system, prompt } = buildConceptPrompt({ samples: batch, knownEventTypes, knownRules });
    const raw = await backend.complete({ system, prompt });
    for (const c of parseConceptResponse(raw)) {
      const evidence = c.evidence_indices
        .filter((n) => Number.isInteger(n) && n >= 0 && n < batch.length)
        .map((n) => batch[n]);
      if (!evidence.length) continue;
      candidates.push({
        kind: c.kind,
        name: c.name,
        description: String(c.description || ''),
        source: evidence[0].source,
        sample_event_ids: [...new Set(evidence.map((e) => e.event_id))],
        raw: c,
      });
    }
  }
  // Dedupe by (kind, name), merging evidence.
  const merged = new Map();
  for (const c of candidates) {
    const key = `${c.kind}:${c.name}`;
    if (merged.has(key)) {
      const prev = merged.get(key);
      prev.sample_event_ids = [...new Set([...prev.sample_event_ids, ...c.sample_event_ids])];
    } else {
      merged.set(key, c);
    }
  }
  return [...merged.values()];
}

module.exports = {
  buildConceptPrompt,
  parseConceptResponse,
  selectSamples,
  discoverConcepts,
  MAX_SAMPLES_EACH,
};
