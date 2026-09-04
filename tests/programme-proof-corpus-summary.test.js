const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { validateProofCorpusProposal } = require('../scripts/validate-programme-registers');

const rootDir = path.resolve(__dirname, '..');

function readProposal() {
  return JSON.parse(fs.readFileSync(path.join(rootDir, 'docs/core/PROOF-CORPUS-PROPOSAL.json'), 'utf8'));
}

test('proof corpus proposal accepts the current exact derived summary', () => {
  const proposal = readProposal();
  assert.doesNotThrow(() => validateProofCorpusProposal(proposal));
});

test('proof corpus proposal rejects stale total_transactions', () => {
  const proposal = readProposal();
  proposal.summary.total_transactions = 49;
  assert.throws(() => validateProofCorpusProposal(proposal), /summary count differs/);
});

test('proof corpus proposal rejects stale coverage_counts value', () => {
  const proposal = readProposal();
  proposal.summary.coverage_counts.repo_existing = 11;
  assert.throws(() => validateProofCorpusProposal(proposal), /coverage_counts value for repo_existing is stale/);
});

test('proof corpus proposal rejects missing coverage_counts key', () => {
  const proposal = readProposal();
  delete proposal.summary.coverage_counts.repo_existing;
  assert.throws(() => validateProofCorpusProposal(proposal), /coverage_counts must contain exactly these keys/);
});

test('proof corpus proposal rejects extra coverage_counts key', () => {
  const proposal = readProposal();
  proposal.summary.coverage_counts.extra_key = 1;
  assert.throws(() => validateProofCorpusProposal(proposal), /coverage_counts must contain exactly these keys/);
});

test('proof corpus proposal rejects stale source_state_counts value', () => {
  const proposal = readProposal();
  proposal.summary.source_state_counts.PROPOSED_NEEDS_W6A_VERIFICATION = 30;
  assert.throws(() => validateProofCorpusProposal(proposal), /source_state_counts value for PROPOSED_NEEDS_W6A_VERIFICATION is stale/);
});

test('proof corpus proposal rejects missing source_state_counts key', () => {
  const proposal = readProposal();
  delete proposal.summary.source_state_counts.PROPOSED_NEEDS_W6A_VERIFICATION;
  assert.throws(() => validateProofCorpusProposal(proposal), /source_state_counts must contain exactly these keys/);
});

test('proof corpus proposal rejects extra source_state_counts key', () => {
  const proposal = readProposal();
  proposal.summary.source_state_counts.EXTRA_STATE = 1;
  assert.throws(() => validateProofCorpusProposal(proposal), /source_state_counts must contain exactly these keys/);
});

test('proof corpus proposal rejects stale selection_sources value', () => {
  const proposal = readProposal();
  proposal.summary.selection_sources.other_coverage_selections = 31;
  assert.throws(() => validateProofCorpusProposal(proposal), /selection_sources value for other_coverage_selections is stale/);
});

test('proof corpus proposal rejects missing selection_sources key', () => {
  const proposal = readProposal();
  delete proposal.summary.selection_sources.a0007_additional_transactions;
  assert.throws(() => validateProofCorpusProposal(proposal), /selection_sources must contain exactly these keys/);
});

test('proof corpus proposal rejects extra selection_sources key', () => {
  const proposal = readProposal();
  proposal.summary.selection_sources.extra_key = 1;
  assert.throws(() => validateProofCorpusProposal(proposal), /selection_sources must contain exactly these keys/);
});

test('proof corpus proposal rejects stale A-0007 count', () => {
  const proposal = readProposal();
  proposal.summary.a0007_fixed_transactions.count = 9;
  assert.throws(() => validateProofCorpusProposal(proposal), /A-0007 count is stale/);
});

test('proof corpus proposal rejects missing A-0007 slug', () => {
  const proposal = readProposal();
  proposal.summary.a0007_fixed_transactions.slugs = proposal.summary.a0007_fixed_transactions.slugs.slice(0, -1);
  assert.throws(() => validateProofCorpusProposal(proposal), /A-0007 slug list is stale/);
});

test('proof corpus proposal rejects row set that no longer matches the fixed A-0007 slug set', () => {
  const proposal = readProposal();
  const row = proposal.transactions.find((transaction) => transaction.slug === 'redfin-rocket-2025');
  row.required_coverage_tags = row.required_coverage_tags.filter((tag) => tag !== 'pm_fixed_a0007');
  assert.throws(() => validateProofCorpusProposal(proposal), /rows must contain exactly the fixed A-0007 slug set/);
});
