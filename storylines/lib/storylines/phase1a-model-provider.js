const { contentId } = require('./phase0-analysis');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertProviderResponse(response, metadata) {
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    throw new Error('MODEL_RESPONSE_INVALID');
  }
  const output = Object.hasOwn(response, 'output') ? response.output : response;
  if (!output || typeof output !== 'object' || Array.isArray(output)) {
    throw new Error('MODEL_OUTPUT_INVALID');
  }
  const usage = response.usage || metadata.usage || {};
  if ((response.provider && response.provider !== metadata.provider)
    || (response.model && response.model !== metadata.model)) {
    throw new Error('MODEL_RESPONSE_METADATA_MISMATCH');
  }
  for (const field of ['input_tokens', 'output_tokens']) {
    if (!Number.isFinite(usage[field]) || usage[field] < 0) throw new Error(`MODEL_USAGE_INVALID:${field}`);
  }
  const numericCost = Number.isFinite(usage.cost_usd) && usage.cost_usd >= 0;
  const unreportedCliCost = usage.cost_usd === null && usage.cost_basis === 'NOT_REPORTED_BY_CLI';
  if (!numericCost && !unreportedCliCost) throw new Error('MODEL_USAGE_INVALID:cost_usd');
  return {
    provider: metadata.provider,
    model: metadata.model,
    parameters: clone(metadata.parameters),
    output: clone(output),
    usage: clone(usage),
    ...(Array.isArray(response.diagnostics) ? { diagnostics: clone(response.diagnostics) } : {})
  };
}

function createModelProvider({ provider, model, parameters = {}, complete, usageFor = () => ({ input_tokens: 0, output_tokens: 0, cost_usd: 0 }) }) {
  if (![provider, model].every((value) => typeof value === 'string' && value.length > 0)) {
    throw new TypeError('MODEL_PROVIDER_METADATA_REQUIRED');
  }
  if (typeof complete !== 'function') throw new TypeError('MODEL_PROVIDER_COMPLETE_REQUIRED');
  let callCount = 0;
  return {
    provider,
    model,
    parameters: clone(parameters),
    get callCount() {
      return callCount;
    },
    async complete(request) {
      callCount += 1;
      const output = await complete(clone(request));
      return assertProviderResponse(output, {
        provider,
        model,
        parameters,
        usage: usageFor(clone(request), clone(output))
      });
    }
  };
}

function createRecordedReplayProvider(modelRuns) {
  if (!Array.isArray(modelRuns) || modelRuns.length === 0) throw new Error('RECORDED_MODEL_RUNS_REQUIRED');
  const records = new Map();
  for (const record of modelRuns) {
    if (record.status !== 'COMPLETED' || typeof record.request_digest !== 'string' || !record.response) {
      throw new Error('RECORDED_MODEL_RUN_INVALID');
    }
    if (records.has(record.request_digest)) throw new Error('RECORDED_MODEL_REQUEST_DUPLICATE');
    records.set(record.request_digest, clone(record.response));
  }
  let replayCallCount = 0;
  return {
    provider: 'recorded-response-replay',
    model: 'recorded',
    parameters: {},
    liveCallCount: 0,
    get replayCallCount() {
      return replayCallCount;
    },
    async complete(request) {
      replayCallCount += 1;
      const response = records.get(request.request_digest);
      if (!response) throw new Error(`RECORDED_RESPONSE_MISSING:${request.request_digest}`);
      return clone(response);
    }
  };
}

function modelRequestDigest(request) {
  const payload = clone(request);
  delete payload.request_digest;
  return contentId('model-request', payload);
}

module.exports = {
  createModelProvider,
  createRecordedReplayProvider,
  modelRequestDigest
};
