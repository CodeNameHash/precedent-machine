// WP8 — LLM steps 3 (re-rank) and 4 (synthesis).
//
// No-fabrication contract: the LLM never produces quotes or citations. It
// only (a) picks which retrieved candidates are relevant and (b) writes the
// canonical-pattern synthesis + drafting notes *about* exemplars we hand it,
// referring to them as [1]..[n]. Citations (filing_version_id + char span)
// are attached programmatically from the event rows. If fewer than
// MIN_EXEMPLARS survive, the answer is labeled insufficient_corpus and no
// synthesis is attempted.

const { extractJson } = require('./parse');

const MIN_EXEMPLARS = 3;

const RERANK_SYSTEM = `You are re-ranking search results for an M&A drafting-canon question ("how does the corpus phrase X?"). You get a question and numbered candidate excerpts from SEC proxy Background sections. Reply with ONLY JSON: {"keep": [candidate numbers, best first]}.
Keep three kinds of candidate:
1. direct exemplars of the phrasing asked about;
2. close variants (same subject, different mechanics or hedge);
3. useful counter-examples on the same subject (the opposite outcome, phrased on the record) — a drafter comparing phrasings wants these.
Drop only candidates that merely share vocabulary or concern a different subject entirely. Keep at most 10. If nothing is on-subject, reply {"keep": []}.`;

function rerankPrompt(question, candidates) {
  const lines = candidates.map(
    (c, i) => `${i + 1}. [${c.doc.target} / ${c.doc.event_type}] "${String(c.doc.verbatim_span).replace(/\s+/g, ' ').slice(0, 300)}"`
  );
  return `Question: ${question}\n\nCandidates:\n${lines.join('\n')}`;
}

/** LLM re-rank: returns the kept subset (order = LLM's), falling back to the input on any parse failure. */
async function rerankWithLlm(backend, question, candidates) {
  if (candidates.length === 0) return candidates;
  try {
    const raw = await backend.complete({ system: RERANK_SYSTEM, prompt: rerankPrompt(question, candidates) });
    const { keep } = extractJson(raw);
    if (!Array.isArray(keep)) return candidates;
    const kept = keep
      .map((n) => candidates[Number(n) - 1])
      .filter(Boolean);
    return kept;
  } catch (err) {
    console.error(`canon rerank failed, keeping lexical order: ${err.message}`);
    return candidates;
  }
}

const SYNTH_SYSTEM = `You are an M&A drafting-canon assistant. You get an attorney's phrasing question and numbered exemplar passages quoted verbatim from real SEC proxy Background sections. Using ONLY those exemplars:
Reply with ONLY JSON:
{"canonical_pattern": "2-4 sentences describing how the corpus typically phrases this, citing exemplars as [1], [2]...",
 "drafting_notes": ["2-4 bullets on how the exemplars differ (triggers, hedges, who acts, defined terms), each citing [n]"],
 "confidence": "HIGH" | "MEDIUM" | "LOW",
 "confidence_reason": "one line: how many on-point exemplars back this"}
Never quote language that is not in the exemplars. Never cite an exemplar number that does not exist. If the exemplars only partially answer the question, say so in the notes.`;

function synthesisPrompt(question, exemplars) {
  const lines = exemplars.map((e, i) => {
    const d = e.doc;
    return `[${i + 1}] ${d.target} / ${d.acquirer} (${d.announce_date || 'n.d.'}), ${d.event_type}:\n"${String(d.verbatim_span).replace(/\s+/g, ' ')}"`;
  });
  return `Question: ${question}\n\nExemplars:\n\n${lines.join('\n\n')}`;
}

async function synthesizeWithLlm(backend, question, exemplars) {
  const raw = await backend.complete({ system: SYNTH_SYSTEM, prompt: synthesisPrompt(question, exemplars) });
  const parsed = extractJson(raw);
  const maxRef = exemplars.length;
  const refsOk = (s) => {
    const refs = String(s).match(/\[(\d+)\]/g) || [];
    return refs.every((r) => {
      const n = Number(r.slice(1, -1));
      return n >= 1 && n <= maxRef;
    });
  };
  const notes = Array.isArray(parsed.drafting_notes) ? parsed.drafting_notes.map(String) : [];
  if (!refsOk(parsed.canonical_pattern) || !notes.every(refsOk)) {
    throw new Error('synthesis cited a non-existent exemplar number');
  }
  return {
    canonical_pattern: String(parsed.canonical_pattern || ''),
    drafting_notes: notes,
    confidence: ['HIGH', 'MEDIUM', 'LOW'].includes(parsed.confidence) ? parsed.confidence : 'LOW',
    confidence_reason: String(parsed.confidence_reason || ''),
  };
}

module.exports = {
  MIN_EXEMPLARS,
  rerankWithLlm,
  synthesizeWithLlm,
  rerankPrompt,
  synthesisPrompt,
  RERANK_SYSTEM,
  SYNTH_SYSTEM,
};
