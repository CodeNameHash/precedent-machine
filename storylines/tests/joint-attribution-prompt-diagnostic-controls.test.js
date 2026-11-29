'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { assertControls } = require('../scripts/experiments/execute-joint-attribution-prompt-diagnostic.cjs');
test('isolated prompt diagnostic requires explicit parser and one call without retries or acceptance', () => {
  const frozen = { diagnostic_kind: 'joint-attribution-prompt/1.5.0', maximum_calls: 1, retries: 0,
    response_parser: 'storylines-codex-cli-jsonl/1.2.0', acceptance: false, publication: false };
  assertControls(frozen);
  for (const patch of [{ diagnostic_kind: 'recent-meeting-context/3.2.0' }, { maximum_calls: 2 },
    { retries: 1 }, { response_parser: 'storylines-codex-cli-jsonl/1.1.0' }, { acceptance: true },
    { publication: true }]) assert.throws(() => assertControls({ ...frozen, ...patch }));
});
