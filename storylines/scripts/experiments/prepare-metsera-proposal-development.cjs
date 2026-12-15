'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { createPhase1AAnalysis, createMemoryPhase1AStore } = require('../../lib/storylines/phase1a-analysis');
const { DEAL_JUMP_PROCESS_PROFILE: PROFILE } = require('../../lib/storylines/phase2-deal-jump-profile');
const { createModelProvider } = require('../../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../../lib/storylines/codex-cli-model-provider');
const { saveExclusive, buildArgs } = require('./run-metsera-output-pilot.cjs');

const ROOT = path.resolve(__dirname, '../..');
const SOURCE = '.extract-runs/metsera-phase2-development-g79B5n';
const SETTINGS = Object.freeze({ model: 'gpt-6-astra', reasoning_effort: 'medium',
  timeout_ms: 600000, max_input_bytes: 262144, max_stdout_bytes: 1048576,
  max_stderr_bytes: 131072, max_calls: 2, calls_per_case: 1,
  request_retries: 0, stream_retries: 0, tools: false });
const CASES = [
  { id: 'pfizer', index: 16, prior: [14], checks: [
    'One August 11 Pfizer non-binding proposal. The common lead-in supplies the date and non-binding status.',
    'Up to $39 per share: $34 cash plus one non-tradeable CVR for up to $5 cash, dependent on milestones by specified deadlines. Maximum is not guaranteed consideration.',
    'Cash form does not establish payment timing. The non-CVR component must not be labelled UPFRONT without express evidence.',
    'Entities affiliated with ARCH Venture Partners and Validae Health, L.P., not the named firms themselves, must sign voting/support agreements as a proposed condition to signing.',
    'The constraint on additional value is Pfizer’s position, not a Board decision or permanent refusal to improve.',
    'Signing conditions and calculations link to this Pfizer proposal, not Party 2. Preserve separately stated negotiation content.'
  ] },
  { id: 'party2', index: 18, prior: [14, 16], checks: [
    'One August 11 Party 2 non-binding proposal, distinct from Pfizer. Common lead-in supports date and non-binding status.',
    'Up to $90 per share: $45 in an unspecified stock/cash mix plus one non-tradeable CVR for up to $45 in an unspecified stock/cash mix.',
    'Clinical development milestones have no specific deadlines. Neither the cash/stock proportions nor guaranteed maximum payment may be invented.',
    'The non-CVR component has no express payment timing. Do not label it UPFRONT merely because it is not the CVR.',
    'Draft exclusivity through September 15, 2025 at 9am Eastern is a proposed term, not entered exclusivity. Retain the free-standing business unit term.',
    'Pre-emption, limited expected improvement and willingness to engage only on a short execution timeframe belong to Party 2.',
    'Do not copy Pfizer’s affiliate voting/support signing condition into Party 2. Keep collective proposal label distinct from a third offer.'
  ] }
];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function prepare() {
  const bundlePath = path.join(ROOT, SOURCE, 'local-source-bundle.json');
  const originalBytes = fs.readFileSync(bundlePath);
  const loaded = loadLocalSourceBundle({ directory: path.join(ROOT, SOURCE) });
  const bundle = loaded.bundle;
  const journalPath = path.join(ROOT, SOURCE, 'cli-responses',
    'eca83f9c5538f6c8af7ac5656684a30dcf0f5772666518373180ade4df5d6602.json');
  const command = JSON.parse(fs.readFileSync(journalPath)).provider_invocation.binary_path;
  let transportCalls = 0;
  const identityProvider = createCodexCliModelProvider({ model: SETTINGS.model,
    reasoningEffort: SETTINGS.reasoning_effort, binaryPath: command,
    timeoutMs: SETTINGS.timeout_ms, maxInputBytes: SETTINGS.max_input_bytes,
    maxStdoutBytes: SETTINGS.max_stdout_bytes, maxStderrBytes: SETTINGS.max_stderr_bytes,
    transport: () => { transportCalls++; throw Error('PREPARATION_CANNOT_CALL_PROVIDER'); } });
  const cases = [];
  for (const spec of CASES) {
    const unit = bundle.source_units[spec.index];
    const prior = spec.prior.map(index => bundle.source_units[index]);
    assert.equal(hash(unit.text), unit.text_sha256);
    for (const source of prior) assert.equal(hash(source.text), source.text_sha256);
    const captured = [];
    const provider = createModelProvider({ provider: 'offline-request-capture', model: 'none',
      parameters: { live_call: false }, complete: async request => {
        captured.push(structuredClone(request));
        throw Error('PREPARATION_REQUEST_CAPTURED');
      } });
    const analysis = createPhase1AAnalysis({ sourceCore: loaded.sourceCore, provider,
      store: createMemoryPhase1AStore(), extractionProfile: PROFILE });
    const input = { transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
      extraction_profile_id: PROFILE.profile_id,
      extraction_prompt_version: '1.2.0', idempotency_key: 'aug11-proposal-development-' + spec.id,
      ordered_section: { section_id: 'aug11-proposal-development-' + spec.id,
        document_id: unit.document_id, start_byte: unit.start_byte, end_byte: unit.end_byte,
        source_unit_ids: [unit.source_unit_id], structural_segments: [] },
      prior_source_evidence: { version: 'storylines-phase1a-prior-source-context/1.0.0',
        sources: prior.map(source => ({ transaction_id: bundle.transaction_id,
          admission_set_id: bundle.admission_set_id, document_id: source.document_id,
          source_unit_id: source.source_unit_id, start_byte: source.start_byte,
          end_byte: source.end_byte, text_sha256: source.text_sha256 })) } };
    const started = await analysis.startStorylineAnalysis(input);
    await analysis.resumeStorylineAnalysis(started.analysis_run_id);
    assert.equal(captured.length, 1);
    const request = captured[0];
    assert.equal(request.prompt_template.version, '1.2.0');
    assert.deepEqual(request.extraction_profile, PROFILE);
    assert.equal(request.section_context.candidates.length, 0);
    assert.equal(request.section_context.prior_source_evidence.sources.length, prior.length);
    cases.push({ id: spec.id, input, request, source: { current: unit, prior },
      expected: { material_checks: spec.checks, checks_sent_to_model: false,
        common_checks: ['Every field has exact current or eligible prior support.',
          'Every same-unit SOURCE_ANCHOR matches exactly one target quotation.',
          'Empty or materially incomplete output fails source review.'],
        qualification: false, fact_acceptance: false, publication: false },
      execution: identityProvider.describeRequestIdentity(request) });
  }
  assert.equal(transportCalls, 0);
  assert.equal(identityProvider.liveCallCount, 0);
  assert.deepEqual(fs.readFileSync(bundlePath), originalBytes);
  return { source_path: path.relative(ROOT, bundlePath), source_sha256: hash(originalBytes),
    profile: PROFILE, prompt_version: '1.2.0', settings: SETTINGS,
    command, command_sha256: hash(fs.readFileSync(command)),
    args_template: buildArgs('/ISOLATED_WORK', '/ISOLATED_WORK/final.json'), cases, provider_calls: 0 };
}

async function freeze(directory) {
  directory = path.resolve(directory);
  assert(directory.startsWith(path.join(ROOT, '.extract-runs') + path.sep));
  assert(!fs.existsSync(directory));
  const prepared = await prepare();
  fs.mkdirSync(directory, { mode: 0o700 });
  const files = {};
  for (const item of prepared.cases) for (const key of ['input', 'request', 'source', 'expected', 'execution']) {
    const file = item.id + '.' + key + '.json';
    saveExclusive(path.join(directory, file), item[key]);
    files[file] = hash(fs.readFileSync(path.join(directory, file)));
  }
  const { cases, ...settings } = prepared;
  const dependencies = {};
  const visited = new Set();
  function visit(item) {
    if (!item || visited.has(item.filename) || !item.filename.startsWith(ROOT + path.sep)) return;
    visited.add(item.filename);
    dependencies[path.relative(ROOT, item.filename)] = hash(fs.readFileSync(item.filename));
    item.children.forEach(visit);
  }
  visit(module);
  const frozen = { schema: 'metsera-proposal-development/1.0.0', ...settings,
    cases: cases.map(item => item.id), files, executor_calls: 0,
    dependency_hashes: dependencies,
    source_form: 'ONE_CURRENT_UNIT_WITH_EXPLICIT_RAW_PRIOR_EVIDENCE',
    intake_profile_equivalence: false,
    original_runs: 'UNCHANGED', qualification: false, fact_acceptance: false, publication: false };
  saveExclusive(path.join(directory, 'frozen.json'), frozen);
  return { directory, frozen_sha256: hash(fs.readFileSync(path.join(directory, 'frozen.json'))),
    profile_version: prepared.profile.version, prompt_version: prepared.prompt_version, provider_calls: 0 };
}

module.exports = { prepare, freeze, CASES };
if (require.main === module) {
  assert.equal(process.argv[2], 'freeze');
  freeze(process.argv[3]).then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(error.stack); process.exitCode = 1;
  });
}
