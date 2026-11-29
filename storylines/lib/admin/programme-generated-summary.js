const GENERATED_RESULT_STATE_KEYS = ['outcome', 'state', 'status', 'result'];
const GENERATED_MEMBER_KEYS = ['member_id', 'transaction_id', 'deal_id', 'id'];

function countGeneratedStates(value, counts) {
  if (Array.isArray(value)) {
    for (const item of value) countGeneratedStates(item, counts);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const maybeStateKey = GENERATED_RESULT_STATE_KEYS.find((key) => typeof value[key] === 'string');
  const hasMemberIdentity = GENERATED_MEMBER_KEYS.some((key) => key in value);
  if (maybeStateKey && hasMemberIdentity) {
    const state = value[maybeStateKey];
    counts[state] = (counts[state] || 0) + 1;
  }
  for (const nested of Object.values(value)) countGeneratedStates(nested, counts);
}

function summariseGeneratedArtifacts(payload) {
  if (!payload) return null;
  const outcomeCounts = {};
  for (const result of payload.results || []) countGeneratedStates(result.value, outcomeCounts);
  const allowedStates = new Set([...(payload.terminalOutcomes || []), ...(payload.nonTerminalOutcomes || [])]);
  const blockingStates = new Set(payload.nonTerminalOutcomes || []);
  const blockingCount = Object.entries(outcomeCounts)
    .filter(([key]) => blockingStates.has(key))
    .reduce((sum, [, count]) => sum + count, 0);
  const acceptedCount = Object.entries(outcomeCounts)
    .filter(([key]) => /^accepted?$/i.test(key))
    .reduce((sum, [, count]) => sum + count, 0);
  const memberCount = Object.values(outcomeCounts).reduce((sum, count) => sum + count, 0);
  const unknownStates = Object.entries(outcomeCounts)
    .filter(([key, count]) => count && !allowedStates.has(key))
    .map(([key, count]) => `${key} ${count}`);
  const malformedResultCount = (payload.results || []).filter((result) => !result.value || typeof result.value !== 'object').length;
  const unknownCount = unknownStates.reduce((sum, entry) => sum + Number(entry.split(' ').at(-1)), 0) + malformedResultCount;
  return {
    missing: payload.missing || [],
    resultCount: payload.resultCount || 0,
    validationError: payload.validationError || null,
    outcomeCounts,
    blockingCount,
    blockingStates: Object.entries(outcomeCounts)
      .filter(([key, count]) => blockingStates.has(key) && count)
      .map(([key, count]) => `${key} ${count}`),
    acceptedCount,
    memberCount,
    unknownStates,
    malformedResultCount,
    unknownCount,
    ready: Boolean(
      payload.plan &&
      payload.completion &&
      !(payload.missing || []).length &&
      !blockingCount &&
      !unknownCount &&
      payload.validatedReady
    )
  };
}

module.exports = {
  summariseGeneratedArtifacts
};
