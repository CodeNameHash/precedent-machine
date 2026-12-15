'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { prepare } = require('../scripts/experiments/prepare-narrative-support-review.cjs');
const { assertNarrativeSupportReview, recordNarrativeSupportReview } = require('../lib/storylines/narrative-support-review');
const { checkedHistoricalInvocationBase, describeCodexCliRequest, parseCodexJsonLines } = require('../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../lib/storylines/codex-cli-response-journal');
const directory = path.resolve(__dirname, '../.extract-runs/metsera-narrative-support-review-execution-20261018');
const hashes = {
  'response.json': '68ae8cee63530a11fe9378105cb66b0f90ed6abff118aa7b2a4895849068f642',
  'assessment.json': '1d8829042971916abb20c554ee3bd291f21619005cbc024ff6fa71f1a701334a',
  'result.json': '82268a1cd5d8a599d384d6ad2078ef9aa75259ece468913c7bf25e021b98030b'
};
function read(name) {
  const bytes = fs.readFileSync(path.join(directory, name));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hashes[name]);
  return JSON.parse(bytes);
}

test('retains the exact one-call Metsera result without accepting or qualifying it', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const { state } = prepare(), before = JSON.stringify(state);
  const assessment = read('assessment.json'), response = read('response.json'), result = read('result.json');
  assertNarrativeSupportReview({ state, assessment });
  assert.deepEqual(assessment.response, response);
  assert.equal(result.calls, 1);
  assert.equal(result.retries, 0);
  assert.equal(result.outcome, 'SUPPORTED_WITHIN_ELIGIBLE_INPUT');
  for (const name of ['human_acceptance', 'publication', 'qualification']) assert.equal(assessment[name], false);
  assert.equal(response.output.assertion_checks.length, 3);
  assert.equal(response.output.fact_coverage.length, 3);
  assert.equal(state.narrative_revisions[assessment.request.narrative_revision_id].support_status, 'DRAFT');
  assert.equal(JSON.stringify(state), before);
});

test('saved real response is recoverable from its journal without transport', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const { request } = prepare(), response = read('response.json');
  const configuration = require('../.extract-runs/metsera-narrative-support-review-preparation-20261018/execution.json');
  const {output_contract_version,output_contract_digest,provider_configuration,...base}=configuration.provider_identity.provider_invocation;
  assert.equal(base.binary_file_identity.resolved_path,fs.realpathSync(base.binary_path));
  const providerInvocationBase=checkedHistoricalInvocationBase(base,{...configuration.settings,binaryPath:base.binary_path});
  const described=describeCodexCliRequest(request,{providerInvocationBase,maxInputBytes:configuration.settings.maxInputBytes});
  assert.deepEqual({request_digest:described.requestIdentity,provider_invocation:described.providerInvocation},configuration.provider_identity);
  const reference=response.codex_cli_response_reference;
  assert.equal(reference.journal_configured,true);assert.equal(reference.request_digest,described.requestIdentity);
  assert.equal(response.request_digest,request.request_digest);
  const journal=createFileCodexCliResponseJournal({directory:path.join(directory,'journal')});
  const received=journal.readReceivedAttempt({attempt_id:reference.journal_attempt_id,request_digest:described.requestIdentity,
    provider_invocation:described.providerInvocation}).response;
  assert.equal(received.exit_code,0);
  const parsed=parseCodexJsonLines(received.stdout,{nativeFinalState:received.final_response_state,
    nativeFinalResponse:received.final_response,nativeFinalRequired:true});
  assert.deepEqual(parsed.output,response.output);assert.deepEqual(parsed.usage,response.usage);
  assert.deepEqual(parsed.diagnostics,response.diagnostics);
  assert.equal(response.parameters.output_contract_version,described.selectedContract.version);
  assert.equal(response.parameters.output_contract_digest,described.selectedContract.digest);
  assert.equal(response.provider,'codex-cli');assert.equal(response.model,configuration.settings.model);
  assert.deepEqual(response.parameters,{reasoning_effort:configuration.settings.reasoningEffort,live_call:true,
    actual_model_reporting:'NOT_REPORTED_BY_CLI',cost_reporting:'NOT_REPORTED_BY_CLI',
    output_contract_version:described.selectedContract.version,output_contract_digest:described.selectedContract.digest,
    permission_profile_version:providerInvocationBase.permission_profile_version,native_final_response:'REQUIRED',
    provider_configuration:described.providerInvocation.provider_configuration});
});

test('real result cannot lose coverage or acquire approval labels', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const { state } = prepare();
  for (const mutate of [
    a => { a.response.output.fact_coverage.pop(); },
    a => { a.human_acceptance = true; },
    a => { a.publication = true; },
    a => { a.qualification = true; },
    a => { a.request.assertions[0].text += ' The transaction closed.'; }
  ]) {
    const assessment = read('assessment.json');
    mutate(assessment);
    assert.throws(() => assertNarrativeSupportReview({ state, assessment }), /NARRATIVE/);
  }
});

test('real response refuses a different draft request instead of extending the passed check', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const { state, request } = prepare(), response = read('response.json');
  const changed = structuredClone(request);
  changed.assertions[0].text += ' The offer was binding.';
  assert.throws(() => recordNarrativeSupportReview({ state, request: changed, response,
    reviewed_at: read('assessment.json').reviewed_at }), /NARRATIVE/);
});
