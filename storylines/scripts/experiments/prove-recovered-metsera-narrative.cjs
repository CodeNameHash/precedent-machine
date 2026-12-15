'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { generateGroundedNarrative, createGroundedNarrativeRequest } = require('../../lib/storylines/grounded-narrative-generation');
const { createCodexCliModelProvider, createCodexCliTransport } = require('../../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../../lib/storylines/codex-cli-response-journal');
const { appendGeneratedNarrativeRevision } = require('../../lib/storylines/ordinary-narrative-revision');

async function main() {
  const root = path.resolve(__dirname, '../..');
  const recovered = path.join(root, '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018');
  const output = path.join(recovered, 'generated-proof');
  assert.equal(fs.existsSync(output), false, 'One-shot proof already exists. Inspect its journal; do not start another call.');
  const parentPath = path.join(root, '.extract-runs/phase1c-preview-parent-v9.json');
  const parentBytes = fs.readFileSync(parentPath);
  const state = JSON.parse(parentBytes).state;
  const input = JSON.parse(fs.readFileSync(path.join(recovered, 'narrative-input.json')));
  assert.equal(input.facts.length, 3);
  assert.equal(input.narrative_input_id, 'narrative-input:8dcf70c21e3f0296f3cc543605db1214f062bc877ac4864ba45e928111ec54e1');
  fs.mkdirSync(output, { mode: 0o700 });
  const save = (name, value) => fs.writeFileSync(path.join(output, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const generated_at = new Date().toISOString();
  save('request.json', { generated_at, request: createGroundedNarrativeRequest(input) });
  const journal = createFileCodexCliResponseJournal({ directory: path.join(output, 'responses') });
  const transport = createCodexCliTransport();
  let calls = 0;
  const provider = createCodexCliModelProvider({ journal, transport: async invocation => {
    assert.equal(calls++, 0, 'Only one generation transport call is authorised');
    return transport(invocation);
  } });
  const result = await generateGroundedNarrative({ input, provider, generated_at });
  save('generated-result.json', result);
  const replayProvider = createCodexCliModelProvider({ journal, transport: async () => { throw new Error('Replay must not call the model'); } });
  const replay = await generateGroundedNarrative({ input, provider: replayProvider, generated_at });
  assert.deepEqual(replay, result);
  const command = { request_id: randomUUID(), expected_narrative_head_id: null,
    storyline_release_id: input.storyline_release_id, narrative_input: input,
    model_run: result.model_run, draft: result.draft, actor_id: 'codex-local-draft-proof', recorded_at: generated_at };
  const appended = appendGeneratedNarrativeRevision(state, command);
  assert.equal(appended.revision.support_status, 'DRAFT');
  assert.deepEqual(appended.state.releases, state.releases);
  const repeated = appendGeneratedNarrativeRevision(appended.state, command);
  assert.equal(repeated.replayed, true);
  assert.deepEqual(repeated.revision, appended.revision);
  assert.deepEqual(fs.readFileSync(parentPath), parentBytes);
  save('local-generated-revision.json', appended.revision);
  save('verification.json', { narrative_input_id: input.narrative_input_id,
    narrative_revision_id: appended.revision.narrative_revision_id,
    accepted_fact_count: input.facts.length, assertion_count: result.draft.assertions.length,
    generation_calls: provider.liveCallCount, replay_calls: replayProvider.replayCallCount,
    replay_live_calls: replayProvider.liveCallCount, support_check_calls: 0,
    semantic_review: result.draft.semantic_review, support_status: appended.revision.support_status,
    original_parent_sha256: createHash('sha256').update(parentBytes).digest('hex'),
    original_parent_unchanged: true, acceptance_changed: false, database_writes: 0,
    ordinary_ready_parent_available: false, full_deal_coverage: false });
  process.stdout.write(JSON.stringify({ output, assertion_count: result.draft.assertions.length,
    generation_calls: calls, replay_calls: replayProvider.replayCallCount }) + '\n');
}

main().catch(error => { process.stderr.write(error.stack + '\n'); process.exitCode = 1; });
