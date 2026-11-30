'use strict';

const { validateMessage } = require('./anthropic-api-model');
const { validateResponse } = require('./claude-cli-model');
const { isFactLinesRequest } = require('./fact-lines');
const { ANTHROPIC_API_PROVIDER_ID, CLAUDE_CLI_PROVIDER_ID, DEEPSEEK_API_PROVIDER_ID } = require('./product-model-config');

// Successful provider records contain the original wire response. Decode
// them under the same contract as the live adapter, including a partial
// answer's continuation flag. A legacy record lacking completion evidence
// must be re-read before it can supply an answer.
function recordedFactLines(call, request) {
  if (!isFactLinesRequest(request)) return null;
  const raw = call.response;
  const cli = call.provider_id === CLAUDE_CLI_PROVIDER_ID;
  const api = call.provider_id === ANTHROPIC_API_PROVIDER_ID || call.provider_id === DEEPSEEK_API_PROVIDER_ID;
  if (!cli && !api && Array.isArray(raw?.proposals) && raw?.answer_lines
    && typeof raw.answer_lines.truncated === 'boolean' && !Array.isArray(raw.content)) {
    // In-process fixtures store the normalized answer directly.
    return { response: raw, provider_completion_confirmed: !raw.answer_lines.truncated };
  }
  if (!cli && !api) throw new Error('unknown JSON Lines provider');
  const stop = cli ? raw?.claude_completion?.stop_reason : raw?.stop_reason;
  const multipleCliBlocks = Number.isInteger(raw?.claude_completion?.text_blocks) && raw.claude_completion.text_blocks > 1;
  if (!['end_turn', 'max_tokens', 'stop_sequence'].includes(stop) && !(cli && stop == null && multipleCliBlocks)) {
    throw new Error('unknown JSON Lines completion state');
  }
  const { parsed } = cli ? validateResponse(raw, { lines: true }) : validateMessage(raw, { lines: true });
  return { response: parsed, provider_completion_confirmed: cli || stop === 'end_turn' };
}

module.exports = { recordedFactLines };
