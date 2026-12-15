'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { createPhase1AAnalysis } = require('../../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../../lib/storylines/codex-cli-model-provider');
const { deriveOrdinaryRoleSourceSelection } = require('../../lib/storylines/ordinary-role-source-selection');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE: profile } = require('../../lib/storylines/phase2-proposal-origin-profile');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const root = path.resolve(__dirname, '../..');
const sha = value => createHash('sha256').update(value).digest('hex');

async function verify(name = 'proposal-origin-ordinary-requests-20261019-v2') {
  assert(['proposal-origin-ordinary-requests-20261019-v2', 'proposal-origin-ordinary-requests-20261019-v2-profile210-qts-01',
    'proposal-origin-ordinary-requests-20261019-v2-profile210-qts-01-prompt14',
    'proposal-origin-ordinary-requests-20261019-v2-tiffany-02-prompt14'].includes(name));
  const expanded = name.includes('-profile210-qts-01');
  const prompt14 = name.endsWith('-prompt14');
  const promptVersion = prompt14 ? '1.4.0' : '1.3.0';
  const singleCase = expanded ? 'qts-01' : prompt14 ? 'tiffany-02' : null;
  const extractionProfile = expanded ? require('../../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE : profile;
  const directory = path.join(root, '.extract-runs', name);
  const pins = {};
  const read = file => { pins[file] = sha(fs.readFileSync(file)); return JSON.parse(fs.readFileSync(file)); };
  const receipt = read(path.join(directory, 'receipt.json'));
  const baseline = read(path.join(root, '.extract-runs/inphi-proposal-origin-development-20261019/frozen.json'));
  const results = [];
  assert.equal(receipt.results.length, singleCase ? 1 : 8);
  if (singleCase) assert.equal(receipt.results[0].case_key, singleCase);
  if (expanded) { assert.equal(receipt.extraction_profile_version, '2.10.0'); assert.equal(receipt.results[0].case_key, 'qts-01'); }
  assert.equal(receipt.selection_version, 'ordinary-role-source-selection/2');
  for (const row of receipt.results) {
    const deal = row.case_key.split('-')[0];
    const sourceDirectory = path.join(root, `.extract-runs/${deal}-selected-audit-source-package-20261019`);
    const loaded = loadLocalSourceBundle({ directory: sourceDirectory }), { bundle } = loaded;
    read(path.join(sourceDirectory, 'local-source-bundle.json'));
    const selected = deriveOrdinaryRoleSourceSelection({ directory: sourceDirectory, extractionProfile: profile,
      extractionPromptVersion: '1.3.0', assessmentPartition: 'DEVELOPMENT', selectionVersion: 'ordinary-role-source-selection/2' });
    const caseDirectory = path.join(directory, row.case_key);
    const saved = read(path.join(caseDirectory, 'request.json'));
    assert.equal(pins[path.join(caseDirectory, 'request.json')], row.request_sha256);
    const input = { transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
      extraction_prompt_version: promptVersion, ordered_section: bundle.ordered_section,
      extraction_profile_id: extractionProfile.profile_id, source_bundle_id: bundle.bundle_id,
      idempotency_key: `DIAGNOSTIC_EMPTY_PREFIX_${row.case_key}`,
      ...(selected.binding.persistent_source_evidence ? { persistent_source_evidence: selected.binding.persistent_source_evidence } : {}) };
    assert.deepEqual(read(path.join(caseDirectory, 'input.json')), input);
    let captured;
    const provider = createModelProvider({ provider: 'OFFLINE_DIAGNOSTIC_STUB', model: 'NO_MODEL', complete: async request => {
      if (request.sequence_index === row.current_source_index) { captured = request; throw Error('CAPTURE_ONLY'); }
      assert(request.sequence_index < row.current_source_index);
      return { candidates: [], unresolved_references: [], proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
    } });
    const engine = createPhase1AAnalysis({ sourceCore: loaded.sourceCore, provider, extractionProfile });
    const started = await engine.startStorylineAnalysis(input);
    await engine.resumeStorylineAnalysis(started.analysis_run_id);
    assert.deepEqual(captured, saved);
    assert.deepEqual(saved.section_context.candidates, []);
    assert.deepEqual(saved.section_context.unresolved_references, []);
    let encoded;
    const renderer = createCodexCliModelProvider({ ...baseline.settings, binaryPath: baseline.binary,
      transport: async invocation => { encoded = invocation.stdin; throw Error('OFFLINE_RENDER_ONLY'); } });
    await assert.rejects(renderer.complete(captured), /OFFLINE_RENDER_ONLY/);
    const encoding = read(path.join(caseDirectory, 'encoded-request-check.json'));
    assert.equal(sha(encoded), row.encoded_request_sha256);
    assert.equal(sha(encoded), encoding.stdin_sha256);
    assert.equal(Buffer.byteLength(encoded), row.encoded_request_bytes);
    results.push({ case_key: row.case_key, request_sha256: row.request_sha256,
      encoded_request_sha256: sha(encoded), clean_engine_request_equal: true,
      current_source_index: row.current_source_index, automatic_prior_source_indices: row.delivered_role_source_indices,
      candidate_context_count: 0, unresolved_context_count: 0 });
  }
  for (const [file, hash] of Object.entries(pins)) assert.equal(sha(fs.readFileSync(file)), hash);
  const destination = path.join(root, '.extract-runs', prompt14
    ? `proposal-origin-${expanded ? 'profile210-qts-01' : 'tiffany-02'}-prompt14-independent-isolation-20261019.json`
    : expanded ? 'proposal-origin-profile210-qts-01-independent-isolation-20261019.json' : 'proposal-origin-ordinary-requests-v2-independent-isolation-20261019.json');
  saveExclusive(destination, { schema: 'proposal-origin-request-isolation-review/1', reviewer_kind: 'INDEPENDENT_AGENT_SOURCE_REVIEW',
    input_hashes: pins, cases: results, evaluator_file_read: false, provider_calls: 0,
    finding: 'All saved requests and encoded transport inputs equal clean ordinary-engine output from canonical sources and automatic version2 role selection. No case-specific expected-answer text is added.',
    limitations: ['Cases and current source units were deliberately selected for diagnostic coverage.',
      'Prefix outputs are synthetic and empty. This is not a complete production run or an accuracy assessment.'],
    saved_originals_changed: false });
  return { destination, sha256: sha(fs.readFileSync(destination)), cases: results.length };
}
if (require.main === module) verify(process.argv[2]).then(console.log).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { verify };
