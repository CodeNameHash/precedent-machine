const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const audit = require('../lib/storylines/phase1c-candidate-source-audit');
const format = require('../lib/storylines/phase1c-candidate-source-audit-format');
const { AGGREGATE_PROCESS_PROFILE: profile } = require('../lib/storylines/phase2-aggregate-process-profile');
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const binding = { profile_id: profile.profile_id, version: profile.version,
  process_contract_version: profile.process_contract_version,
  occurrence_identity_version: profile.occurrence_identity_version,
  concepts_digest: crypto.createHash('sha256').update(JSON.stringify(stable(profile.concepts))).digest('hex') };

test('aggregate audit requires concept-fit review and retains exact aggregate schema', () => {
  const snapshot = { extraction_profile: profile };
  assert.equal(audit.assertCandidateSourceAuditSnapshotProfile(snapshot,
    audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE), 'PHASE2_CONCEPT_FIT');
  for (const weak of [audit.CANDIDATE_SOURCE_AUDIT_PROFILE, audit.CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE,
    audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE]) {
    assert.throws(() => audit.assertCandidateSourceAuditSnapshotProfile(snapshot, weak),
      /SOURCE_AUDIT_PROCESS_PROFILE_SELECTION_REQUIRED/);
  }
  audit.assertPhase2BatchBinding(binding);
  const guidance = format.targetValueSchemaGuidance([{ candidate_id: 'candidate:aggregate',
    concept_id: 'process.aggregate_activity', value: {} }], profile)['candidate:aggregate'];
  assert.equal(guidance.schema_status, 'KNOWN_PROCESS_CONCEPT');
  assert.deepEqual(guidance.value_schema, profile.concepts['process.aggregate_activity'].value_schema);
});

test('aggregate audit refuses altered profile, stale binding and downgraded output contract', () => {
  const altered = structuredClone(profile);
  altered.concepts['process.aggregate_activity'].semantics = 'Invent individual events';
  assert.throws(() => audit.assertCandidateSourceAuditSnapshotProfile({ extraction_profile: altered },
    audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE), /PROCESS_PROFILE_UNSUPPORTED/);
  assert.throws(() => audit.assertPhase2BatchBinding({ ...binding, concepts_digest: 'changed' }),
    /SOURCE_AUDIT_PROCESS_PROFILE_BINDING_INVALID/);
  const batch = { audit_batch_id: 'audit-batch:aggregate', contract_version: audit.PHASE2_SOURCE_AUDIT_CONTRACT_VERSION,
    target_process_profile_binding: binding, candidates: [], source_units: [], target_candidate_ids: [] };
  assert.throws(() => audit.validateCandidateSourceAuditOutput({ batch, output: {
    audit_batch_id: batch.audit_batch_id, target_process_profile_binding: binding,
    findings: [], audit_proposals: [] } }), /SOURCE_AUDIT_PROCESS_PROFILE_SELECTION_REQUIRED/);
});

test('aggregate audit provider renders the bound aggregate schema and inherited advice rules', async () => {
  const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
  const candidate = { candidate_id: 'candidate:aggregate', concept_id: 'process.aggregate_activity',
    value: {}, extraction_profile_id: profile.profile_id, extraction_profile_version: profile.version };
  const request = { purpose: 'candidate-source-audit',
    contract_version: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.contract_version,
    source_audit_profile: audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
    audit_batch_id: 'candidate-source-audit-batch:aggregate-render', target_process_profile_binding: binding,
    target_candidate_ids: [candidate.candidate_id], candidates: [candidate],
    reference_candidate_ids: [], reference_candidates: [], source_units: [] };
  let prompt;
  const provider = createCodexCliModelProvider({ transport: async input => {
    prompt = input.stdin; throw new Error('OFFLINE_PROMPT_CAPTURE');
  } });
  await assert.rejects(provider.complete(request), /OFFLINE_PROMPT_CAPTURE/);
  const schemas = JSON.parse(prompt.split('\n').find(line => line.startsWith('TARGET_VALUE_SCHEMAS:')).slice(21));
  assert.deepEqual(schemas[candidate.candidate_id].value_schema, profile.concepts[candidate.concept_id].value_schema);
  assert.match(prompt, /Professional briefings may be ADVICE_REPORTED_ONLY/);
  let invoked = false;
  const refused = createCodexCliModelProvider({ transport: async () => {
    invoked = true; throw new Error('SHOULD_NOT_CALL');
  } });
  const stale = structuredClone(request);
  stale.candidates[0].extraction_profile_version = '2.4.0';
  await assert.rejects(refused.complete(stale), /PROCESS_PROFILE_BINDING_INVALID/);
  assert.equal(invoked, false);
  const weak = { ...request, contract_version: audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE.contract_version,
    source_audit_profile: audit.PHASE2_CANDIDATE_SOURCE_AUDIT_PROFILE };
  await assert.rejects(refused.complete(weak), /PROCESS_PROFILE_BINDING_INVALID/);
  assert.equal(invoked, false);
});

test('aggregate omission prompt keeps the post-signing deal-jump definition', () => {
  const { renderCandidateSourceAuditPrompt } = require('../lib/storylines/candidate-source-audit-prompt');
  const prompt = renderCandidateSourceAuditPrompt({
    request: { contract_version: audit.PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE.contract_version,
      target_process_profile_binding: binding, candidates: [] },
    source_audit_mode: 'PHASE2_CONCEPT_FIT_WITH_OMISSION_CHECK' });
  assert.match(prompt, /post-signing approach to the target by a party other than the signed-up buyer/);
  assert.doesNotMatch(prompt, /expressly disclosed change from one transaction path/);
});
