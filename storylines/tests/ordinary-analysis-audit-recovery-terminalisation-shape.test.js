'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { contentId } = require('../lib/storylines/phase0-analysis');
const {
  createAuditRecoveryTerminalisationProof,
  validateAuditRecoveryTerminalisationProof,
  validateAuditRecoveryTerminalisation
} = require('../lib/storylines/ordinary-analysis-audit-recovery-terminalisation');

const hex = character => character.repeat(64);

function input() {
  const expectedRequest = {
    schema: 'storylines-ordinary-analysis-job-request/1.1.0',
    public: {
      selection_key: `intake/${hex('5')}`,
      request_nonce: '11111111-1111-4111-8111-111111111111'
    },
    binding: {
      host_id: 'local',
      source_bundle_id: `local-source-bundle:${hex('1')}`,
      extraction_profile_identity: {
        profile_id: 'extract', version: '2.1', contract_version: 'extract/2.1', digest: hex('2')
      },
      source_audit_profile_identity: {
        profile_id: 'audit', version: '2.1', contract_version: 'audit/2.1', digest: hex('3')
      },
      runner_version: 'runner/1', provider_settings_digest: hex('4'),
      assessment_partition: 'DEVELOPMENT'
    }
  };
  return {
    ordinary_analysis_job_id: contentId('ordinary-analysis-job', expectedRequest),
    expected_job_version: 9, expected_job_request: expectedRequest, expected_host_id: 'local',
    original_worker_state_record_sha256: hex('6'), original_worker_state_file_sha256: hex('7'),
    audit_run_id: `candidate-source-audit-run:${hex('8')}`,
    audit_batch_id: `candidate-source-audit-batch:${hex('9')}`,
    failed_model_run_id: `candidate-source-audit-model-run:${hex('a')}`,
    model_request_digest: `model-request:${hex('b')}`,
    provider_request_digest: hex('c'), provider_invocation_digest: hex('d'),
    original_attempt: {
      attempt_id: `codex-cli-attempt:${hex('e')}`, journal_record_sha256: hex('f'),
      journal_file_sha256: hex('0'), state: 'TRANSPORT_FAILED',
      failure_code: 'CODEX_CLI_TIMEOUT', exit_signal: 'SIGTERM', final_response_state: 'MISSING'
    },
    retry_attempt: {
      attempt_id: `codex-cli-attempt:${hex('1')}`,
      retry_of_attempt_id: `codex-cli-attempt:${hex('e')}`,
      journal_record_sha256: hex('2'), journal_file_sha256: hex('3'),
      state: 'TRANSPORT_FAILED', failure_code: 'CODEX_CLI_TIMEOUT',
      exit_signal: 'SIGTERM', final_response_state: 'MISSING'
    },
    exhausted_durable_reserved_calls: 273
  };
}

function resealProof(proof) {
  const body = structuredClone(proof);
  delete body.terminalisation_proof_id;
  return {
    terminalisation_proof_id:
      contentId('ordinary-analysis-audit-recovery-terminalisation-proof', body),
    ...body
  };
}

function validPair() {
  const proof = createAuditRecoveryTerminalisationProof(input());
  const job = {
    schema: 'storylines-ordinary-analysis-job/1.1.0',
    ordinary_analysis_job_id: proof.ordinary_analysis_job_id,
    request: structuredClone(proof.expected_job_request), status: 'FAILED', version: 10,
    created_at: '2026-09-08T12:00:00.000Z', updated_at: '2026-09-08T12:01:00.000Z',
    claim: null, outcome: { code: 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED' }
  };
  const body = {
    schema: 'storylines-ordinary-analysis-audit-recovery-terminalisation/1.0.0',
    proof, ordinary_analysis_job_id: proof.ordinary_analysis_job_id,
    prior_job_version: 9, resulting_job_version: 10,
    terminalised_at: job.updated_at, resulting_status: 'FAILED',
    resulting_outcome: structuredClone(job.outcome)
  };
  return {
    job,
    terminalisation: {
      terminalisation_id: contentId('ordinary-analysis-audit-recovery-terminalisation', body),
      ...body
    }
  };
}

function resealTerminalisation(terminalisation) {
  const body = structuredClone(terminalisation);
  delete body.terminalisation_id;
  return {
    terminalisation_id: contentId('ordinary-analysis-audit-recovery-terminalisation', body),
    ...body
  };
}

function mutateProof(mutator, reseal = true) {
  const proof = createAuditRecoveryTerminalisationProof(input());
  mutator(proof);
  return reseal ? resealProof(proof) : proof;
}

test('proof rejects missing and extra keys at every closed object level', () => {
  const cases = [
    ['proof missing', proof => { delete proof.audit_run_id; }],
    ['proof extra', proof => { proof.extra = true; }],
    ['original attempt missing', proof => { delete proof.original_attempt.state; }],
    ['original attempt extra', proof => { proof.original_attempt.extra = true; }],
    ['retry attempt missing', proof => { delete proof.retry_attempt.retry_of_attempt_id; }],
    ['retry attempt extra', proof => { proof.retry_attempt.extra = true; }]
  ];
  for (const [label, mutate] of cases) {
    assert.throws(() => validateAuditRecoveryTerminalisationProof(mutateProof(mutate)),
      undefined, label);
  }
});

test('proof rejects malformed identity, digest, state and count fields after resealing', () => {
  const cases = [
    ['schema', proof => { proof.schema = 'wrong'; }],
    ['resolution', proof => { proof.resolution = 'wrong'; }],
    ['job id', proof => { proof.ordinary_analysis_job_id = 'wrong'; }],
    ['job version zero', proof => { proof.expected_job_version = 0; }],
    ['job version fractional', proof => { proof.expected_job_version = 1.5; }],
    ['request', proof => { proof.expected_job_request = []; }],
    ['host id', proof => { proof.expected_host_id = '*'; }],
    ['request host link', proof => { proof.expected_host_id = 'other'; }],
    ['status', proof => { proof.expected_status = 'FAILED'; }],
    ['claim', proof => { proof.expected_claim = {}; }],
    ['outcome', proof => { proof.expected_outcome = { code: 'wrong' }; }],
    ['worker record hash', proof => { proof.original_worker_state_record_sha256 = 'x'; }],
    ['worker file hash', proof => { proof.original_worker_state_file_sha256 = 'x'; }],
    ['audit run id', proof => { proof.audit_run_id = 'x'; }],
    ['audit batch id', proof => { proof.audit_batch_id = 'x'; }],
    ['model run id', proof => { proof.failed_model_run_id = 'x'; }],
    ['model request digest', proof => { proof.model_request_digest = 'x'; }],
    ['provider request digest', proof => { proof.provider_request_digest = 'x'; }],
    ['provider invocation digest', proof => { proof.provider_invocation_digest = 'x'; }],
    ['exhausted count zero', proof => { proof.exhausted_durable_reserved_calls = 0; }],
    ['exhausted count fractional', proof => { proof.exhausted_durable_reserved_calls = 1.5; }]
  ];
  for (const [label, mutate] of cases) {
    assert.throws(() => validateAuditRecoveryTerminalisationProof(mutateProof(mutate)),
      undefined, label);
  }
  const reusable = mutateProof(proof => { proof.exhausted_durable_reserved_calls = 274; });
  assert.equal(validateAuditRecoveryTerminalisationProof(reusable), reusable);
});

test('proof rejects every malformed attempt field and broken linkage after resealing', () => {
  const cases = [];
  for (const attemptName of ['original_attempt', 'retry_attempt']) {
    cases.push(
      [`${attemptName} id`, proof => { proof[attemptName].attempt_id = 'x'; }],
      [`${attemptName} record hash`, proof => { proof[attemptName].journal_record_sha256 = 'x'; }],
      [`${attemptName} file hash`, proof => { proof[attemptName].journal_file_sha256 = 'x'; }],
      [`${attemptName} state`, proof => { proof[attemptName].state = 'FAILED'; }],
      [`${attemptName} failure`, proof => { proof[attemptName].failure_code = 'OTHER'; }],
      [`${attemptName} signal`, proof => { proof[attemptName].exit_signal = 'SIGKILL'; }],
      [`${attemptName} response`, proof => { proof[attemptName].final_response_state = 'PRESENT'; }]
    );
  }
  cases.push(
    ['retry link malformed', proof => { proof.retry_attempt.retry_of_attempt_id = 'x'; }],
    ['retry link unlinked', proof => {
      proof.retry_attempt.retry_of_attempt_id = `codex-cli-attempt:${hex('4')}`;
    }],
    ['attempt ids equal', proof => {
      proof.retry_attempt.attempt_id = proof.original_attempt.attempt_id;
    }]
  );
  for (const [label, mutate] of cases) {
    assert.throws(() => validateAuditRecoveryTerminalisationProof(mutateProof(mutate)),
      undefined, label);
  }
});

test('proof rejects a forged content identity', () => {
  const proof = createAuditRecoveryTerminalisationProof(input());
  proof.terminalisation_proof_id =
    `ordinary-analysis-audit-recovery-terminalisation-proof:${hex('0')}`;
  assert.throws(() => validateAuditRecoveryTerminalisationProof(proof));
});

test('terminalisation rejects missing and extra keys and a forged identity', () => {
  const cases = [
    ['missing', terminalisation => { delete terminalisation.resulting_status; }, true],
    ['extra', terminalisation => { terminalisation.extra = true; }, true],
    ['forged id', terminalisation => {
      terminalisation.terminalisation_id =
        `ordinary-analysis-audit-recovery-terminalisation:${hex('0')}`;
    }, false]
  ];
  for (const [label, mutate, reseal] of cases) {
    const pair = validPair();
    mutate(pair.terminalisation);
    if (reseal) pair.terminalisation = resealTerminalisation(pair.terminalisation);
    assert.throws(() => validateAuditRecoveryTerminalisation(pair), undefined, label);
  }
});

test('terminalisation and job validate only with exact identities, versions and state', () => {
  const terminalisationCases = [
    ['schema', receipt => { receipt.schema = 'wrong'; }],
    ['job id', receipt => { receipt.ordinary_analysis_job_id =
      `ordinary-analysis-job:${hex('0')}`; }],
    ['prior version', receipt => { receipt.prior_job_version = 8; }],
    ['resulting version', receipt => { receipt.resulting_job_version = 11; }],
    ['time', receipt => { receipt.terminalised_at = '2026-09-08T12:02:00.000Z'; }],
    ['status', receipt => { receipt.resulting_status = 'RECOVERY_REQUIRED'; }],
    ['outcome', receipt => { receipt.resulting_outcome = { code: 'wrong' }; }]
  ];
  for (const [label, mutate] of terminalisationCases) {
    const pair = validPair();
    mutate(pair.terminalisation);
    pair.terminalisation = resealTerminalisation(pair.terminalisation);
    assert.throws(() => validateAuditRecoveryTerminalisation(pair), undefined, label);
  }

  const jobCases = [
    ['job id', job => { job.ordinary_analysis_job_id = `ordinary-analysis-job:${hex('0')}`; }],
    ['request', job => { job.request.public.request_nonce =
      '22222222-2222-4222-8222-222222222222'; }],
    ['version', job => { job.version = 11; }],
    ['status', job => { job.status = 'RECOVERY_REQUIRED'; }],
    ['claim', job => { job.claim = { worker_id: 'worker' }; }],
    ['updated time', job => { job.updated_at = '2026-09-08T12:02:00.000Z'; }],
    ['outcome', job => { job.outcome = { code: 'ORDINARY_ANALYSIS_RUN_FAILED' }; }]
  ];
  for (const [label, mutate] of jobCases) {
    const pair = validPair();
    mutate(pair.job);
    assert.throws(() => validateAuditRecoveryTerminalisation(pair), undefined, label);
  }
});
