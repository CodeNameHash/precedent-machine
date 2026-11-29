'use strict';

// The product model for a run record, chosen by the provider its
// model_config names: the Claude CLI on a subscription, the Anthropic API
// (and DeepSeek's Anthropic-shaped endpoint, the same adapter under its own
// model config, 2026-10-23), or the Codex CLI for any other config. The
// hosted worker and the local Phase 5 runner build their model here.
//
// It sits above the three adapters so that none of them needs to know the
// others: it was createHostedProductModel in claude-cli-model.js, which made
// that adapter and anthropic-api-model.js require each other.

const { createAnthropicApiProductModel } = require('./anthropic-api-model');
const { createClaudeCliProductModel } = require('./claude-cli-model');
const { createCodexCliProductModel } = require('./codex-cli-model');
const { ANTHROPIC_API_PROVIDER_ID, CLAUDE_CLI_PROVIDER_ID, DEEPSEEK_API_PROVIDER_ID } = require('./product-model-config');

function createHostedProductModel(run) {
  const providerId = run?.model_config?.provider_id;
  if (providerId === CLAUDE_CLI_PROVIDER_ID) return createClaudeCliProductModel({ modelConfig: run.model_config });
  if (providerId === ANTHROPIC_API_PROVIDER_ID || providerId === DEEPSEEK_API_PROVIDER_ID) {
    return createAnthropicApiProductModel({ modelConfig: run.model_config });
  }
  return createCodexCliProductModel({ modelConfig: run?.model_config });
}

module.exports = { createHostedProductModel };
