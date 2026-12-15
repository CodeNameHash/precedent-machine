const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { CLARIFIED_PROCESS_PROFILE } = require('../lib/storylines/phase2-clarified-profile');
const { DEAL_JUMP_PROCESS_PROFILE, DEAL_JUMP_PROCESS_CONTRACT_VERSION,
  validateDealJumpProcessValue, isDealJumpProcessValueComplete }
  = require('../lib/storylines/phase2-deal-jump-profile');
const runtime = require('../lib/storylines/process-profile-runtime');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const { renderCandidateSourceAuditPrompt }
  = require('../lib/storylines/candidate-source-audit-prompt');
const { createCodexCliModelProvider }
  = require('../lib/storylines/codex-cli-model-provider');
const priorCssLoader = require.extensions['.css'];
require.extensions['.css'] = module => { module.exports = {}; };
const { processConceptTitle } = require('../components/storylines/ReadScopeView');
if (priorCssLoader) require.extensions['.css'] = priorCssLoader;
else delete require.extensions['.css'];
const { projectOrdinaryEventAccount }
  = require('../lib/storylines/ordinary-event-account');
const { resolveOrdinaryAnalysisProfiles, resolveOrdinaryAnalysisProfilesForBinding }
  = require('../lib/server/ordinary-analysis-profile-resolver');
const { ordinaryAnalysisProfileIdentity }
  = require('../lib/storylines/ordinary-analysis-worker');

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}

function binding(profile) {
  return { profile_id: profile.profile_id, version: profile.version,
    process_contract_version: profile.process_contract_version,
    occurrence_identity_version: profile.occurrence_identity_version,
    concepts_digest: crypto.createHash('sha256')
      .update(JSON.stringify(stable(profile.concepts))).digest('hex') };
}

function dealJump(overrides = {}) {
  return { approach_date: null, relative_time: 'after execution of the merger agreement',
    target: 'Target Corp.', approaching_party: 'Party B', signed_up_buyer: 'Party A',
    post_signing_basis: 'After execution of the Party A merger agreement, Party B approached Target Corp.',
    approach_description: 'Party B approached Target Corp. about a competing acquisition proposal.',
    conditions: [], signed_agreement_reference: { kind: 'SOURCE_ANCHOR',
      concept_id: 'process.signing', document_id: 'document:one',
      source_unit_id: 'source-unit:signing', evidence_span_id: 'evidence-span:signing' },
    related_event_references: [], ...overrides };
}

test('2.3 defines deal jump as a post-signing approach by a different party without changing 2.2', () => {
  assert.equal(DEAL_JUMP_PROCESS_PROFILE.version, '2.3.0');
  assert.equal(DEAL_JUMP_PROCESS_CONTRACT_VERSION, 'storylines-process-extraction/2.3.0');
  assert.equal(CLARIFIED_PROCESS_PROFILE.version, '2.2.0');
  assert.match(CLARIFIED_PROCESS_PROFILE.concepts['process.deal_jump'].semantics,
    /change from one transaction path or counterparty to another/);
  assert.match(DEAL_JUMP_PROCESS_PROFILE.concepts['process.deal_jump'].semantics,
    /approach to the target after signing by a party other than the signed-up buyer/);
  assert.match(DEAL_JUMP_PROCESS_PROFILE.concepts['process.deal_jump'].semantics,
    /completed switch, termination, winning bid or agreement.*not required/);
  assert.doesNotMatch(DEAL_JUMP_PROCESS_PROFILE.concepts['process.deal_jump'].semantics,
    /change from one transaction path/);
  assert.deepEqual(Object.keys(CLARIFIED_PROCESS_PROFILE.concepts['process.deal_jump'].value_schema),
    ['jump_date', 'relative_time', 'actor', 'from_subject', 'to_subject', 'disclosed_reason',
      'conditions', 'related_event_references']);
  assert.deepEqual(Object.keys(DEAL_JUMP_PROCESS_PROFILE.concepts['process.deal_jump'].value_schema),
    ['approach_date', 'relative_time', 'target', 'approaching_party', 'signed_up_buyer',
      'post_signing_basis', 'approach_description', 'conditions',
      'signed_agreement_reference', 'related_event_references']);
  assert.deepEqual(DEAL_JUMP_PROCESS_PROFILE.concepts['process.deal_jump'].completeness_rules,
    [{ type: 'DISTINCT_PARTIES', fields: ['target', 'approaching_party', 'signed_up_buyer'] }]);
});

test('2.3 keeps uncertainty but requires distinct identities and source-backed post-signing timing', () => {
  const valid = dealJump();
  assert.deepEqual(validateDealJumpProcessValue('process.deal_jump', valid), valid);
  assert.equal(isDealJumpProcessValueComplete('process.deal_jump', valid), true);

  const unknownApproacher = dealJump({ approaching_party: null });
  assert.deepEqual(validateDealJumpProcessValue('process.deal_jump', unknownApproacher), unknownApproacher);
  assert.equal(isDealJumpProcessValueComplete('process.deal_jump', unknownApproacher), false);
  assert.equal(isDealJumpProcessValueComplete('process.deal_jump', dealJump({ approach_date: null,
    relative_time: null })), true);
  assert.equal(isDealJumpProcessValueComplete('process.deal_jump', dealJump({
    signed_agreement_reference: null })), false);
  assert.throws(() => validateDealJumpProcessValue('process.deal_jump', dealJump({
    signed_agreement_reference: { ...dealJump().signed_agreement_reference,
      concept_id: 'bid.proposal' }
  })), /DEAL_JUMP_PROCESS_VALUE_INVALID/);
  assert.equal(isDealJumpProcessValueComplete('process.deal_jump', dealJump({
    post_signing_basis: null })), false);
  for (const value of [
    dealJump({ approaching_party: ' PARTY A ', signed_up_buyer: 'Party A' }),
    dealJump({ target: ' Party B ', approaching_party: 'Party B' }),
    dealJump({ target: 'Party A', signed_up_buyer: ' PARTY A ' })
  ]) {
    assert.throws(() => validateDealJumpProcessValue('process.deal_jump', value),
      /DEAL_JUMP_PROCESS_VALUE_INVALID/);
  }
  for (const field of ['target', 'approaching_party', 'signed_up_buyer',
    'post_signing_basis', 'approach_description']) {
    assert.throws(() => validateDealJumpProcessValue('process.deal_jump', dealJump({
      [field]: '   '
    })), /DEAL_JUMP_PROCESS_VALUE_INVALID/, field);
  }
  assert.throws(() => validateDealJumpProcessValue('process.deal_jump', {
    ...valid, completed_switch: false
  }), /DEAL_JUMP_PROCESS_VALUE_INVALID/);
});

test('runtime selects 2.3 exactly and gives its occurrences the new identity', () => {
  const profile = DEAL_JUMP_PROCESS_PROFILE;
  const value = dealJump();
  assert.equal(runtime.isSupportedProcessProfile(profile), true);
  assert.strictEqual(runtime.getProcessProfileDefinition(profile), profile);
  assert.deepEqual(runtime.validateProcessValueForProfile(profile, 'process.deal_jump', value), value);
  assert.equal(runtime.isProcessValueCompleteForProfile(profile, 'process.deal_jump', value), true);
  assert.deepEqual(runtime.processOccurrenceDiscriminatorForProfile(profile, {
    concept_id: 'process.deal_jump', value
  }), { approach_date: null, relative_time: 'after execution of the merger agreement',
    target: 'Target Corp.', approaching_party: 'Party B', signed_up_buyer: 'Party A',
    signed_agreement_reference: { concept_id: 'process.signing',
      evidence_span_id: 'evidence-span:signing' } });
  assert.deepEqual(runtime.processOccurrenceProjectionForProfile(profile, {
    concept_id: 'process.deal_jump', value
  }).relevant_actors, { target: 'Target Corp.', approaching_party: 'Party B',
    signed_up_buyer: 'Party A' });
  assert.deepEqual(runtime.processOccurrenceProjectionForProfile(CLARIFIED_PROCESS_PROFILE, {
    concept_id: 'open.world.event', value: { target: 'Legacy target' }
  }).relevant_actors, {});
  const altered = structuredClone(profile);
  altered.concepts['process.deal_jump'].semantics += ' changed';
  assert.equal(runtime.isSupportedProcessProfile(altered), false);
});

test('2.3 extraction and omission checks use the approved rule while 2.2 keeps its old prompt', async () => {
  let call;
  const output = { candidates: [], unresolved_references: [],
    proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
  const provider = createCodexCliModelProvider({ transport: async input => {
    call = input;
    return { exitCode: 0, stdout: [
      { type: 'thread.started', thread_id: 'thread-2.3' }, { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
      { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0,
        cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }
    ].map(JSON.stringify).join('\n'), stderr: '' };
  }, nativeFinalReader: async () => ({ state: 'PRESENT', text: JSON.stringify(output) }) });
  await provider.complete({ purpose: 'source-unit-extraction',
    extraction_profile: DEAL_JUMP_PROCESS_PROFILE,
    prompt_template: { text: 'Read source.' }, source_unit: { text: 'Source.' } });
  assert.match(call.stdin,
    /approach to the target after signing by a party other than the signed-up buyer/);
  assert.match(call.stdin, /signed_agreement_reference/);

  const configuration = { output_contract_version: 'test', output_contract: {},
    field_support_json_pointers: {}, target_value_schemas: {}, target_concept_semantics: {},
    process_concept_catalogue: {}, value_schema_guidance: 'Use the supplied schema.',
    source_audit_mode: 'PHASE2_CONCEPT_FIT_WITH_OMISSION_CHECK' };
  const current = renderCandidateSourceAuditPrompt({ ...configuration,
    request: { contract_version: 'storylines-candidate-source-audit/2.3.0',
      target_process_profile_binding: binding(DEAL_JUMP_PROCESS_PROFILE) } });
  const legacy = renderCandidateSourceAuditPrompt({ ...configuration,
    request: { contract_version: 'storylines-candidate-source-audit/2.3.0',
      target_process_profile_binding: binding(CLARIFIED_PROCESS_PROFILE) } });
  assert.match(current,
    /post-signing approach to the target by a party other than the signed-up buyer/);
  assert.match(current, /Pre-signing approaches and approaches by the signed-up buyer do not qualify/);
  assert.match(current, /completed switch, termination, winning bid or agreement.*not required/);
  assert.doesNotMatch(current, /Do not require formal termination, signing or completion/);
  assert.match(legacy, /Do not require formal termination, signing or completion/);
  assert.doesNotMatch(legacy, /post-signing approach to the target/);
  assert.doesNotThrow(() => audit.assertPhase2BatchBinding(binding(DEAL_JUMP_PROCESS_PROFILE)));
  assert.doesNotThrow(() => audit.assertPhase2BatchBinding(binding(CLARIFIED_PROCESS_PROFILE)));
});

test('the review UI uses a neutral deal-jump label for old and new records', () => {
  const oldValue = { jump_date: null, relative_time: 'later', actor: 'Target Corp.',
    from_subject: 'Party A transaction', to_subject: 'Party B transaction',
    disclosed_reason: null, conditions: [], related_event_references: [] };
  assert.equal(processConceptTitle('process.deal_jump', oldValue), 'Transaction path change');
  assert.equal(processConceptTitle('process.deal_jump', dealJump()), 'Deal jump');
  assert.equal(projectOrdinaryEventAccount('process.deal_jump', oldValue).heading,
    'Deal-path change');
  const account = projectOrdinaryEventAccount('process.deal_jump', dealJump());
  assert.equal(account.heading, 'Deal jump');
  assert.equal(account.supported, true);
  assert.deepEqual(account.summary.map(row => row.field), ['approach_date', 'relative_time', 'target',
    'approaching_party', 'signed_up_buyer', 'approach_description', 'post_signing_basis']);
});

test('ordinary analysis resolves 2.3 by a new key and still reopens its exact binding', () => {
  const profiles = resolveOrdinaryAnalysisProfiles({
    extractionProfileKey: 'phase2-deal-jump/2.3',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate-96k'
  });
  assert.deepEqual(profiles.extractionProfile, structuredClone(DEAL_JUMP_PROCESS_PROFILE));
  assert.equal(profiles.sourceAuditProfile.limits.max_candidates_per_batch, 6);
  assert.equal(profiles.sourceAuditProfile.limits.max_batch_bytes, 96 * 1024);
  const reopened = resolveOrdinaryAnalysisProfilesForBinding({
    extraction_profile_identity: ordinaryAnalysisProfileIdentity(profiles.extractionProfile),
    source_audit_profile_identity: ordinaryAnalysisProfileIdentity(profiles.sourceAuditProfile)
  });
  assert.deepEqual(reopened, profiles);
  assert.equal(resolveOrdinaryAnalysisProfiles({
    extractionProfileKey: 'phase2-disclosure/2.2',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate-96k'
  }), null);
});
