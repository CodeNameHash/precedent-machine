const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createOrdinaryAnalysisJob }
  = require('../lib/storylines/ordinary-analysis-job');
const { ordinaryAnalysisProfileIdentity }
  = require('../lib/storylines/ordinary-analysis-worker');
const { BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  resolveOrdinaryAnalysisProfiles, resolveOrdinaryAnalysisProfilesForBinding }
  = require('../lib/server/ordinary-analysis-profile-resolver');
const { createOrdinaryAnalysisVerifiedPackageAccess }
  = require('../lib/server/ordinary-analysis-verified-package');

function bindingFor(profiles) {
  return {
    extraction_profile_identity: ordinaryAnalysisProfileIdentity(profiles.extractionProfile),
    source_audit_profile_identity: ordinaryAnalysisProfileIdentity(profiles.sourceAuditProfile)
  };
}

test('reported occurrence resolves only with its explicit development audit pair', () => {
  const input = { extractionProfileKey: 'phase2-reported-occurrence/2.10',
    sourceAuditProfileKey: 'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1' };
  for (const assessmentPartition of [undefined, 'QUALIFICATION', 'PRODUCTION']) {
    assert.equal(resolveOrdinaryAnalysisProfiles({ ...input, assessmentPartition }), null);
  }
  const profiles = resolveOrdinaryAnalysisProfiles({ ...input, assessmentPartition: 'DEVELOPMENT' });
  assert.ok(profiles);
  assert.equal(ordinaryAnalysisProfileIdentity(profiles.extractionProfile).digest,
    'd927e0616204cb756c461ca7326cdd0d93b1b45b3708163da2a5288b21de9a29');
  assert.equal(ordinaryAnalysisProfileIdentity(profiles.sourceAuditProfile).digest,
    '7a1416120e23481f9d47021f500ff07ec339512dd24d92d25fa041d990ad1345');
  assert.deepEqual(resolveOrdinaryAnalysisProfilesForBinding({ ...bindingFor(profiles),
    assessment_partition: 'DEVELOPMENT' }), profiles);
  assert.equal(resolveOrdinaryAnalysisProfilesForBinding(bindingFor(profiles)), null);
  assert.equal(resolveOrdinaryAnalysisProfiles({ ...input, assessmentPartition: 'DEVELOPMENT',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate-96k' }), null);
  profiles.extractionProfile.version = 'tampered';
  assert.equal(resolveOrdinaryAnalysisProfiles({ ...input, assessmentPartition: 'DEVELOPMENT' })
    .extractionProfile.version, '2.10.0');
});

test('sixteen-source audit setting is separately identified and development-only', () => {
  const input = { extractionProfileKey: 'phase2-proposal-origin/2.9',
    sourceAuditProfileKey: 'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1' };
  for (const assessmentPartition of [undefined, 'QUALIFICATION', 'PRODUCTION']) {
    assert.equal(resolveOrdinaryAnalysisProfiles({ ...input, assessmentPartition }), null);
  }
  const profiles = resolveOrdinaryAnalysisProfiles({ ...input, assessmentPartition: 'DEVELOPMENT' });
  assert.ok(profiles);
  assert.equal(profiles.sourceAuditProfile.limits.max_source_units_per_batch, 16);
  assert.equal(profiles.sourceAuditProfile.limits.max_candidates_per_batch, 6);
  assert.equal(profiles.sourceAuditProfile.limits.max_batch_bytes, 98304);
  assert.equal(ordinaryAnalysisProfileIdentity(profiles.sourceAuditProfile).digest,
    '7a1416120e23481f9d47021f500ff07ec339512dd24d92d25fa041d990ad1345');
  const binding = { ...bindingFor(profiles), assessment_partition: 'DEVELOPMENT' };
  assert.deepEqual(resolveOrdinaryAnalysisProfilesForBinding(binding), profiles);
  assert.equal(resolveOrdinaryAnalysisProfilesForBinding({ ...binding, assessment_partition: 'QUALIFICATION' }), null);
  assert.equal(BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.limits.max_source_units_per_batch, 12);
  profiles.sourceAuditProfile.limits.max_source_units_per_batch = 99;
  assert.equal(resolveOrdinaryAnalysisProfiles({ ...input, assessmentPartition: 'DEVELOPMENT' })
    .sourceAuditProfile.limits.max_source_units_per_batch, 16);
});

test('proposal-origin profile resolves only with an explicit development scope', () => {
  const input = { extractionProfileKey: 'phase2-proposal-origin/2.9',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate-96k' };
  assert.equal(resolveOrdinaryAnalysisProfiles(input), null);
  for (const assessmentPartition of ['QUALIFICATION', 'PRODUCTION', null]) {
    assert.equal(resolveOrdinaryAnalysisProfiles({ ...input, assessmentPartition }), null);
  }
  const profiles = resolveOrdinaryAnalysisProfiles({ ...input, assessmentPartition: 'DEVELOPMENT' });
  assert.equal(profiles.extractionProfile.version, '2.9.0');
  assert.deepEqual(profiles.extractionProfile,
    require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE);
  const binding = bindingFor(profiles);
  assert.equal(resolveOrdinaryAnalysisProfilesForBinding(binding), null);
  assert.equal(resolveOrdinaryAnalysisProfilesForBinding({ ...binding, assessment_partition: 'QUALIFICATION' }), null);
  assert.deepEqual(resolveOrdinaryAnalysisProfilesForBinding({ ...binding, assessment_partition: 'DEVELOPMENT' }), profiles);
  profiles.extractionProfile.version = 'changed';
  assert.equal(resolveOrdinaryAnalysisProfiles({ ...input, assessmentPartition: 'DEVELOPMENT' }).extractionProfile.version, '2.9.0');
});

test('the resolver retains the historical 32-candidate profile', () => {
  const profiles = resolveOrdinaryAnalysisProfiles({
    extractionProfileKey: 'phase2-disclosure/2.1',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1'
  });
  assert.equal(profiles.extractionProfile.version, '2.1.0');
  assert.equal(profiles.sourceAuditProfile.limits.max_candidates_per_batch, 32);
  assert.equal(profiles.sourceAuditProfile.limits.max_batch_bytes, 96 * 1024);
  assert.equal(ordinaryAnalysisProfileIdentity(profiles.sourceAuditProfile).digest,
    'c4e39ddd2d4cd1a5467a4d3150932d0c5c1a3904eaf09c2bb86b0d2ea9ff752a');
  assert.deepEqual(resolveOrdinaryAnalysisProfilesForBinding(bindingFor(profiles)), profiles);
});

test('the resolver binds the named six-candidate profile', () => {
  const profiles = resolveOrdinaryAnalysisProfiles({
    extractionProfileKey: 'phase2-disclosure/2.1',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate'
  });
  assert.deepEqual(profiles.sourceAuditProfile,
    structuredClone(BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE));
  assert.equal(profiles.sourceAuditProfile.limits.max_candidates_per_batch, 6);
  assert.equal(profiles.sourceAuditProfile.limits.max_batch_bytes, 64 * 1024);
  assert.equal(ordinaryAnalysisProfileIdentity(profiles.sourceAuditProfile).digest,
    '16bf05120663a92f0dbc8fc3bae885ba94b688ac2c1f5e65826faadfe28eaefa');
  assert.deepEqual(resolveOrdinaryAnalysisProfilesForBinding(bindingFor(profiles)), profiles);
});

test('the resolver binds the saved six-candidate 96 KiB audit profile exactly', () => {
  const input = { extractionProfileKey: 'phase2-disclosure/2.1',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate-96k' };
  const profiles = resolveOrdinaryAnalysisProfiles(input);
  assert.deepEqual(profiles.sourceAuditProfile,
    structuredClone(BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE));
  assert.equal(profiles.sourceAuditProfile.limits.max_candidates_per_batch, 6);
  assert.equal(profiles.sourceAuditProfile.limits.max_batch_bytes, 96 * 1024);
  assert.equal(ordinaryAnalysisProfileIdentity(profiles.sourceAuditProfile).digest,
    'a0d5fb8470d446c104d00fd1a7bb54b0eab12c8c74a27de6d1e8e0ab53f31377');
  const binding = bindingFor(profiles);
  assert.deepEqual(resolveOrdinaryAnalysisProfilesForBinding(binding), profiles);

  profiles.sourceAuditProfile.limits.max_batch_bytes = 1;
  const reopened = resolveOrdinaryAnalysisProfiles(input);
  assert.equal(reopened.sourceAuditProfile.limits.max_batch_bytes, 96 * 1024);
  assert.equal(resolveOrdinaryAnalysisProfilesForBinding({ ...binding,
    source_audit_profile_identity: { ...binding.source_audit_profile_identity,
      digest: '0'.repeat(64) } }), null);

  const prior32 = resolveOrdinaryAnalysisProfiles({ extractionProfileKey: 'phase2-disclosure/2.1',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1' });
  const prior64 = resolveOrdinaryAnalysisProfiles({ extractionProfileKey: 'phase2-disclosure/2.1',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate' });
  assert.equal(ordinaryAnalysisProfileIdentity(prior32.sourceAuditProfile).digest,
    'c4e39ddd2d4cd1a5467a4d3150932d0c5c1a3904eaf09c2bb86b0d2ea9ff752a');
  assert.equal(ordinaryAnalysisProfileIdentity(prior64.sourceAuditProfile).digest,
    '16bf05120663a92f0dbc8fc3bae885ba94b688ac2c1f5e65826faadfe28eaefa');
});

test('the resolver binds deal-jump extraction to the historical 32-candidate audit profile', () => {
  const profiles = resolveOrdinaryAnalysisProfiles({
    extractionProfileKey: 'phase2-deal-jump/2.3',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1'
  });
  assert.equal(profiles.extractionProfile.version, '2.3.0');
  assert.equal(ordinaryAnalysisProfileIdentity(profiles.extractionProfile).digest,
    'def9e192ea065826a4d4932b10c30e1dde7068bd33504ed96a81b5a3b8aa646d');
  assert.equal(profiles.sourceAuditProfile.limits.max_candidates_per_batch, 32);
  assert.equal(profiles.sourceAuditProfile.limits.max_batch_bytes, 96 * 1024);
  assert.equal(ordinaryAnalysisProfileIdentity(profiles.sourceAuditProfile).digest,
    'c4e39ddd2d4cd1a5467a4d3150932d0c5c1a3904eaf09c2bb86b0d2ea9ff752a');
  assert.deepEqual(resolveOrdinaryAnalysisProfilesForBinding(bindingFor(profiles)), profiles);

  const bounded = resolveOrdinaryAnalysisProfiles({
    extractionProfileKey: 'phase2-deal-jump/2.3',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate-96k'
  });
  assert.equal(bounded.sourceAuditProfile.limits.max_candidates_per_batch, 6);
  assert.equal(ordinaryAnalysisProfileIdentity(bounded.sourceAuditProfile).digest,
    'a0d5fb8470d446c104d00fd1a7bb54b0eab12c8c74a27de6d1e8e0ab53f31377');
});

test('unknown profile names and identities fail closed', () => {
  assert.equal(resolveOrdinaryAnalysisProfiles({
    extractionProfileKey: 'phase2-disclosure/unknown',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1'
  }), null);
  assert.equal(resolveOrdinaryAnalysisProfiles({
    extractionProfileKey: 'phase2-disclosure/2.1',
    sourceAuditProfileKey: 'phase2-concept-fit/unknown'
  }), null);
  const profiles = resolveOrdinaryAnalysisProfiles({
    extractionProfileKey: 'phase2-disclosure/2.1',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate'
  });
  const binding = bindingFor(profiles);
  binding.source_audit_profile_identity.digest = '0'.repeat(64);
  assert.equal(resolveOrdinaryAnalysisProfilesForBinding(binding), null);
});

test('resolved profiles are independent caller-owned values', () => {
  const input = { extractionProfileKey: 'phase2-disclosure/2.1',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate' };
  const first = resolveOrdinaryAnalysisProfiles(input);
  first.sourceAuditProfile.limits.max_candidates_per_batch = 99;
  const second = resolveOrdinaryAnalysisProfiles(input);
  assert.equal(second.sourceAuditProfile.limits.max_candidates_per_batch, 6);
});

function readyJob(profiles, nonce, sourceAuditIdentity) {
  const binding = { host_id: 'test-host',
    source_bundle_id: `local-source-bundle:${'a'.repeat(64)}`,
    extraction_profile_identity: ordinaryAnalysisProfileIdentity(profiles.extractionProfile),
    source_audit_profile_identity: sourceAuditIdentity
      || ordinaryAnalysisProfileIdentity(profiles.sourceAuditProfile),
    runner_version: 'storylines-local-analysis-runner/1.0.0',
    provider_settings_digest: 'b'.repeat(64), assessment_partition: 'DEVELOPMENT' };
  const queued = createOrdinaryAnalysisJob({ request: { selection_key: 'metsera-disclosure-2.1',
    request_nonce: nonce }, catalogue: { resolve: () => binding },
  clock: () => '2026-09-07T00:00:00.000Z' });
  return { ...queued, status: 'READY', version: 3, updated_at: '2026-09-07T00:05:00.000Z',
    outcome: { analysis_run_id: `analysis-run:${'c'.repeat(64)}`,
      analysis_snapshot_id: `analysis-snapshot:${'d'.repeat(64)}`,
      candidate_source_audit_id: `candidate-source-audit:${'e'.repeat(64)}`,
      completed_source_units: 120, total_source_units: 120 } };
}

test('verified package access opens both supported READY profiles and refuses unknown identity',
  async t => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ordinary-profile-access-')));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const profiles32 = resolveOrdinaryAnalysisProfiles({
      extractionProfileKey: 'phase2-disclosure/2.1',
      sourceAuditProfileKey: 'phase2-concept-fit/2.1'
    });
    const profiles6 = resolveOrdinaryAnalysisProfiles({
      extractionProfileKey: 'phase2-disclosure/2.1',
      sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate'
    });
    const jobs = [readyJob(profiles32, '11111111-1111-4111-8111-111111111111'),
      readyJob(profiles6, '22222222-2222-4222-8222-222222222222'),
      readyJob(profiles6, '33333333-3333-4333-8333-333333333333', {
        ...ordinaryAnalysisProfileIdentity(profiles6.sourceAuditProfile), digest: 'f'.repeat(64)
      })];
    let selectedId;
    const client = { rpc() { throw new Error('RPC_MUST_NOT_RUN'); }, from(name) {
      assert.equal(name, 'storyline_analysis_jobs');
      return { select() { return this; }, eq(field, value) {
        assert.equal(field, 'ordinary_analysis_job_id'); selectedId = value; return this;
      }, async maybeSingle() {
        const job = jobs.find(row => row.ordinary_analysis_job_id === selectedId);
        const { schema, ...stored } = structuredClone(job);
        return { data: { schema_version: schema, ...stored }, error: null };
      } };
    }, storage: { async getBucket() { throw new Error('STORAGE_MUST_NOT_RUN'); },
      from() { return { async download() { throw new Error('STORAGE_MUST_NOT_RUN'); },
        async upload() { throw new Error('STORAGE_MUST_NOT_RUN'); } }; } } };
    const openedProfiles = [];
    const access = createOrdinaryAnalysisVerifiedPackageAccess({ env: {
      VERCEL_ENV: 'preview', STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
      STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
      STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'offline-test-secret',
      STORYLINES_ANALYSIS_RESULT_CACHE_DIR: root
    }, clientFactory: () => client, deliveryFactory: () => ({ async open(input) {
      openedProfiles.push({ extractionProfile: input.extractionProfile,
        sourceAuditProfile: input.sourceAuditProfile });
      return { receipt: { ordinary_analysis_job_id: input.job.ordinary_analysis_job_id },
        directory: root, analysis_run_id: input.job.outcome.analysis_run_id,
        analysis_snapshot_id: input.job.outcome.analysis_snapshot_id,
        candidate_source_audit_id: input.job.outcome.candidate_source_audit_id,
        source_bundle_id: input.job.request.binding.source_bundle_id, release() {} };
    } }) });

    const opened32 = await access.open({ job_id: jobs[0].ordinary_analysis_job_id });
    assert.equal(opened32.state, 'READY');
    assert.equal(opened32.profiles.sourceAuditProfile.limits.max_candidates_per_batch, 32);
    opened32.opened.release();
    const opened6 = await access.open({ job_id: jobs[1].ordinary_analysis_job_id });
    assert.equal(opened6.state, 'READY');
    assert.equal(opened6.profiles.sourceAuditProfile.limits.max_candidates_per_batch, 6);
    opened6.opened.release();
    assert.equal(openedProfiles.length, 2);
    await assert.rejects(access.open({ job_id: jobs[2].ordinary_analysis_job_id }),
      /ORDINARY_ANALYSIS_VERIFIED_PACKAGE_PROFILE_UNSUPPORTED/);
    assert.equal(openedProfiles.length, 2);
  });
