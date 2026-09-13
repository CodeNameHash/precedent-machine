'use strict';

const { isDeepStrictEqual } = require('node:util');
const { DISCLOSURE_PROCESS_PROFILE } = require('../storylines/phase2-disclosure-profile');
const { DEAL_JUMP_PROCESS_PROFILE } = require('../storylines/phase2-deal-jump-profile');
const { PROPOSAL_RESPONSE_PROCESS_PROFILE }
  = require('../storylines/phase2-proposal-response-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../storylines/phase1c-candidate-source-audit');
const { ordinaryAnalysisProfileIdentity } = require('../storylines/ordinary-analysis-worker');

const BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE = Object.freeze({
  ...structuredClone(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE),
  limits: Object.freeze({
    ...structuredClone(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.limits),
    max_candidates_per_batch: 6,
    max_batch_bytes: 64 * 1024
  })
});

const BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE = Object.freeze({
  ...structuredClone(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE),
  limits: Object.freeze({
    ...structuredClone(PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.limits),
    max_candidates_per_batch: 6,
    max_batch_bytes: 96 * 1024
  })
});

const PROFILE_PAIRS = Object.freeze([
  Object.freeze({ extractionProfileKey: 'phase2-disclosure/2.1',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1',
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
  Object.freeze({ extractionProfileKey: 'phase2-disclosure/2.1',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate',
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
  Object.freeze({ extractionProfileKey: 'phase2-disclosure/2.1',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate-96k',
    extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
  Object.freeze({ extractionProfileKey: 'phase2-deal-jump/2.3',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1',
    extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
  Object.freeze({ extractionProfileKey: 'phase2-deal-jump/2.3',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate-96k',
    extractionProfile: DEAL_JUMP_PROCESS_PROFILE,
    sourceAuditProfile: BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
  Object.freeze({ extractionProfileKey: 'phase2-proposal-response/2.4',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate-96k',
    extractionProfile: PROPOSAL_RESPONSE_PROCESS_PROFILE,
    sourceAuditProfile: BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE })
]);

function clone(value) {
  return structuredClone(value);
}

function profiles(extractionProfile, sourceAuditProfile) {
  return { extractionProfile: clone(extractionProfile),
    sourceAuditProfile: clone(sourceAuditProfile) };
}

function resolveOrdinaryAnalysisProfiles({ extractionProfileKey, sourceAuditProfileKey } = {}) {
  const pair = PROFILE_PAIRS.find(row => row.extractionProfileKey === extractionProfileKey
    && row.sourceAuditProfileKey === sourceAuditProfileKey);
  return pair ? profiles(pair.extractionProfile, pair.sourceAuditProfile) : null;
}

function resolveOrdinaryAnalysisProfilesForBinding(binding) {
  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return null;
  for (const pair of PROFILE_PAIRS) {
    if (isDeepStrictEqual(binding.extraction_profile_identity,
      ordinaryAnalysisProfileIdentity(pair.extractionProfile))
      && isDeepStrictEqual(binding.source_audit_profile_identity,
        ordinaryAnalysisProfileIdentity(pair.sourceAuditProfile))) {
      return profiles(pair.extractionProfile, pair.sourceAuditProfile);
    }
  }
  return null;
}

module.exports = { BOUNDED_SIX_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE,
  resolveOrdinaryAnalysisProfiles, resolveOrdinaryAnalysisProfilesForBinding };
