// Optional LLM assist for the three §4.2-sanctioned spots: R1 discourse-cue
// classification, R2 fuzzy reference matching, R3 version_kind. Uses the
// shared lib/extract/llm.js backend. Disabled unless DS_RESOLVE_LLM=1 —
// resolvers are deterministic-first and every assist answer is guarded:
//   - R1: the assigned date is always the anchor's guard-verified stated date;
//     the assist only answers "same occasion? yes/no".
//   - R3: the answer must be one of the four enum values.
// Any unparseable / low-confidence answer returns null, which callers treat
// as "no" (fall through to the deterministic path or the review queue) —
// never a guess. Synchronous callers: assists are resolved up-front in
// prepareAssist (batch), then answered from a cache.

const { createLlmBackend } = require('../extract/llm');

const SYSTEM = [
  'You are a resolver assistant for SEC merger-proxy Background-section analysis.',
  'Answer STRICT JSON only, no prose. When unsure, answer null — never guess.',
].join(' ');

function enabled() {
  return process.env.DS_RESOLVE_LLM === '1';
}

async function askJson(backend, prompt) {
  try {
    const raw = await backend.complete({ system: SYSTEM, prompt });
    const m = /\{[\s\S]*\}/.exec(raw);
    return m ? JSON.parse(m[0]) : null;
  } catch {
    return null;
  }
}

/**
 * Pre-answer assist questions for a deal (async), returning a synchronous
 * assist object for the pure resolvers. Pass the undated mentions plus their
 * candidate anchors (computed deterministically by the caller) and the
 * unclassified draft mentions.
 * @returns {Promise<{sameOccasion: Function, versionKind: Function}|null>}
 */
async function prepareAssist({ occasionPairs = [], versionMentions = [] } = {}) {
  if (!enabled()) return null;
  const backend = createLlmBackend();

  const occasionCache = new Map();
  await Promise.all(
    occasionPairs.map(async ({ mention, anchor }) => {
      const answer = await askJson(
        backend,
        [
          'Two verbatim spans from the same Background section.',
          `ANCHOR (dated ${anchor.date_start}): """${anchor.verbatim_span}"""`,
          `UNDATED: """${mention.verbatim_span}"""`,
          'Does the UNDATED span narrate something that happened AT THE SAME',
          'meeting/session/occasion as the ANCHOR span (so it inherits the anchor date)?',
          'Reply {"same_occasion": true|false|null, "confidence": 0..1}.',
        ].join('\n')
      );
      const key = `${mention.id}|${anchor.id}`;
      occasionCache.set(
        key,
        answer && answer.same_occasion === true && Number(answer.confidence) >= 0.8 ? true : null
      );
    })
  );

  const versionCache = new Map();
  await Promise.all(
    versionMentions.map(async (m) => {
      const answer = await askJson(
        backend,
        [
          'A verbatim span narrating an exchange of a transaction document:',
          `"""${m.verbatim_span}"""`,
          'Classify the document version: one of "initial_draft", "markup",',
          '"revised_draft", "execution", or null if the span does not say.',
          'Reply {"version_kind": <value>, "confidence": 0..1}.',
        ].join('\n')
      );
      const ok =
        answer &&
        ['initial_draft', 'markup', 'revised_draft', 'execution'].includes(answer.version_kind) &&
        Number(answer.confidence) >= 0.8;
      versionCache.set(m.id, ok ? answer.version_kind : null);
    })
  );

  return {
    sameOccasion: (mention, anchor) => occasionCache.get(`${mention.id}|${anchor.id}`) ?? null,
    versionKind: (mention) => versionCache.get(mention.id) ?? null,
  };
}

module.exports = { prepareAssist, enabled };
