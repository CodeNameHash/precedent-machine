'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ORDINARY_SOURCE_PREPARATION_POLICY, createOrdinarySourcePreparationPolicy,
  resolveOrdinarySourcePreparation }
  = require('../lib/storylines/ordinary-source-preparation-policy');

const metseraFile = path.resolve(__dirname, '..', '.extract-runs',
  'ordinary-service-development', 'sources', 'metsera', 'local-source-bundle.json');
const EXPECTED_IDENTITY = Object.freeze({ policy_id: 'ordinary-source-preparation',
  version: '1.0.0',
  digest: '9e9c97d617dcf7861875fc0a24391575f4ffda3358ab2dc890c610fe9a8d2497' });

test('source preparation policy is content-derived, source-owned and makes no coverage claim', () => {
  const policy = createOrdinarySourcePreparationPolicy();
  assert.deepEqual(policy, ORDINARY_SOURCE_PREPARATION_POLICY);
  assert.deepEqual(policy.identity, EXPECTED_IDENTITY);
  assert.deepEqual(policy.implemented_source_selection, {
    selected_structural_profile_version: '1.2.0',
    unknown_source_fallback: 'GUARDED_BACKGROUND_SECTION',
    recognised_source_verification_mismatch: 'REFUSE',
    selected_profile_unavailable: 'REFUSE' });
  assert.deepEqual(policy.source_ownership.released_shared_source_core, {
    package_name: '@precedent-machine/shared-source-core', package_version: '1.0.3',
    package_commit: '5f2ccafa277202b64231071783973135b9b0c894',
    component_version: 'SHARED_SEC_INGEST/V1.0.3',
    component_code_digest: '232c75328b0c9301eededb83dfe3534358666cc2c5f619029cc1c7b24f12f3b4',
    canonicalisation_profile_version: 'SEC_HTML_CANONICAL_TEXT_CONVERSION/V2',
    canonicalisation_profile_digest: 'c6b6a93315fad0bc3e65be699c71e2fea4d98111ba701f72f19dfb96dfb5c85a',
    canonicalisation_config_digest: '5aa439406823ac17104228b41fcbf9f4fccbbe92623261b66147c2c680331055'
  });
  assert.deepEqual(policy.exact_byte_requirements, {
    exact_response_bytes: 'REQUIRED', canonical_utf8_bytes: 'REQUIRED',
    canonical_source_map: 'REQUIRED' });
  assert.equal(policy.coverage_claim, 'NONE');
  assert.equal(Object.isFrozen(policy), true);
  assert.equal(Object.isFrozen(policy.implemented_source_selection), true);
});

test('exact policy selects 1.2 and changed recognised identities fail closed',
  { skip: !fs.existsSync(metseraFile) }, () => {
    const document = JSON.parse(fs.readFileSync(metseraFile)).package_document;
    const selected = resolveOrdinarySourcePreparation({ package_document: document,
      source_policy: EXPECTED_IDENTITY });
    assert.equal(selected.kind, 'STRUCTURAL_PROFILE');
    assert.equal(selected.selection_profile.version, '1.2.0');
    for (const sourcePolicy of [
      { ...EXPECTED_IDENTITY, version: '2.0.0' },
      { ...EXPECTED_IDENTITY, digest: 'f'.repeat(64) },
      { ...EXPECTED_IDENTITY, policy_id: 'ordinary-source-preparatiox' }
    ]) assert.throws(() => resolveOrdinarySourcePreparation({ package_document: document,
      source_policy: sourcePolicy }),
    { message: 'ORDINARY_SOURCE_PREPARATION_POLICY_IDENTITY_UNSUPPORTED' });
  });

test('legacy source policy retains the original 1.1 selection',
  { skip: !fs.existsSync(metseraFile) }, () => {
    const document = JSON.parse(fs.readFileSync(metseraFile)).package_document;
    const selected = resolveOrdinarySourcePreparation({ package_document: document,
      source_policy: { policy_id: 'bounded-source', version: '1.0.0',
        digest: 'a'.repeat(64) } });
    assert.equal(selected.kind, 'STRUCTURAL_PROFILE');
    assert.equal(selected.selection_profile.version, '1.1.0');
  });
