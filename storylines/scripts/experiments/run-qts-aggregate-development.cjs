'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createFilePhase1AStore } = require('../../lib/storylines/phase1a-store');
const { contentId } = require('../../lib/storylines/phase0-analysis');
const { modelRequestDigest } = require('../../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider, createCodexCliTransport } = require('../../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../../lib/storylines/codex-cli-response-journal');
const { validateProcessValueForProfile } = require('../../lib/storylines/process-profile-runtime');
const { buildArgs } = require('./run-metsera-output-pilot.cjs');
const root = path.resolve(__dirname, '../..');
const directory = '.extract-runs/qts-aggregate-development-20261018';
const basis = '.extract-runs/qts-blackstone-2021-evaluation-first-pass-source-v1/prepared-two-run-v1/analysis';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const RULE = 'Do not convert a collective disclosure spanning multiple agreements or contacts into one signing or one contact, or invent separate counterparties, dates or individual events to fit a schema. Literal field quotations do not establish a single occurrence. Preserve disclosed aggregate counts, named members, period and restrictions in an existing concept only if that concept permits the meaning. If no existing concept permits it, retain these exact disclosed details in explicit unresolved references with exact current quotations and PARTIAL coverage. Do not silently drop material aggregate meaning. Prior-filing context does not authorise extracting a prior event absent from the current source. Keep reporting time separate from underlying event time; same-unit SOURCE_ANCHOR references must copy the exact complete target quotation.';

function prepare() {
  const store = createFilePhase1AStore({ directory: path.join(root, basis), readOnly: true });
  const saved = store.listModelRuns('analysis-run:e491bfa9ef073bc0c63f4685f7ccdcf9c7bac602f4f96c7c0a51217d2e970259')
    .find(row => row.model_run_id === 'model-run:5d6c97f7e75590df5715e7b6001fa1795be6c315704d73852505d7359afaf7ec');
  assert(saved);
  const parent = saved.request;
  assert.equal(parent.request_digest, modelRequestDigest(parent));
  const request = structuredClone(parent);
  const prompt = { template_id: parent.prompt_template.template_id,
    version: '1.0.0-aggregate-development.1', text: `${parent.prompt_template.text} ${RULE}` };
  request.prompt_template = { ...prompt, digest: contentId('prompt-template', prompt) };
  request.request_digest = modelRequestDigest(request);
  assert(Buffer.byteLength(JSON.stringify(request)) <= parent.extraction_profile.limits.max_extraction_request_bytes);
  const expected = { scope: 'ONE_KNOWN_AGGREGATE_SOURCE_UNIT_NOT_QUALIFICATION', expected_sent_to_model: false,
    required_meanings: ['three NDA parties including Blackstone', 'late 2019 to early 2021',
      'customary standstill restrictions', 'no dont-ask dont-waive provision', 'information sharing and additional discussions with two others'],
    prohibited: ['one signing combining all three parties', 'one contact combining both other parties',
      'invented individual parties or signing/contact dates', 'prior-only December2018 or February2019 events as new current-source facts',
      'empty output without explicit retained aggregate meaning'],
    acceptable_representation: 'Existing semantically fitting concepts or explicit source-quoted unresolved limitations with PARTIAL coverage' };
  return { parent, request, expected, original_response: saved.response,
    parent_model_run_id: saved.model_run_id };
}

async function main() {
  assert.equal(process.argv[2], '--run-max-one');
  const prepared = prepare(), dest = path.join(root, directory);
  fs.mkdirSync(dest, { mode: 0o700 });
  const write = (file, value) => fs.writeFileSync(path.join(dest, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const prior = JSON.parse(fs.readFileSync(path.join(root, '.extract-runs/metsera-narrative-support-review-preparation-20261018/execution.json')));
  const settings = { ...prior.settings, maxInputBytes: 262144,
    binaryPath: prior.provider_identity.provider_invocation.binary_path };
  const single = buildArgs('/ISOLATED_WORK', '/ISOLATED_WORK/final.json');
  const config = single.find(arg => arg.startsWith('model_providers.storylines_single_attempt='));
  assert(config && config.includes('request_max_retries=0,stream_max_retries=0,supports_websockets=false'));
  const sourceFiles = [basis + '/phase1a-analysis.json', basis + '/candidate-source-audit.json'];
  const source_hashes = Object.fromEntries(sourceFiles.map(file => [file, sha(fs.readFileSync(path.join(root, file)))]));
  const codeFiles = ['scripts/experiments/run-qts-aggregate-development.cjs', 'lib/storylines/codex-cli-model-provider.js',
    'lib/storylines/process-profile-runtime.js', 'scripts/experiments/run-metsera-output-pilot.cjs'];
  const code_hashes = Object.fromEntries(codeFiles.map(file => [file, sha(fs.readFileSync(path.join(root, file)))]));
  write('prepared.json', prepared);
  write('frozen.json', { maximum_calls: 1, retries: 0, settings, source_hashes, code_hashes,
    transport_provider_configuration: config, acceptance: false, publication: false, full_run_resume: false });
  const nativeTransport = createCodexCliTransport();
  const provider = createCodexCliModelProvider({ ...settings,
    journal: createFileCodexCliResponseJournal({ directory: path.join(dest, 'journal') }),
    transport: async input => {
      const args = [...input.args];
      args.splice(args.indexOf('project_doc_max_bytes=0') - 1, 0,
        '-c', 'model_provider="storylines_single_attempt"', '-c', config);
      write('transport.json', { args, provider_configuration: config, prompt_sha256: sha(input.stdin) });
      return nativeTransport({ ...input, args });
    } });
  write('invocation.json', provider.describeRequestIdentity(prepared.request));
  const start = Date.now();
  let result;
  try {
    const response = await provider.complete(prepared.request);
    write('response.json', response);
    const out = response.output;
    assert(Array.isArray(out.candidates) && Array.isArray(out.unresolved_references));
    for (const row of out.candidates) {
      assert(prepared.request.source_unit.text.includes(row.quotation));
      validateProcessValueForProfile(prepared.request.extraction_profile, row.concept_id, row.value);
    }
    for (const row of out.unresolved_references) assert(prepared.request.source_unit.text.includes(row.quotation));
    result = { structural_review: 'BASIC_CHECKS_PASS_NOT_SEMANTIC_ACCEPTANCE', candidates: out.candidates.length,
      unresolved_references: out.unresolved_references.length, usage: response.usage,
      source_review: 'PENDING_INDEPENDENT_REVIEW' };
  } catch (error) { result = { failure: error.message, source_review: 'NOT_PASSED' }; }
  assert(provider.liveCallCount <= 1);
  for (const [file, expected] of Object.entries(source_hashes)) assert.equal(sha(fs.readFileSync(path.join(root, file))), expected);
  write('result.json', { ...result, calls: provider.liveCallCount, elapsed_ms: Date.now() - start, retries: 0,
    prompt_scope: 'DEVELOPMENT_ONLY_STRUCTURAL_RANGE_AGGREGATE_INSTRUCTION',
    prompt_1_2_incompatibility: 'Legacy ordered-section 1.2 revision helper rejects this structural-range 2.3 prior-filing input; original structural rules retained.',
    acceptance: false, publication: false, qualification: false, original_sources_unchanged: true });
  process.stdout.write(JSON.stringify({ ...result, calls: provider.liveCallCount }) + '\n');
}
module.exports = { prepare };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
