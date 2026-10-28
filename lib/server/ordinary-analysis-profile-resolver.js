'use strict';

const { isDeepStrictEqual } = require('node:util');
const { DISCLOSURE_PROCESS_PROFILE } = require('../storylines/phase2-disclosure-profile');
const { DEAL_JUMP_PROCESS_PROFILE } = require('../storylines/phase2-deal-jump-profile');
const { PROPOSAL_RESPONSE_PROCESS_PROFILE }
  = require('../storylines/phase2-proposal-response-profile');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE }
  = require('../storylines/phase2-proposal-origin-profile');
const { REPORTED_OCCURRENCE_PROCESS_PROFILE }
  = require('../storylines/phase2-reported-occurrence-profile');
const { RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE }
  = require('../storylines/phase2-recent-meeting-occurrence-profile');
const { DEDICATED_MEETING_OWNER_PROCESS_PROFILE }
  = require('../storylines/phase2-dedicated-meeting-owner-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE, PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE }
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

const DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE = Object.freeze({
  ...structuredClone(BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE),
  limits: Object.freeze({
    ...structuredClone(BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE.limits),
    max_source_units_per_batch: 16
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
    sourceAuditProfile: BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
  Object.freeze({ extractionProfileKey: 'phase2-proposal-origin/2.9',
    sourceAuditProfileKey: 'phase2-concept-fit/2.1-six-candidate-96k',
    assessmentPartition: 'DEVELOPMENT',
    extractionProfile: PROPOSAL_ORIGIN_PROCESS_PROFILE,
    sourceAuditProfile: BOUNDED_SIX_96K_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }),
  Object.freeze({ extractionProfileKey: 'phase2-proposal-origin/2.9',
    sourceAuditProfileKey: 'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1',
    assessmentPartition: 'DEVELOPMENT',
    extractionProfile: PROPOSAL_ORIGIN_PROCESS_PROFILE,
    sourceAuditProfile: DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE }),
  Object.freeze({ extractionProfileKey: 'phase2-reported-occurrence/2.10',
    sourceAuditProfileKey: 'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1',
    assessmentPartition: 'DEVELOPMENT',
    extractionProfile: REPORTED_OCCURRENCE_PROCESS_PROFILE,
    sourceAuditProfile: DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE }),
  Object.freeze({ extractionProfileKey: 'phase2-recent-meeting-occurrence/2.13',
    sourceAuditProfileKey: 'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1',
    assessmentPartition: 'DEVELOPMENT',
    extractionProfile: RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE,
    sourceAuditProfile: DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE }),
  Object.freeze({ extractionProfileKey: 'phase2-meeting-owner-context/2.14',
    sourceAuditProfileKey: 'phase2-concept-fit/development-six-candidate-96k-sixteen-source/1',
    assessmentPartition: 'DEVELOPMENT',
    extractionProfile: DEDICATED_MEETING_OWNER_PROCESS_PROFILE,
    sourceAuditProfile: DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE }),
  Object.freeze({ extractionProfileKey: 'phase2-meeting-owner-context/2.14',
    sourceAuditProfileKey: 'phase2-prose-support/development-six-candidate-96k-sixteen-source/2.7',
    assessmentPartition: 'DEVELOPMENT',
    extractionProfile: DEDICATED_MEETING_OWNER_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_PROSE_SUPPORT_SOURCE_AUDIT_PROFILE })
]);

function clone(value) {
  return structuredClone(value);
}

function profiles(extractionProfile, sourceAuditProfile) {
  return { extractionProfile: clone(extractionProfile),
    sourceAuditProfile: clone(sourceAuditProfile) };
}

function resolveOrdinaryAnalysisProfiles({ extractionProfileKey, sourceAuditProfileKey, assessmentPartition } = {}) {
  const pair = PROFILE_PAIRS.find(row => row.extractionProfileKey === extractionProfileKey
    && row.sourceAuditProfileKey === sourceAuditProfileKey
    && (!row.assessmentPartition || row.assessmentPartition === assessmentPartition));
  return pair ? profiles(pair.extractionProfile, pair.sourceAuditProfile) : null;
}

function resolveOrdinaryAnalysisProfilesForBinding(binding) {
  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return null;
  for (const pair of PROFILE_PAIRS) {
    if (pair.assessmentPartition && pair.assessmentPartition !== binding.assessment_partition) continue;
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
  DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE,
  resolveOrdinaryAnalysisProfiles, resolveOrdinaryAnalysisProfilesForBinding };
