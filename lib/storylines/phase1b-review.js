const { contentId } = require('./phase0-analysis');
const REVIEWABLE_CONCEPTS = new Set([
  'bid.proposal',
  'bid.announcement_basis',
  'bid.post_date_willingness',
  'bid.relative_order'
]);

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function requiredString(value, name) {
  if (typeof value !== 'string' || value.length === 0) throw new TypeError(`${name} is required`);
}

function candidateRecords(snapshot, candidateId) {
  const candidate = snapshot.candidates.find((row) => row.candidate_id === candidateId);
  if (!candidate) throw new Error('REVIEW_CANDIDATE_NOT_FOUND');
  const revision = snapshot.revisions.find((row) => row.candidate_id === candidateId);
  const occurrence = revision && snapshot.occurrences.find((row) => row.occurrence_id === revision.occurrence_id);
  if (!revision || !occurrence) throw new Error('REVIEW_CANDIDATE_LINEAGE_MISSING');
  return { candidate, occurrence, revision };
}

function currentOverlay(state, candidateId) {
  return [...state.review_overlays].reverse().find((row) => row.candidate_id === candidateId) || null;
}

function currentFinding(state, candidateId) {
  const records = candidateRecords(state.analysis_snapshot, candidateId);
  const overlay = currentOverlay(state, candidateId);
  return {
    ...records,
    overlay,
    reviewState: overlay?.review_state || records.candidate.review_state,
    value: clone(overlay?.reviewed_value || records.candidate.value),
    revisionId: overlay?.reviewed_revision_id || records.revision.revision_id
  };
}

function occurrenceContext(occurrence) {
  return {
    concept_id: occurrence.concept_id,
    relevant_actors: clone(occurrence.relevant_actors || {}),
    event_anchor: occurrence.event_anchor || null,
    document_context: {
      document_id: occurrence.document_id,
      source_unit_id: occurrence.source_unit_id
    }
  };
}

function assertEvidenceStillExact(snapshot, candidate) {
  const unit = snapshot.source_units.find((row) => row.source_unit_id === candidate.source_unit_id);
  const evidence = candidate.evidence;
  if (!unit || evidence?.verification_state !== 'EXACT_UNIQUE_MATCH' || !evidence.evidence_span_id) {
    throw new Error('ACCEPTED_EVIDENCE_NOT_EXACT');
  }
  const quotation = evidence.quotation;
  const first = Buffer.from(unit.text, 'utf8').indexOf(Buffer.from(quotation || '', 'utf8'));
  if (!quotation || first < 0 || Buffer.from(unit.text, 'utf8').indexOf(Buffer.from(quotation, 'utf8'), first + 1) >= 0) {
    throw new Error('ACCEPTED_EVIDENCE_BYTES_CHANGED');
  }
  if (unit.start_byte + first !== evidence.start_byte
    || unit.start_byte + first + Buffer.byteLength(quotation, 'utf8') !== evidence.end_byte) {
    throw new Error('ACCEPTED_EVIDENCE_COORDINATES_CHANGED');
  }
}

function assertBidValue(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('EDITED_VALUE_REQUIRED');
  for (const field of ['bidder', 'target', 'proposal_date', 'consideration']) {
    if (typeof value[field] !== 'string' || value[field].trim().length === 0) throw new Error(`BID_VALUE_INVALID:${field}`);
  }
}

function assertConditionValue(conceptId, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('EDITED_VALUE_REQUIRED');
  const required = conceptId === 'bid.announcement_basis'
    ? ['bidder', 'target', 'announcement_date', 'date_qualifier', 'basis', 'related_bid_evidence_sha256']
    : conceptId === 'bid.post_date_willingness'
      ? ['bidder', 'target', 'timing_reference', 'modality', 'willingness', 'related_bid_evidence_sha256']
      : ['earlier_bid_evidence_sha256', 'later_bid_evidence_sha256', 'relationship', 'sequence_language'];
  for (const field of required) {
    if (typeof value[field] !== 'string' || value[field].trim().length === 0) throw new Error(`CONDITION_VALUE_INVALID:${field}`);
  }
  if (conceptId === 'bid.announcement_basis'
    && (value.date_qualifier !== 'ON_OR_AROUND' || value.basis !== 'PROPOSAL_BASIS' || Object.hasOwn(value, 'expiry'))) {
    throw new Error('ANNOUNCEMENT_BASIS_VALUE_INVALID');
  }
  if (conceptId === 'bid.post_date_willingness'
    && (value.modality !== 'MAY_NOT' || value.willingness !== 'ENTER_TRANSACTION'
      || value.timing_reference !== 'THEREAFTER' || Object.hasOwn(value, 'after_date') || Object.hasOwn(value, 'expiry'))) {
    throw new Error('POST_DATE_WILLINGNESS_VALUE_INVALID');
  }
  if (conceptId === 'bid.relative_order'
    && (value.relationship !== 'BEFORE' || value.earlier_bid_evidence_sha256 === value.later_bid_evidence_sha256)) {
    throw new Error('RELATIVE_ORDER_VALUE_INVALID');
  }
}

function assertReviewedValue(conceptId, value) {
  if (conceptId === 'bid.proposal') assertBidValue(value);
  else assertConditionValue(conceptId, value);
}

function assertConditionBidLink(snapshot, candidate, value) {
  if (!['bid.announcement_basis', 'bid.post_date_willingness'].includes(candidate.concept_id)) return;
  if (value.related_bid_evidence_sha256 !== candidate.value.related_bid_evidence_sha256) {
    throw new Error('BID_CONDITION_IDENTITY_MISMATCH');
  }
  const matches = snapshot.candidates.filter((candidate) => candidate.concept_id === 'bid.proposal'
    && candidate.evidence?.quotation_sha256 === value.related_bid_evidence_sha256);
  if (matches.length !== 1) throw new Error('BID_CONDITION_LINK_INVALID');
}

function assertRelativeOrderEvidence(snapshot, candidate, value) {
  if (candidate.concept_id !== 'bid.relative_order') return;
  if (!candidate.evidence?.quotation?.includes(value.sequence_language)) throw new Error('RELATIVE_ORDER_SEQUENCE_INVALID');
  const endpoints = ['earlier_bid_evidence_sha256', 'later_bid_evidence_sha256'].map((field) => snapshot.candidates.filter((row) => (
    row.concept_id === 'bid.proposal'
    && row.evidence?.verification_state === 'EXACT_UNIQUE_MATCH'
    && row.evidence.quotation_sha256 === value[field]
  )));
  if (endpoints.some((matches) => matches.length !== 1) || endpoints[0][0].candidate_id === endpoints[1][0].candidate_id) {
    throw new Error('RELATIVE_ORDER_ENDPOINTS_INVALID');
  }
}

function reviewItem(state, candidate) {
  const snapshot = state.analysis_snapshot;
  const sourceUnit = snapshot.source_units.find((row) => row.source_unit_id === candidate.source_unit_id);
  const document = snapshot.documents.find((row) => row.document_id === candidate.document_id);
  if (!sourceUnit || !document) throw new Error('REVIEW_EVIDENCE_CONTEXT_MISSING');
  const relatedContext = snapshot.links
    .filter((link) => link.candidate_id === candidate.candidate_id || link.related_candidate_id === candidate.candidate_id)
    .map((link) => {
      const id = link.candidate_id === candidate.candidate_id ? link.related_candidate_id : link.candidate_id;
      const related = snapshot.candidates.find((row) => row.candidate_id === id);
      const unit = related && snapshot.source_units.find((row) => row.source_unit_id === related.source_unit_id);
      if (!related || !unit) return null;
      return {
        candidate_id: id,
        concept_id: related.concept_id,
        source_unit_id: unit.source_unit_id,
        relationship: link.relationship,
        link_review_state: link.review_state,
        current_review_state: currentFinding(state, id).reviewState,
        exact_passage: unit.text
      };
    })
    .filter(Boolean);
  const finding = currentFinding(state, candidate.candidate_id);
  return {
    candidate_id: candidate.candidate_id,
    occurrence_id: finding.occurrence.occurrence_id,
    proposal: {
      concept_id: candidate.concept_id,
      value: clone(candidate.value),
      review_state: candidate.review_state,
      disposition: candidate.disposition,
      evidence: {
        quotation: candidate.evidence.quotation,
        verification_state: candidate.evidence.verification_state
      }
    },
    current_review_state: finding.reviewState,
    current_value: finding.value,
    exact_paragraph: sourceUnit.text,
    governing_context: relatedContext.map((row) => row.exact_passage).join('\n\n') || sourceUnit.text,
    related_context: relatedContext,
    source_unit_id: sourceUnit.source_unit_id,
    wider_filing_url: document.validated_final_url,
    evidence_span_id: candidate.evidence.evidence_span_id
  };
}

function admissionDescendsFrom(snapshot, priorAdmissionSetId) {
  if (snapshot.admission_set_id === priorAdmissionSetId) return true;
  const lineage = snapshot.admission_lineage;
  return Array.isArray(lineage?.prior_admission_set_ids)
    && lineage.prior_admission_set_ids.includes(priorAdmissionSetId);
}

function buildTrustEnvelope(state, coverageConfirmationIds) {
  const acceptedCoverage = state.coverage_confirmations
    .filter((row) => coverageConfirmationIds.includes(row.coverage_confirmation_id));
  const current = state.analysis_snapshot.candidates.map((candidate) => currentFinding(state, candidate.candidate_id));
  const excludedItems = current
    .filter((row) => row.reviewState !== 'ACCEPTED')
    .map((row) => ({
      candidate_id: row.candidate.candidate_id,
      occurrence_id: row.occurrence.occurrence_id,
      concept_id: row.candidate.concept_id,
      review_state: row.reviewState,
      disposition: row.candidate.disposition,
      disposition_reason: row.candidate.disposition_reason || null
    }));
  const body = {
    analysis_snapshot_id: state.analysis_snapshot.analysis_snapshot_id,
    admission_set_id: state.analysis_snapshot.admission_set_id,
    execution_coverage: clone(state.analysis_snapshot.execution_coverage),
    coverage_confirmation_ids: [...coverageConfirmationIds].sort(),
    confirmed_coverage: acceptedCoverage.map((row) => ({
      concept_id: row.concept_id,
      coverage_state: row.coverage_state,
      source_roles: row.source_roles,
      sec_cutoff: row.sec_cutoff,
      governed_source_unit_ids: row.governed_source_unit_ids
    })),
    source_gaps: clone(state.analysis_snapshot.execution_coverage?.source_gaps || []),
    failed_source_unit_ids: clone(state.analysis_snapshot.execution_coverage?.failed_source_unit_ids || []),
    excluded_items: excludedItems
  };
  return { trust_envelope_id: contentId('trust-envelope', body), ...body };
}

function buildCoverageConfirmation(state, input, confirmedAt) {
  for (const field of ['analysis_snapshot_id', 'concept_id', 'coverage_state', 'sec_cutoff', 'reviewer_id', 'reason']) {
    requiredString(input[field], field);
  }
  if (!['PARTIAL', 'COMPLETE'].includes(input.coverage_state)) throw new Error('COVERAGE_CONFIRMATION_STATE_INVALID');
  if (!Array.isArray(input.source_roles) || input.source_roles.length === 0) throw new Error('COVERAGE_SOURCE_ROLES_REQUIRED');
  if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
  const governed = state.analysis_snapshot.admission_scope;
  if (!governed || !Array.isArray(governed.source_roles) || governed.source_roles.length === 0) {
    throw new Error('GOVERNED_SOURCE_SCOPE_MISSING');
  }
  const roles = [...new Set(input.source_roles)].sort();
  if (!Array.isArray(input.governed_source_unit_ids) || input.governed_source_unit_ids.length === 0) {
    throw new Error('COVERAGE_SOURCE_UNITS_REQUIRED');
  }
  const governedUnitIds = [...new Set(input.governed_source_unit_ids)].sort();
  if (JSON.stringify(roles) !== JSON.stringify([...governed.source_roles].sort())
    || JSON.stringify(governedUnitIds) !== JSON.stringify([...governed.governed_source_unit_ids].sort())
    || input.sec_cutoff !== governed.sec_cutoff) {
    throw new Error('COVERAGE_SCOPE_MISMATCH');
  }
  const execution = state.analysis_snapshot.execution_coverage;
  if (input.coverage_state === 'COMPLETE' && (execution?.status !== 'COMPLETE'
    || (execution.failed_source_unit_ids || []).length > 0
    || (execution.source_gaps || []).length > 0
    || governedUnitIds.some((id) => !(execution.processed_source_unit_ids || []).includes(id)))) {
    throw new Error('COMPLETE_COVERAGE_BLOCKED');
  }
  const body = {
    analysis_snapshot_id: input.analysis_snapshot_id,
    admission_set_id: state.analysis_snapshot.admission_set_id,
    concept_id: input.concept_id,
    coverage_state: input.coverage_state,
    source_roles: roles,
    governed_source_unit_ids: governedUnitIds,
    sec_cutoff: input.sec_cutoff,
    reviewer_id: input.reviewer_id,
    confirmed_at: confirmedAt,
    reason: input.reason,
    overlay_head_id: state.overlay_head_id
  };
  return { coverage_confirmation_id: contentId('coverage-confirmation', body), ...body };
}

function buildReviewedSnapshot(state, input, sealedAt) {
  for (const field of ['analysis_snapshot_id', 'reviewer_id']) requiredString(input[field], field);
  if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
  const current = state.analysis_snapshot.candidates.map((candidate) => currentFinding(state, candidate.candidate_id));
  if (current.some((finding) => !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(finding.reviewState))) {
    throw new Error('REVIEW_DECISIONS_INCOMPLETE');
  }
  const accepted = current.filter((finding) => finding.reviewState === 'ACCEPTED');
  if (accepted.length === 0) throw new Error('NO_ACCEPTED_REVISIONS');
  for (const finding of accepted) assertEvidenceStillExact(state.analysis_snapshot, finding.candidate);
  const ids = [...new Set(input.coverage_confirmation_ids || [])].sort();
  const confirmations = ids.map((id) => state.coverage_confirmations.find((row) => row.coverage_confirmation_id === id));
  if (confirmations.some((row) => !row) || !confirmations.some((row) => row.concept_id === 'bid.proposal')) {
    throw new Error('ACCEPTED_BID_COVERAGE_CONFIRMATION_REQUIRED');
  }
  if (confirmations.some((row) => row.overlay_head_id !== state.overlay_head_id)) {
    throw new Error('STALE_COVERAGE_CONFIRMATION');
  }
  const trustEnvelope = buildTrustEnvelope(state, ids);
  if (input.trust_envelope_id && input.trust_envelope_id !== trustEnvelope.trust_envelope_id) {
    throw new Error('TRUST_ENVELOPE_MISMATCH');
  }
  const body = {
    analysis_snapshot_id: input.analysis_snapshot_id,
    admission_set_id: state.analysis_snapshot.admission_set_id,
    review_head_id: state.overlay_head_id,
    coverage_confirmation_ids: ids,
    trust_envelope_id: trustEnvelope.trust_envelope_id,
    narrative_revision_id: input.narrative_revision_id || null,
    accepted_revisions: accepted.map((finding) => ({
      occurrence_id: finding.occurrence.occurrence_id,
      revision_id: finding.revisionId,
      candidate_id: finding.candidate.candidate_id,
      concept_id: finding.candidate.concept_id,
      value: finding.value,
      evidence_span_id: finding.candidate.evidence.evidence_span_id
    })),
    sealed_by: input.reviewer_id,
    sealed_at: sealedAt
  };
  return {
    trustEnvelope,
    reviewedSnapshot: { reviewed_snapshot_id: contentId('reviewed-snapshot', body), ...body }
  };
}

function buildStorylineRelease(state, input, publishedAt) {
  for (const field of ['analysis_snapshot_id', 'reviewed_snapshot_id', 'reviewer_id']) requiredString(input[field], field);
  const reviewed = state.reviewed_snapshots[input.reviewed_snapshot_id];
  if (!reviewed) throw new Error('REVIEWED_SNAPSHOT_NOT_FOUND');
  if (reviewed.review_head_id !== state.overlay_head_id) throw new Error('REVIEWED_SNAPSHOT_STALE');
  if (Object.values(state.releases).some((row) => row.reviewed_snapshot_id === input.reviewed_snapshot_id)) {
    throw new Error('REVIEWED_SNAPSHOT_ALREADY_PUBLISHED');
  }
  if ((input.expected_active_release_id ?? null) !== state.release_pointer.active_release_id) {
    throw new Error('STALE_ACTIVE_RELEASE');
  }
  if ((input.parent_release_id ?? null) !== (state.release_pointer.active_release_id ?? null)) {
    throw new Error('RELEASE_PARENT_MISMATCH');
  }
  const body = {
    transaction_id: state.analysis_snapshot.transaction_id,
    analysis_snapshot_id: input.analysis_snapshot_id,
    reviewed_snapshot_id: reviewed.reviewed_snapshot_id,
    parent_release_id: input.parent_release_id || null,
    release_state: 'REVIEWED',
    published_by: input.reviewer_id,
    published_at: publishedAt
  };
  return { storyline_release_id: contentId('storyline-release', body), ...body };
}

function buildActiveReleasePointer(state, input, activatedAt) {
  for (const field of ['analysis_snapshot_id', 'storyline_release_id', 'reviewer_id']) requiredString(input[field], field);
  const release = state.releases[input.storyline_release_id];
  if (!release || release.release_state !== 'REVIEWED') throw new Error('REVIEWED_RELEASE_NOT_FOUND');
  const reviewed = state.reviewed_snapshots[release.reviewed_snapshot_id];
  if (!reviewed || reviewed.review_head_id !== state.overlay_head_id) throw new Error('RELEASE_REVIEW_HEAD_STALE');
  if ((input.expected_active_release_id ?? null) !== state.release_pointer.active_release_id) {
    throw new Error('STALE_ACTIVE_RELEASE');
  }
  if ((release.parent_release_id ?? null) !== (state.release_pointer.active_release_id ?? null)) {
    throw new Error('ACTIVATION_LINEAGE_MISMATCH');
  }
  return {
    active_release_id: release.storyline_release_id,
    former_release_id: state.release_pointer.active_release_id,
    activated_by: input.reviewer_id,
    activated_at: activatedAt
  };
}

function buildPublicationSummary(state, storeVersion) {
  const current = state.analysis_snapshot.candidates.map((candidate) => currentFinding(state, candidate.candidate_id));
  const acceptedItems = current
    .filter((finding) => finding.reviewState === 'ACCEPTED')
    .map((finding) => ({
      candidate_id: finding.candidate.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      concept_id: finding.candidate.concept_id,
      revision_id: finding.revisionId,
      current_value: clone(finding.value),
      evidence_span_id: finding.candidate.evidence.evidence_span_id
    }));
  const excludedItems = current
    .filter((finding) => finding.reviewState !== 'ACCEPTED')
    .map((finding) => ({
      candidate_id: finding.candidate.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      concept_id: finding.candidate.concept_id,
      revision_id: finding.revisionId,
      review_state: finding.reviewState,
      disposition: finding.candidate.disposition,
      disposition_reason: finding.candidate.disposition_reason || null
    }));
  const governed = state.analysis_snapshot.admission_scope;
  const blockers = [];
  if (current.some((finding) => !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(finding.reviewState))) {
    blockers.push('REVIEW_DECISIONS_INCOMPLETE');
  }
  if (acceptedItems.length === 0) blockers.push('NO_ACCEPTED_REVISIONS');
  if (!governed || !Array.isArray(governed.source_roles) || governed.source_roles.length === 0
    || !Array.isArray(governed.governed_source_unit_ids) || governed.governed_source_unit_ids.length === 0
    || typeof governed.sec_cutoff !== 'string' || governed.sec_cutoff.length === 0
    || Number.isNaN(Date.parse(governed.sec_cutoff))) {
    blockers.push('GOVERNED_SOURCE_SCOPE_MISSING');
  }
  const governedSources = [...new Set(governed?.governed_source_unit_ids || [])].sort().map((sourceUnitId) => {
    const sourceUnit = state.analysis_snapshot.source_units.find((row) => row.source_unit_id === sourceUnitId);
    const document = sourceUnit && state.analysis_snapshot.documents.find((row) => row.document_id === sourceUnit.document_id);
    return {
      source_unit_id: sourceUnitId,
      document_id: sourceUnit?.document_id || null,
      exact_passage: sourceUnit?.text || null,
      wider_filing_url: document?.validated_final_url || null
    };
  });
  if (governedSources.some((source) => !source.document_id || !source.exact_passage || !source.wider_filing_url)) {
    blockers.push('GOVERNED_SOURCE_CONTEXT_MISSING');
  }
  for (const finding of current.filter((row) => row.reviewState === 'ACCEPTED')) {
    try {
      assertEvidenceStillExact(state.analysis_snapshot, finding.candidate);
    } catch (error) {
      if (!blockers.includes(error.message)) blockers.push(error.message);
    }
  }
  const activeRelease = state.releases[state.release_pointer.active_release_id];
  const activeReviewed = activeRelease && state.reviewed_snapshots[activeRelease.reviewed_snapshot_id];
  const alreadyCurrent = Boolean(activeReviewed && activeReviewed.review_head_id === state.overlay_head_id);
  const body = {
    analysis_snapshot_id: state.analysis_snapshot.analysis_snapshot_id,
    admission_set_id: state.analysis_snapshot.admission_set_id,
    expected_store_version: storeVersion,
    expected_overlay_head_id: state.overlay_head_id,
    expected_active_release_id: state.release_pointer.active_release_id,
    accepted_items: acceptedItems,
    excluded_items: excludedItems,
    coverage: governed ? {
      concept_id: 'bid.proposal',
      coverage_state: 'PARTIAL',
      source_roles: [...new Set(governed.source_roles || [])].sort(),
      governed_source_unit_ids: [...new Set(governed.governed_source_unit_ids || [])].sort(),
      governed_sources: governedSources,
      sec_cutoff: governed.sec_cutoff || null
    } : null,
    blockers: [...new Set(blockers)].sort(),
    status: alreadyCurrent ? 'CURRENT' : blockers.length === 0 ? 'READY' : 'BLOCKED'
  };
  return { ...body, publication_confirmation_id: contentId('publication-confirmation', body) };
}

function publicationRequestFingerprint(input) {
  return contentId('publication-request', {
    analysis_snapshot_id: input.analysis_snapshot_id,
    publication_confirmation_id: input.publication_confirmation_id,
    expected_store_version: input.expected_store_version,
    expected_overlay_head_id: input.expected_overlay_head_id ?? null,
    expected_active_release_id: input.expected_active_release_id ?? null,
    reviewer_id: input.reviewer_id
  });
}

function createReviewWorkflow({ store, clock = () => new Date().toISOString() }) {
  if (!store || typeof store.readVersioned !== 'function' || typeof store.compareAndSwap !== 'function') {
    throw new TypeError('PHASE1B_STORE_REQUIRED');
  }

  async function load(analysisSnapshotId) {
    requiredString(analysisSnapshotId, 'analysis_snapshot_id');
    const entry = await store.readVersioned(analysisSnapshotId);
    if (!entry || entry.state?.schema !== 'storylines-phase1b-review-store/1.0.0') {
      throw new Error('PHASE1B_WORKSPACE_NOT_FOUND');
    }
    return entry;
  }

  async function getReviewWorkspace({ analysis_snapshot_id }) {
    const { state, version } = await load(analysis_snapshot_id);
    const candidates = state.analysis_snapshot.candidates;
    const reviewQueue = candidates
      .filter((candidate) => REVIEWABLE_CONCEPTS.has(candidate.concept_id))
      .filter((candidate) => !['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(currentFinding(state, candidate.candidate_id).reviewState))
      .map((candidate) => reviewItem(state, candidate));
    const excluded = candidates
      .filter((candidate) => candidate.disposition === 'open_world'
        || ['REJECTED', 'DEFERRED'].includes(currentFinding(state, candidate.candidate_id).reviewState))
      .map((candidate) => {
        const finding = currentFinding(state, candidate.candidate_id);
        return {
          candidate_id: candidate.candidate_id,
          concept_id: candidate.concept_id,
          review_state: finding.reviewState,
          reason: ['REJECTED', 'DEFERRED'].includes(finding.reviewState) ? finding.reviewState : 'OPEN_WORLD',
          exact_paragraph: reviewItem(state, candidate).exact_paragraph
        };
      });
    const proposedTrustEnvelope = buildTrustEnvelope(
      state,
      state.coverage_confirmations.map((row) => row.coverage_confirmation_id)
    );
    const releaseViews = Object.values(state.releases).map((release) => {
      const reviewed = state.reviewed_snapshots[release.reviewed_snapshot_id];
      const trust = state.trust_envelopes[reviewed.trust_envelope_id];
      return {
        storyline_release_id: release.storyline_release_id,
        parent_release_id: release.parent_release_id,
        published_at: release.published_at,
        accepted_facts: reviewed.accepted_revisions.map((revision) => {
          const candidate = state.analysis_snapshot.candidates.find((row) => row.candidate_id === revision.candidate_id);
          const context = reviewItem(state, candidate);
          return {
            concept_id: revision.concept_id,
            value: clone(revision.value),
            exact_paragraph: context.exact_paragraph,
            governing_context: context.governing_context,
            wider_filing_url: context.wider_filing_url
          };
        }),
        trust_envelope: clone(trust)
      };
    });
    let inheritedReview = null;
    if (state.parent_workspace_ref?.analysis_snapshot_id) {
      const parent = await store.readVersioned(state.parent_workspace_ref.analysis_snapshot_id);
      if (parent) inheritedReview = {
        ...clone(state.parent_workspace_ref),
        review_comments: clone(parent.state.review_comments || []),
        review_overlays: clone(parent.state.review_overlays || [])
      };
    }
    return {
      analysis_snapshot_id,
      transaction_id: state.analysis_snapshot.transaction_id,
      admission_set_id: state.analysis_snapshot.admission_set_id,
      source_scope: clone(state.analysis_snapshot.admission_scope),
      store_version: version,
      overlay_head_id: state.overlay_head_id,
      review_comments: clone(state.review_comments || []),
      review_queue: reviewQueue,
      accepted_items: candidates
        .filter((candidate) => currentFinding(state, candidate.candidate_id).reviewState === 'ACCEPTED')
        .map((candidate) => reviewItem(state, candidate)),
      excluded_items: excluded,
      coverage_confirmations: clone(state.coverage_confirmations),
      current_coverage_confirmations: clone(state.coverage_confirmations.filter((row) => row.overlay_head_id === state.overlay_head_id)),
      proposed_trust_envelope: proposedTrustEnvelope,
      reviewed_snapshots: Object.values(state.reviewed_snapshots).map(clone),
      releases: Object.values(state.releases).map(clone),
      release_views: releaseViews,
      release_pointer: clone(state.release_pointer),
      replay_issues: clone(state.replay_issues),
      parent_workspace_ref: clone(state.parent_workspace_ref),
      inherited_review: inheritedReview,
      publication_summary: buildPublicationSummary(state, version)
    };
  }

  async function appendReviewComment(input) {
    for (const field of ['analysis_snapshot_id', 'reviewer_id']) requiredString(input[field], field);
    if (typeof input.text !== 'string' || input.text.trim().length === 0) {
      throw new Error('REVIEW_COMMENT_TEXT_REQUIRED');
    }
    const text = input.text.trim();
    if (text.length > 5000) throw new Error('REVIEW_COMMENT_TEXT_TOO_LONG');
    if (!Number.isInteger(input.expected_store_version) || input.expected_store_version < 0) {
      throw new Error('REVIEW_COMMENT_STORE_VERSION_REQUIRED');
    }
    const entry = await load(input.analysis_snapshot_id);
    if (input.expected_store_version !== entry.version) throw new Error('PHASE1B_STORE_STALE_VERSION');
    const body = {
      analysis_snapshot_id: input.analysis_snapshot_id,
      text,
      reviewer_id: input.reviewer_id,
      created_at: clock(),
      previous_store_version: entry.version
    };
    const comment = { review_comment_id: contentId('review-comment', body), ...body };
    const next = clone(entry.state);
    next.review_comments = [...(next.review_comments || []), comment];
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(comment);
  }

  async function appendReviewDecision(input) {
    for (const field of ['analysis_snapshot_id', 'candidate_id', 'decision', 'reviewer_id', 'reason']) {
      requiredString(input[field], field);
    }
    if (!['ACCEPT', 'EDIT', 'REJECT', 'DEFER'].includes(input.decision)) throw new Error('REVIEW_DECISION_INVALID');
    const entry = await load(input.analysis_snapshot_id);
    const state = entry.state;
    if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
    const finding = currentFinding(state, input.candidate_id);
    if (!REVIEWABLE_CONCEPTS.has(finding.candidate.concept_id) && input.decision !== 'DEFER') {
      throw new Error('PHASE1B_REVIEW_SCOPE_EXCEEDED');
    }
    if (['ACCEPTED', 'REJECTED', 'DEFERRED'].includes(finding.reviewState)) {
      throw new Error('REVIEW_ITEM_ALREADY_DECIDED');
    }
    const reviewedValue = input.decision === 'EDIT' ? clone(input.edited_value) : finding.value;
    if (['ACCEPT', 'EDIT'].includes(input.decision)) {
      assertEvidenceStillExact(state.analysis_snapshot, finding.candidate);
      assertReviewedValue(finding.candidate.concept_id, reviewedValue);
      assertConditionBidLink(state.analysis_snapshot, finding.candidate, reviewedValue);
      assertRelativeOrderEvidence(state.analysis_snapshot, finding.candidate, reviewedValue);
    }
    const reviewedAt = clock();
    const reviewState = input.decision === 'REJECT'
      ? 'REJECTED'
      : input.decision === 'DEFER' ? 'DEFERRED' : 'ACCEPTED';
    const revisionBody = {
      occurrence_id: finding.occurrence.occurrence_id,
      prior_revision_id: finding.revisionId,
      value: reviewedValue,
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      review_state: reviewState,
      reviewer_id: input.reviewer_id,
      reviewed_at: reviewedAt,
      reason: input.reason
    };
    const body = {
      analysis_snapshot_id: input.analysis_snapshot_id,
      candidate_id: finding.candidate.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      prior_revision_id: finding.revisionId,
      reviewed_revision_id: contentId('reviewed-revision', revisionBody),
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      admission_set_id: state.analysis_snapshot.admission_set_id,
      previous_overlay_head_id: state.overlay_head_id,
      decision: input.decision,
      reviewed_value: reviewedValue,
      reviewer_id: input.reviewer_id,
      reviewed_at: reviewedAt,
      reason: input.reason,
      replay_key: {
        evidence_span_id: finding.candidate.evidence.evidence_span_id,
        admission_set_id: state.analysis_snapshot.admission_set_id,
        occurrence_context: occurrenceContext(finding.occurrence)
      }
    };
    const overlay = {
      review_overlay_id: contentId('review-overlay', body),
      ...body,
      review_state: reviewState
    };
    const next = clone(state);
    next.review_overlays.push(overlay);
    next.overlay_head_id = overlay.review_overlay_id;
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(overlay);
  }

  async function confirmCoverage(input) {
    const entry = await load(input.analysis_snapshot_id);
    const confirmation = buildCoverageConfirmation(entry.state, input, clock());
    const next = clone(entry.state);
    if (!next.coverage_confirmations.some((row) => row.coverage_confirmation_id === confirmation.coverage_confirmation_id)) {
      next.coverage_confirmations.push(confirmation);
    }
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(confirmation);
  }

  async function sealReviewedStoryline(input) {
    const entry = await load(input.analysis_snapshot_id);
    const { trustEnvelope, reviewedSnapshot } = buildReviewedSnapshot(entry.state, input, clock());
    const next = clone(entry.state);
    next.trust_envelopes[trustEnvelope.trust_envelope_id] = trustEnvelope;
    next.reviewed_snapshots[reviewedSnapshot.reviewed_snapshot_id] = reviewedSnapshot;
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(reviewedSnapshot);
  }

  async function publishReviewedStoryline(input) {
    const entry = await load(input.analysis_snapshot_id);
    const release = buildStorylineRelease(entry.state, input, clock());
    const next = clone(entry.state);
    next.releases[release.storyline_release_id] = release;
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(release);
  }

  async function activateStorylineRelease(input) {
    const entry = await load(input.analysis_snapshot_id);
    const next = clone(entry.state);
    next.release_pointer = buildActiveReleasePointer(entry.state, input, clock());
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(next.release_pointer);
  }

  async function publishReviewedVersion(input) {
    for (const field of ['analysis_snapshot_id', 'publication_confirmation_id', 'reviewer_id']) {
      requiredString(input[field], field);
    }
    if (!Number.isInteger(input.expected_store_version) || input.expected_store_version < 0) {
      throw new Error('PUBLICATION_STORE_VERSION_REQUIRED');
    }
    const requestFingerprint = publicationRequestFingerprint(input);
    const entry = await load(input.analysis_snapshot_id);
    const priorOperation = entry.state.publication_operations?.[input.publication_confirmation_id];
    if (priorOperation) {
      if (priorOperation.request_fingerprint !== requestFingerprint) {
        throw new Error('PUBLICATION_IDEMPOTENCY_CONFLICT');
      }
      return clone(priorOperation.result);
    }
    if (input.expected_store_version !== entry.version) throw new Error('PHASE1B_STORE_STALE_VERSION');
    if ((input.expected_overlay_head_id ?? null) !== entry.state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
    if ((input.expected_active_release_id ?? null) !== entry.state.release_pointer.active_release_id) {
      throw new Error('STALE_ACTIVE_RELEASE');
    }
    const summary = buildPublicationSummary(entry.state, entry.version);
    if (summary.publication_confirmation_id !== input.publication_confirmation_id) {
      throw new Error('PUBLICATION_CONFIRMATION_MISMATCH');
    }
    if (summary.status !== 'READY') {
      throw new Error(`PUBLICATION_NOT_AVAILABLE:${summary.status}:${summary.blockers.join(',')}`);
    }

    const completedAt = clock();
    const next = clone(entry.state);
    const confirmation = buildCoverageConfirmation(next, {
      analysis_snapshot_id: input.analysis_snapshot_id,
      ...summary.coverage,
      expected_overlay_head_id: input.expected_overlay_head_id,
      reviewer_id: input.reviewer_id,
      reason: 'Confirmed the displayed governed source scope. Source context outside this scope is not confirmed.'
    }, completedAt);
    if (!next.coverage_confirmations.some((row) => row.coverage_confirmation_id === confirmation.coverage_confirmation_id)) {
      next.coverage_confirmations.push(confirmation);
    }
    const { trustEnvelope, reviewedSnapshot } = buildReviewedSnapshot(next, {
      analysis_snapshot_id: input.analysis_snapshot_id,
      expected_overlay_head_id: input.expected_overlay_head_id,
      coverage_confirmation_ids: [confirmation.coverage_confirmation_id],
      reviewer_id: input.reviewer_id
    }, completedAt);
    next.trust_envelopes[trustEnvelope.trust_envelope_id] = trustEnvelope;
    next.reviewed_snapshots[reviewedSnapshot.reviewed_snapshot_id] = reviewedSnapshot;
    const release = buildStorylineRelease(next, {
      analysis_snapshot_id: input.analysis_snapshot_id,
      reviewed_snapshot_id: reviewedSnapshot.reviewed_snapshot_id,
      parent_release_id: input.expected_active_release_id ?? null,
      expected_active_release_id: input.expected_active_release_id ?? null,
      reviewer_id: input.reviewer_id
    }, completedAt);
    next.releases[release.storyline_release_id] = release;
    next.release_pointer = buildActiveReleasePointer(next, {
      analysis_snapshot_id: input.analysis_snapshot_id,
      storyline_release_id: release.storyline_release_id,
      expected_active_release_id: input.expected_active_release_id ?? null,
      reviewer_id: input.reviewer_id
    }, completedAt);
    const result = {
      publication_confirmation_id: input.publication_confirmation_id,
      coverage_confirmation_id: confirmation.coverage_confirmation_id,
      trust_envelope_id: trustEnvelope.trust_envelope_id,
      reviewed_snapshot_id: reviewedSnapshot.reviewed_snapshot_id,
      storyline_release_id: release.storyline_release_id,
      parent_release_id: release.parent_release_id,
      active_release_id: next.release_pointer.active_release_id,
      former_release_id: next.release_pointer.former_release_id,
      published_at: completedAt
    };
    next.publication_operations = {
      ...(next.publication_operations || {}),
      [input.publication_confirmation_id]: {
        publication_confirmation_id: input.publication_confirmation_id,
        request_fingerprint: requestFingerprint,
        completed_at: completedAt,
        result: clone(result)
      }
    };
    try {
      await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    } catch (error) {
      const current = await load(input.analysis_snapshot_id);
      const completed = current.state.publication_operations?.[input.publication_confirmation_id];
      if (completed?.request_fingerprint === requestFingerprint) return clone(completed.result);
      throw error;
    }
    return clone(result);
  }

  async function reconsiderReviewDecision(input) {
    for (const field of ['analysis_snapshot_id', 'candidate_id', 'reviewer_id', 'reason']) {
      requiredString(input[field], field);
    }
    const entry = await load(input.analysis_snapshot_id);
    const state = entry.state;
    if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
    const finding = currentFinding(state, input.candidate_id);
    if (!REVIEWABLE_CONCEPTS.has(finding.candidate.concept_id)) throw new Error('PHASE1B_REVIEW_SCOPE_EXCEEDED');
    if (!['REJECTED', 'DEFERRED'].includes(finding.reviewState)) throw new Error('RECONSIDERATION_NOT_AVAILABLE');
    const body = {
      analysis_snapshot_id: input.analysis_snapshot_id,
      candidate_id: input.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      prior_revision_id: finding.revisionId,
      reviewed_revision_id: finding.revisionId,
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      admission_set_id: state.analysis_snapshot.admission_set_id,
      previous_overlay_head_id: state.overlay_head_id,
      decision: 'RECONSIDER',
      review_state: 'PROPOSED',
      reviewed_value: finding.value,
      reviewer_id: input.reviewer_id,
      reviewed_at: clock(),
      reason: input.reason,
      reconsidered_review_overlay_id: finding.overlay.review_overlay_id,
      replay_key: clone(finding.overlay.replay_key)
    };
    const overlay = { review_overlay_id: contentId('review-overlay', body), ...body };
    const next = clone(state);
    next.review_overlays.push(overlay);
    next.overlay_head_id = overlay.review_overlay_id;
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(overlay);
  }

  async function reopenStorylineRelease(input) {
    for (const field of ['analysis_snapshot_id', 'storyline_release_id', 'candidate_id', 'reviewer_id', 'reason']) {
      requiredString(input[field], field);
    }
    const entry = await load(input.analysis_snapshot_id);
    const state = entry.state;
    if ((input.expected_overlay_head_id ?? null) !== state.overlay_head_id) throw new Error('STALE_OVERLAY_HEAD');
    if (state.release_pointer.active_release_id !== input.storyline_release_id || !state.releases[input.storyline_release_id]) {
      throw new Error('ACTIVE_RELEASE_REQUIRED');
    }
    const finding = currentFinding(state, input.candidate_id);
    if (finding.reviewState !== 'ACCEPTED') throw new Error('ONLY_ACCEPTED_FINDING_CAN_REOPEN');
    const body = {
      analysis_snapshot_id: input.analysis_snapshot_id,
      candidate_id: input.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      prior_revision_id: finding.revisionId,
      reviewed_revision_id: finding.revisionId,
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      admission_set_id: state.analysis_snapshot.admission_set_id,
      previous_overlay_head_id: state.overlay_head_id,
      decision: 'REOPEN',
      review_state: 'PROPOSED',
      reviewed_value: finding.value,
      reviewer_id: input.reviewer_id,
      reviewed_at: clock(),
      reason: input.reason,
      reopened_release_id: input.storyline_release_id,
      replay_key: clone(finding.overlay?.replay_key || {
        evidence_span_id: finding.candidate.evidence.evidence_span_id,
        admission_set_id: state.analysis_snapshot.admission_set_id,
        occurrence_context: occurrenceContext(finding.occurrence)
      })
    };
    const overlay = { review_overlay_id: contentId('review-overlay', body), ...body };
    const next = clone(state);
    next.review_overlays.push(overlay);
    next.overlay_head_id = overlay.review_overlay_id;
    await store.compareAndSwap(input.analysis_snapshot_id, entry.version, next);
    return clone(overlay);
  }

  async function replayCorrection(input) {
    for (const field of ['source_analysis_snapshot_id', 'target_analysis_snapshot_id', 'review_overlay_id']) {
      requiredString(input[field], field);
    }
    if (input.source_analysis_snapshot_id === input.target_analysis_snapshot_id) {
      throw new Error('PHASE1B_REPLAY_DISTINCT_WORKSPACES_REQUIRED');
    }
    if (typeof store.compareAndSwapPair !== 'function') throw new Error('ATOMIC_REPLAY_STORE_REQUIRED');
    const source = await load(input.source_analysis_snapshot_id);
    const correction = source.state.review_overlays.find((row) => row.review_overlay_id === input.review_overlay_id);
    if (!correction || !['EDIT', 'ACCEPT', 'REJECT', 'DEFER'].includes(correction.decision)) {
      throw new Error('REPLAYABLE_REVIEW_OVERLAY_NOT_FOUND');
    }
    if (currentOverlay(source.state, correction.candidate_id)?.review_overlay_id !== correction.review_overlay_id) {
      throw new Error('OBSOLETE_REVIEW_OVERLAY');
    }
    const target = await load(input.target_analysis_snapshot_id);
    if ((input.expected_target_overlay_head_id ?? null) !== target.state.overlay_head_id) {
      throw new Error('STALE_TARGET_OVERLAY_HEAD');
    }
    const priorReplay = target.state.review_overlays.find((row) => row.replayed_from_review_overlay_id === correction.review_overlay_id);
    if (priorReplay) return clone(priorReplay);
    const lineageMatches = admissionDescendsFrom(target.state.analysis_snapshot, correction.replay_key.admission_set_id);
    const matches = lineageMatches ? target.state.analysis_snapshot.candidates.filter((candidate) => {
      const records = candidateRecords(target.state.analysis_snapshot, candidate.candidate_id);
      return candidate.evidence.evidence_span_id === correction.replay_key.evidence_span_id
        && contentId('occurrence-context', occurrenceContext(records.occurrence)) === contentId('occurrence-context', correction.replay_key.occurrence_context);
    }) : [];
    if (matches.length !== 1) {
      const issue = {
        replay_issue_id: contentId('correction-replay-issue', {
          source_review_overlay_id: correction.review_overlay_id,
          target_analysis_snapshot_id: input.target_analysis_snapshot_id,
          match_count: matches.length,
          admission_lineage_match: lineageMatches
        }),
        source_review_overlay_id: correction.review_overlay_id,
        target_analysis_snapshot_id: input.target_analysis_snapshot_id,
        match_count: matches.length,
        admission_lineage_match: lineageMatches,
        disposition: 'review_queue'
      };
      const next = clone(target.state);
      next.replay_issues.push(issue);
      await store.compareAndSwapPair({
        sourceKey: input.source_analysis_snapshot_id,
        expectedSourceVersion: source.version,
        targetKey: input.target_analysis_snapshot_id,
        expectedTargetVersion: target.version,
        nextTargetState: next
      });
      return clone(issue);
    }
    const finding = currentFinding(target.state, matches[0].candidate_id);
    if (finding.reviewState !== 'PROPOSED') throw new Error('TARGET_REVIEW_DECISION_EXISTS');
    const body = {
      analysis_snapshot_id: input.target_analysis_snapshot_id,
      candidate_id: finding.candidate.candidate_id,
      occurrence_id: finding.occurrence.occurrence_id,
      prior_revision_id: finding.revisionId,
      reviewed_revision_id: correction.reviewed_revision_id,
      evidence_span_id: finding.candidate.evidence.evidence_span_id,
      admission_set_id: target.state.analysis_snapshot.admission_set_id,
      previous_overlay_head_id: target.state.overlay_head_id,
      decision: correction.decision,
      review_state: correction.review_state,
      reviewed_value: clone(correction.reviewed_value),
      reviewer_id: correction.reviewer_id,
      reviewed_at: clock(),
      reason: correction.reason,
      replayed_from_review_overlay_id: correction.review_overlay_id,
      replay_key: {
        ...clone(correction.replay_key),
        admission_set_id: target.state.analysis_snapshot.admission_set_id
      }
    };
    const overlay = { review_overlay_id: contentId('review-overlay', body), ...body };
    const next = clone(target.state);
    next.review_overlays.push(overlay);
    next.overlay_head_id = overlay.review_overlay_id;
    await store.compareAndSwapPair({
      sourceKey: input.source_analysis_snapshot_id,
      expectedSourceVersion: source.version,
      targetKey: input.target_analysis_snapshot_id,
      expectedTargetVersion: target.version,
      nextTargetState: next
    });
    return clone(overlay);
  }

  async function getStorylineRelease({ analysis_snapshot_id, storyline_release_id }) {
    const { state } = await load(analysis_snapshot_id);
    const release = state.releases[storyline_release_id];
    if (!release) throw new Error('STORYLINE_RELEASE_NOT_FOUND');
    const reviewed = state.reviewed_snapshots[release.reviewed_snapshot_id];
    return {
      ...clone(release),
      reviewed_snapshot: clone(reviewed),
      trust_envelope: clone(state.trust_envelopes[reviewed.trust_envelope_id])
    };
  }

  return {
    activateStorylineRelease,
    appendReviewComment,
    appendReviewDecision,
    confirmCoverage,
    getReviewWorkspace,
    getStorylineRelease,
    publishReviewedVersion,
    publishReviewedStoryline,
    reconsiderReviewDecision,
    reopenStorylineRelease,
    replayCorrection,
    sealReviewedStoryline
  };
}

module.exports = { createReviewWorkflow };
