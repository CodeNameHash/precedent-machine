const test = require('node:test');
const assert = require('node:assert/strict');
const provider = require('../lib/storylines/codex-cli-model-provider');
const notice = 'Code Mode is unavailable because code-mode host is disabled. Falling back to direct tools; enable `features.code_mode_host` and install `codex-code-mode-host`.';
const final = JSON.stringify({ candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } });
function events() {
  return [{ type: 'thread.started', thread_id: 'fixture' },
    { type: 'item.completed', item: { type: 'error', message: notice } },
    { type: 'turn.started' }, { type: 'item.completed', item: { type: 'agent_message', text: final } },
    { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, cache_write_input_tokens: 0,
      output_tokens: 1, reasoning_output_tokens: 0 } }];
}
const options = { nativeFinalState: 'PRESENT', nativeFinalResponse: final };
const encode = rows => rows.map(JSON.stringify).join('\n');

test('explicit1.2 classifies exact startup fallback without weakening legacy1.1', () => {
  assert.throws(() => provider.parseCodexJsonLines(encode(events()), options), /ERROR_ITEM_REFUSED/);
  const parsed = provider.parseCodexJsonLinesV1_2(encode(events()), options);
  assert.deepEqual(parsed.output, JSON.parse(final));
  assert.deepEqual(parsed.diagnostics, [{ code: 'CODE_MODE_HOST_DISABLED', state: 'FALLBACK_NO_TOOL_USE', phase: 'BEFORE_TURN' }]);
  assert.equal(provider.RESPONSE_PARSER_VERSION, 'storylines-codex-cli-jsonl/1.1.0');
  assert.equal(provider.RESPONSE_PARSER_VERSION_V1_2, 'storylines-codex-cli-jsonl/1.2.0');
});

test('fallback parser refuses duplicate, changed, during-turn errors and all tool events', () => {
  for (const change of [r => r.splice(2, 0, structuredClone(r[1])),
    r => { r[1].item.message += ' '; }, r => { r.splice(3, 0, r.splice(1, 1)[0]); },
    r => r.splice(3, 0, { type: 'item.completed', item: { type: 'command_execution', command: 'pwd' } }),
    r => r.splice(3, 0, { type: 'item.completed', item: { type: 'error', message: 'runtime failure' } }),
    r => { r[4] = { type: 'turn.failed' }; }]) {
    const rows = events(); change(rows);
    assert.throws(() => provider.parseCodexJsonLinesV1_2(encode(rows), options));
  }
  assert.throws(() => provider.parseCodexJsonLinesV1_2(encode(events()), { ...options, nativeFinalResponse: '{}' }));
  assert.throws(() => provider.parseCodexJsonLinesV1_2(encode(events()), { nativeFinalRequired: false }));
});

test('provider opt-in uses1.2 with recorded diagnostics and no default activation', async () => {
  const transport = async () => ({ exitCode: 0, stdout: encode(events()), stderr: '' });
  const nativeFinalReader = async () => ({ state: 'PRESENT', text: final });
  const request = { purpose: 'cross-unit-linkage', candidates: [], passages: [] };
  const legacy = provider.createCodexCliModelProvider({ transport, nativeFinalReader });
  await assert.rejects(legacy.complete(request), /ERROR_ITEM_REFUSED/);
  const explicit = provider.createCodexCliModelProvider({ transport, nativeFinalReader,
    responseParser: provider.parseCodexJsonLinesV1_2, parserVersion: provider.RESPONSE_PARSER_VERSION_V1_2 });
  const response = await explicit.complete(request);
  assert.equal(explicit.responseParserVersion, provider.RESPONSE_PARSER_VERSION_V1_2);
  assert.equal(response.diagnostics[0].state, 'FALLBACK_NO_TOOL_USE');
});
