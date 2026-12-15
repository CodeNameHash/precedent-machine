const { contentId } = require('./phase0-analysis');

const JOB_SCHEMA = 'storylines-ordinary-analysis-job/1.0.0';
const REQUEST_SCHEMA = 'storylines-ordinary-analysis-job-request/1.0.0';
const JOB_SCHEMA_V1_1 = 'storylines-ordinary-analysis-job/1.1.0';
const REQUEST_SCHEMA_V1_1 = 'storylines-ordinary-analysis-job-request/1.1.0';
const JOB_SCHEMA_V1_2 = 'storylines-ordinary-analysis-job/1.2.0';
const REQUEST_SCHEMA_V1_2 = 'storylines-ordinary-analysis-job-request/1.2.0';
const JOB_SCHEMA_V1_3 = 'storylines-ordinary-analysis-job/1.3.0';
const REQUEST_SCHEMA_V1_3 = 'storylines-ordinary-analysis-job-request/1.3.0';
const JOB_SCHEMA_V1_4 = 'storylines-ordinary-analysis-job/1.4.0';
const REQUEST_SCHEMA_V1_4 = 'storylines-ordinary-analysis-job-request/1.4.0';
const JOB_SCHEMA_V1_5 = 'storylines-ordinary-analysis-job/1.5.0';
const REQUEST_SCHEMA_V1_5 = 'storylines-ordinary-analysis-job-request/1.5.0';
const JOB_SCHEMA_V1_6 = 'storylines-ordinary-analysis-job/1.6.0';
const REQUEST_SCHEMA_V1_6 = 'storylines-ordinary-analysis-job-request/1.6.0';
const JOB_SCHEMA_V1_7 = 'storylines-ordinary-analysis-job/1.7.0';
const REQUEST_SCHEMA_V1_7 = 'storylines-ordinary-analysis-job-request/1.7.0';
const JOB_SCHEMA_V1_8 = 'storylines-ordinary-analysis-job/1.8.0';
const REQUEST_SCHEMA_V1_8 = 'storylines-ordinary-analysis-job-request/1.8.0';
const JOB_SCHEMA_V1_9 = 'storylines-ordinary-analysis-job/1.9.0';
const REQUEST_SCHEMA_V1_9 = 'storylines-ordinary-analysis-job-request/1.9.0';
const JOB_SCHEMA_V1_10 = 'storylines-ordinary-analysis-job/1.10.0';
const REQUEST_SCHEMA_V1_10 = 'storylines-ordinary-analysis-job-request/1.10.0';
const ASSESSMENT_PARTITIONS = new Set(['DEVELOPMENT', 'EVALUATION']);
const HEX_DIGEST = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const OUTCOME_CODES = Object.freeze({
  FAILED: Object.freeze(['ORDINARY_ANALYSIS_BINDING_DRIFT', 'ORDINARY_ANALYSIS_INPUT_INVALID',
    'ORDINARY_ANALYSIS_RUN_FAILED', 'ORDINARY_ANALYSIS_AUDIT_RECOVERY_EXHAUSTED']),
  RECOVERY_REQUIRED: Object.freeze(['ORDINARY_ANALYSIS_LEASE_EXPIRED', 'ORDINARY_ANALYSIS_LOCK_ACTIVE',
    'ORDINARY_ANALYSIS_LOCK_UNSAFE', 'ORDINARY_ANALYSIS_PROVIDER_STATE_UNCERTAIN',
    'ORDINARY_ANALYSIS_SAVED_RUN_ACTIVE']),
  PAUSED: Object.freeze(['ORDINARY_ANALYSIS_CLEAN_PAUSE'])
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function validIdentity(value) {
  return exactKeys(value, ['profile_id', 'version', 'contract_version', 'digest'])
    && SAFE_NAME.test(value.profile_id || '')
    && SAFE_NAME.test(value.version || '')
    && SAFE_NAME.test(value.contract_version || '')
    && HEX_DIGEST.test(value.digest || '');
}

function validateBinding(binding) {
  const prose = binding?.source_audit_profile_identity?.version === '2.7.0';
  const ownerContext = binding?.extraction_profile_identity?.contract_version === 'storylines-process-extraction/2.14.0';
  const recent = ownerContext || binding?.extraction_profile_identity?.contract_version === 'storylines-process-extraction/2.13.0';
  const processing = Object.hasOwn(binding || {}, 'candidate_proof_processing');
  const occurrence = recent || binding?.extraction_profile_identity?.contract_version === 'storylines-process-extraction/2.10.0';
  const selectedRole = Object.hasOwn(binding || {}, 'role_source_selection');
  const selectedPrompt = Object.hasOwn(binding || {}, 'extraction_prompt_version');
  const legacyKeys = ['host_id', 'source_bundle_id', 'extraction_profile_identity',
    'source_audit_profile_identity', 'runner_version', 'provider_settings_digest'];
  if (selectedPrompt) legacyKeys.push('extraction_prompt_version');
  if (selectedRole) legacyKeys.push('role_source_selection');
  if (processing) legacyKeys.push('candidate_proof_processing');
  const combined = exactKeys(binding, [...legacyKeys, 'assessment_partition', 'combined_source_bundle_id']);
  const designated = combined || exactKeys(binding, [...legacyKeys, 'assessment_partition']);
  if ((!exactKeys(binding, legacyKeys) && !designated)
    || ((occurrence || binding?.extraction_profile_identity?.contract_version === 'storylines-process-extraction/2.9.0') && !selectedRole)
    || (recent && !processing)
    || (selectedPrompt && (!designated || !(recent ? ['1.5.0'] : occurrence ? ['1.4.0'] : ['1.2.0', '1.3.0']).includes(binding.extraction_prompt_version)))
    || !SAFE_NAME.test(binding.host_id || '')
    || !/^local-source-bundle:[a-f0-9]{64}$/.test(binding.source_bundle_id || '')
    || (combined && !/^combined-local-source-bundle:[a-f0-9]{64}$/.test(binding.combined_source_bundle_id || ''))
    || !validIdentity(binding.extraction_profile_identity)
    || !validIdentity(binding.source_audit_profile_identity)
    || !SAFE_NAME.test(binding.runner_version || '')
    || !HEX_DIGEST.test(binding.provider_settings_digest || '')
    || (designated && !ASSESSMENT_PARTITIONS.has(binding.assessment_partition))) {
    throw new Error('ORDINARY_ANALYSIS_JOB_BINDING_INVALID');
  }
  if (processing && (!occurrence || binding.assessment_partition !== 'DEVELOPMENT'
    || !exactKeys(binding.candidate_proof_processing, ['version', 'mode'])
    || binding.candidate_proof_processing.version !== 'reported-occurrence-candidate-disposition/1'
    || binding.candidate_proof_processing.mode !== 'DEVELOPMENT')) throw new Error('ORDINARY_ANALYSIS_JOB_BINDING_INVALID');
  if (prose && (!ownerContext || !processing || !selectedRole
    || binding.assessment_partition !== 'DEVELOPMENT')) throw new Error('ORDINARY_ANALYSIS_JOB_BINDING_INVALID');
  if (selectedRole) {
    const profile = ownerContext ? require('./phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE
      : recent ? require('./phase2-recent-meeting-occurrence-profile').RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE
      : occurrence ? require('./phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE
      : require('./phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
    const selection = binding.role_source_selection;
    if (combined || binding.assessment_partition !== 'DEVELOPMENT' || binding.extraction_prompt_version !== (recent ? '1.5.0' : occurrence ? '1.4.0' : '1.3.0')
      || binding.extraction_profile_identity.profile_id !== profile.profile_id
      || binding.extraction_profile_identity.version !== profile.version
      || binding.extraction_profile_identity.contract_version !== profile.process_contract_version
      || binding.extraction_profile_identity.digest !== contentId('ordinary-analysis-profile', profile).split(':')[1]
      || !exactKeys(selection, ['version', 'selection_id', 'persistent_source_evidence'])
      || !['ordinary-role-source-selection/1', 'ordinary-role-source-selection/2'].includes(selection.version)
      || !/^role-source-retrieval:[a-f0-9]{64}$/.test(selection.selection_id || '')) {
      throw new Error('ORDINARY_ANALYSIS_JOB_BINDING_INVALID');
    }
    const audit = prose ? require('./phase1c-candidate-source-audit').PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE : null;
    if (occurrence && (selection.version !== 'ordinary-role-source-selection/2'
      || binding.source_audit_profile_identity.profile_id !== 'storylines-candidate-source-audit'
      || binding.source_audit_profile_identity.version !== (prose ? '2.7.0' : '2.1.0')
      || binding.source_audit_profile_identity.contract_version !== 'storylines-candidate-source-audit/2.1.0'
      || binding.source_audit_profile_identity.digest !== (prose
        ? contentId('ordinary-analysis-profile', audit).split(':')[1]
        : '7a1416120e23481f9d47021f500ff07ec339512dd24d92d25fa041d990ad1345'))) {
      throw new Error('ORDINARY_ANALYSIS_JOB_BINDING_INVALID');
    }
    if (selection.persistent_source_evidence !== null) {
      try { require('./persistent-source-evidence').assertPersistentSourceEvidenceOption(
        selection.persistent_source_evidence, profile, binding.extraction_prompt_version); }
      catch { throw new Error('ORDINARY_ANALYSIS_JOB_BINDING_INVALID'); }
    }
  }
  return designated;
}

function assertOrdinaryAnalysisOutcome(status, outcome) {
  let valid = false;
  if (status === 'READY') {
    valid = exactKeys(outcome, ['analysis_run_id', 'analysis_snapshot_id', 'candidate_source_audit_id',
      'completed_source_units', 'total_source_units'])
      && /^analysis-run:[a-f0-9]{64}$/.test(outcome.analysis_run_id || '')
      && /^analysis-snapshot:[a-f0-9]{64}$/.test(outcome.analysis_snapshot_id || '')
      && /^candidate-source-audit:[a-f0-9]{64}$/.test(outcome.candidate_source_audit_id || '')
      && Number.isSafeInteger(outcome.completed_source_units) && outcome.completed_source_units >= 0
      && Number.isSafeInteger(outcome.total_source_units) && outcome.total_source_units > 0
      && outcome.total_source_units === outcome.completed_source_units;
  } else if (['FAILED', 'RECOVERY_REQUIRED'].includes(status)) {
    valid = exactKeys(outcome, ['code']) && OUTCOME_CODES[status].includes(outcome.code);
  } else if (status === 'PAUSED') {
    valid = exactKeys(outcome, ['code', 'completed_source_units', 'total_source_units'])
      && OUTCOME_CODES.PAUSED.includes(outcome.code)
      && Number.isSafeInteger(outcome.completed_source_units) && outcome.completed_source_units >= 0
      && Number.isSafeInteger(outcome.total_source_units)
      && outcome.total_source_units >= outcome.completed_source_units;
  } else {
    valid = ['QUEUED', 'RUNNING'].includes(status) && outcome === null;
  }
  if (!valid) throw new Error('ORDINARY_ANALYSIS_JOB_OUTCOME_INVALID');
  return outcome;
}

function validOutcome(status, outcome) {
  try {
    assertOrdinaryAnalysisOutcome(status, outcome);
    return true;
  } catch {
    return false;
  }
}

function validClaim(job) {
  if (job.status !== 'RUNNING') return job.claim === null;
  return exactKeys(job.claim, ['claim_token', 'worker_id', 'host_id', 'provider_timeout_ms',
    'claimed_at', 'lease_expires_at'])
    && UUID.test(job.claim.claim_token || '')
    && SAFE_NAME.test(job.claim.worker_id || '')
    && job.claim.host_id === job.request.binding.host_id
    && Number.isSafeInteger(job.claim.provider_timeout_ms) && job.claim.provider_timeout_ms > 0
    && typeof job.claim.claimed_at === 'string' && !Number.isNaN(Date.parse(job.claim.claimed_at))
    && typeof job.claim.lease_expires_at === 'string'
    && Date.parse(job.claim.lease_expires_at) > Date.parse(job.claim.claimed_at);
}

function assertOrdinaryAnalysisJob(job) {
  const validSchemas = (job?.schema === JOB_SCHEMA && job?.request?.schema === REQUEST_SCHEMA)
    || (job?.schema === JOB_SCHEMA_V1_1 && job?.request?.schema === REQUEST_SCHEMA_V1_1)
    || (job?.schema === JOB_SCHEMA_V1_2 && job?.request?.schema === REQUEST_SCHEMA_V1_2)
    || (job?.schema === JOB_SCHEMA_V1_3 && job?.request?.schema === REQUEST_SCHEMA_V1_3)
    || (job?.schema === JOB_SCHEMA_V1_4 && job?.request?.schema === REQUEST_SCHEMA_V1_4)
    || (job?.schema === JOB_SCHEMA_V1_5 && job?.request?.schema === REQUEST_SCHEMA_V1_5)
    || (job?.schema === JOB_SCHEMA_V1_6 && job?.request?.schema === REQUEST_SCHEMA_V1_6)
    || (job?.schema === JOB_SCHEMA_V1_7 && job?.request?.schema === REQUEST_SCHEMA_V1_7)
    || (job?.schema === JOB_SCHEMA_V1_8 && job?.request?.schema === REQUEST_SCHEMA_V1_8)
    || (job?.schema === JOB_SCHEMA_V1_9 && job?.request?.schema === REQUEST_SCHEMA_V1_9)
    || (job?.schema === JOB_SCHEMA_V1_10 && job?.request?.schema === REQUEST_SCHEMA_V1_10);
  const selectedRole = [JOB_SCHEMA_V1_5, JOB_SCHEMA_V1_6, JOB_SCHEMA_V1_7, JOB_SCHEMA_V1_8, JOB_SCHEMA_V1_9, JOB_SCHEMA_V1_10].includes(job?.schema);
  const selectedPrompt = job?.schema === JOB_SCHEMA_V1_4 || selectedRole;
  const combined = job?.schema === JOB_SCHEMA_V1_3
    || (selectedPrompt && Object.hasOwn(job?.request?.binding || {}, 'combined_source_bundle_id'));
  const retry = job?.schema === JOB_SCHEMA_V1_2
    || ((combined || selectedPrompt) && Object.hasOwn(job?.request?.public || {}, 'retry_of_job_id'));
  if (!exactKeys(job, ['schema', 'ordinary_analysis_job_id', 'request', 'status', 'version',
    'created_at', 'updated_at', 'claim', 'outcome'])
    || !validSchemas
    || !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(job.ordinary_analysis_job_id || '')
    || !exactKeys(job.request, ['schema', 'public', 'binding'])
    || !exactKeys(job.request.public, retry
      ? ['selection_key', 'request_nonce', 'retry_of_job_id'] : ['selection_key', 'request_nonce'])
    || !SAFE_NAME.test(job.request.public.selection_key || '')
    || !UUID.test(job.request.public.request_nonce || '')
    || (retry && !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(
      job.request.public.retry_of_job_id || ''))
    || !Number.isSafeInteger(job.version) || job.version < 0
    || !['QUEUED', 'RUNNING', 'PAUSED', 'READY', 'FAILED', 'RECOVERY_REQUIRED'].includes(job.status)
    || typeof job.created_at !== 'string' || Number.isNaN(Date.parse(job.created_at))
    || typeof job.updated_at !== 'string' || Number.isNaN(Date.parse(job.updated_at))
    || !validClaim(job) || !validOutcome(job.status, job.outcome)
    || (['QUEUED', 'RUNNING'].includes(job.status) && job.outcome !== null)) {
    throw new Error('ORDINARY_ANALYSIS_JOB_INVALID');
  }
  const designated = validateBinding(job.request.binding);
  if (designated !== [JOB_SCHEMA_V1_1, JOB_SCHEMA_V1_2, JOB_SCHEMA_V1_3, JOB_SCHEMA_V1_4, JOB_SCHEMA_V1_5, JOB_SCHEMA_V1_6, JOB_SCHEMA_V1_7, JOB_SCHEMA_V1_8, JOB_SCHEMA_V1_9, JOB_SCHEMA_V1_10].includes(job.schema)
    || [JOB_SCHEMA_V1_6, JOB_SCHEMA_V1_7].includes(job.schema) !== (job.request.binding.extraction_profile_identity.contract_version === 'storylines-process-extraction/2.10.0')
    || (job.schema === JOB_SCHEMA_V1_8) !== (job.request.binding.extraction_profile_identity.contract_version === 'storylines-process-extraction/2.13.0')
    || [JOB_SCHEMA_V1_9, JOB_SCHEMA_V1_10].includes(job.schema) !== (job.request.binding.extraction_profile_identity.contract_version === 'storylines-process-extraction/2.14.0')
    || (job.schema === JOB_SCHEMA_V1_10) !== (job.request.binding.source_audit_profile_identity.version === '2.7.0')
    || [JOB_SCHEMA_V1_7, JOB_SCHEMA_V1_8, JOB_SCHEMA_V1_9, JOB_SCHEMA_V1_10].includes(job.schema) !== Object.hasOwn(job.request.binding, 'candidate_proof_processing')
    || selectedRole !== Object.hasOwn(job.request.binding, 'role_source_selection')
    || selectedPrompt !== Object.hasOwn(job.request.binding, 'extraction_prompt_version')
    || combined !== Object.hasOwn(job.request.binding, 'combined_source_bundle_id')) {
    throw new Error('ORDINARY_ANALYSIS_JOB_INVALID');
  }
  if (job.ordinary_analysis_job_id !== contentId('ordinary-analysis-job', job.request)) {
    throw new Error('ORDINARY_ANALYSIS_JOB_ID_MISMATCH');
  }
  return job;
}

function createOrdinaryAnalysisRetryJob({ parent, ordinary_source_intake_id: intakeId,
  request_nonce: requestNonce, clock = () => new Date().toISOString() } = {}) {
  assertOrdinaryAnalysisJob(parent);
  const intake = /^ordinary-source-intake:([a-f0-9]{64})$/.exec(intakeId || '');
  if (!intake || parent.status !== 'FAILED'
    || parent.outcome?.code !== 'ORDINARY_ANALYSIS_RUN_FAILED'
    || parent.request.public.selection_key !== `intake/${intake[1]}`
    || !UUID.test(requestNonce || '') || requestNonce === parent.request.public.request_nonce) {
    throw new Error('ORDINARY_ANALYSIS_JOB_RETRY_INVALID');
  }
  const createdAt = clock();
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) {
    throw new Error('ORDINARY_ANALYSIS_JOB_CLOCK_INVALID');
  }
  const combined = Object.hasOwn(parent.request.binding, 'combined_source_bundle_id');
  const recent = parent.schema === JOB_SCHEMA_V1_8;
  const ownerContext = parent.schema === JOB_SCHEMA_V1_9;
  const prose = parent.schema === JOB_SCHEMA_V1_10;
  const processing = parent.schema === JOB_SCHEMA_V1_7;
  const occurrence = parent.schema === JOB_SCHEMA_V1_6;
  const selectedRole = parent.schema === JOB_SCHEMA_V1_5;
  const selectedPrompt = parent.schema === JOB_SCHEMA_V1_4;
  const request = { schema: prose ? REQUEST_SCHEMA_V1_10 : ownerContext ? REQUEST_SCHEMA_V1_9 : recent ? REQUEST_SCHEMA_V1_8 : processing ? REQUEST_SCHEMA_V1_7 : occurrence ? REQUEST_SCHEMA_V1_6 : selectedRole ? REQUEST_SCHEMA_V1_5 : selectedPrompt ? REQUEST_SCHEMA_V1_4 : combined ? REQUEST_SCHEMA_V1_3 : REQUEST_SCHEMA_V1_2,
    public: { selection_key: parent.request.public.selection_key, request_nonce: requestNonce,
      retry_of_job_id: parent.ordinary_analysis_job_id },
    binding: clone(parent.request.binding) };
  const job = { schema: prose ? JOB_SCHEMA_V1_10 : ownerContext ? JOB_SCHEMA_V1_9 : recent ? JOB_SCHEMA_V1_8 : processing ? JOB_SCHEMA_V1_7 : occurrence ? JOB_SCHEMA_V1_6 : selectedRole ? JOB_SCHEMA_V1_5 : selectedPrompt ? JOB_SCHEMA_V1_4 : combined ? JOB_SCHEMA_V1_3 : JOB_SCHEMA_V1_2,
    ordinary_analysis_job_id: contentId('ordinary-analysis-job', request), request,
    status: 'QUEUED', version: 0, created_at: createdAt, updated_at: createdAt,
    claim: null, outcome: null };
  return deepFreeze(assertOrdinaryAnalysisJob(job));
}

function createOrdinaryAnalysisJob({ request, catalogue, clock = () => new Date().toISOString() } = {}) {
  if (!exactKeys(request, ['selection_key', 'request_nonce'])
    || !SAFE_NAME.test(request.selection_key || '') || !UUID.test(request.request_nonce || '')) {
    throw new Error('ORDINARY_ANALYSIS_JOB_REQUEST_INVALID');
  }
  if (!catalogue || typeof catalogue.resolve !== 'function') {
    throw new Error('ORDINARY_ANALYSIS_JOB_CATALOGUE_REQUIRED');
  }
  const binding = catalogue.resolve(request.selection_key);
  if (binding == null) throw new Error('ORDINARY_ANALYSIS_SELECTION_UNKNOWN');
  const designated = validateBinding(binding);
  const combined = Object.hasOwn(binding, 'combined_source_bundle_id');
  const selectedPrompt = Object.hasOwn(binding, 'extraction_prompt_version');
  const selectedRole = Object.hasOwn(binding, 'role_source_selection');
  const occurrence = binding.extraction_profile_identity.contract_version === 'storylines-process-extraction/2.10.0';
  const recent = binding.extraction_profile_identity.contract_version === 'storylines-process-extraction/2.13.0';
  const ownerContext = binding.extraction_profile_identity.contract_version === 'storylines-process-extraction/2.14.0';
  const prose = binding.source_audit_profile_identity.version === '2.7.0';
  const processing = Object.hasOwn(binding, 'candidate_proof_processing');
  const resolvedRequest = {
    schema: prose ? REQUEST_SCHEMA_V1_10 : ownerContext ? REQUEST_SCHEMA_V1_9 : recent ? REQUEST_SCHEMA_V1_8 : processing ? REQUEST_SCHEMA_V1_7 : occurrence ? REQUEST_SCHEMA_V1_6 : selectedRole ? REQUEST_SCHEMA_V1_5 : selectedPrompt ? REQUEST_SCHEMA_V1_4 : combined ? REQUEST_SCHEMA_V1_3 : designated ? REQUEST_SCHEMA_V1_1 : REQUEST_SCHEMA,
    public: clone(request),
    binding: clone(binding)
  };
  const createdAt = clock();
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) {
    throw new Error('ORDINARY_ANALYSIS_JOB_CLOCK_INVALID');
  }
  const job = {
    schema: prose ? JOB_SCHEMA_V1_10 : ownerContext ? JOB_SCHEMA_V1_9 : recent ? JOB_SCHEMA_V1_8 : processing ? JOB_SCHEMA_V1_7 : occurrence ? JOB_SCHEMA_V1_6 : selectedRole ? JOB_SCHEMA_V1_5 : selectedPrompt ? JOB_SCHEMA_V1_4 : combined ? JOB_SCHEMA_V1_3 : designated ? JOB_SCHEMA_V1_1 : JOB_SCHEMA,
    ordinary_analysis_job_id: contentId('ordinary-analysis-job', resolvedRequest),
    request: resolvedRequest,
    status: 'QUEUED',
    version: 0,
    created_at: createdAt,
    updated_at: createdAt,
    claim: null,
    outcome: null
  };
  return deepFreeze(assertOrdinaryAnalysisJob(job));
}

module.exports = { JOB_SCHEMA_V1_10, REQUEST_SCHEMA_V1_10, JOB_SCHEMA, JOB_SCHEMA_V1_1, JOB_SCHEMA_V1_2, JOB_SCHEMA_V1_3, JOB_SCHEMA_V1_4, JOB_SCHEMA_V1_5, JOB_SCHEMA_V1_6, JOB_SCHEMA_V1_7, JOB_SCHEMA_V1_8, JOB_SCHEMA_V1_9, REQUEST_SCHEMA_V1_9, REQUEST_SCHEMA_V1_8, REQUEST_SCHEMA_V1_7, REQUEST_SCHEMA_V1_6, OUTCOME_CODES, REQUEST_SCHEMA,
  REQUEST_SCHEMA_V1_1, REQUEST_SCHEMA_V1_2, REQUEST_SCHEMA_V1_3, REQUEST_SCHEMA_V1_4, REQUEST_SCHEMA_V1_5, assertOrdinaryAnalysisJob,
  assertOrdinaryAnalysisOutcome, createOrdinaryAnalysisJob, createOrdinaryAnalysisRetryJob };
