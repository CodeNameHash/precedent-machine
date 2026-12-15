const {
  EXPANDED_BID_EXTRACTION_PROFILE,
  createMemoryPhase1AStore,
  createPhase1AAnalysis
} = require('./phase1a-analysis');
const { contentId } = require('./phase0-analysis');
const { createModelProvider } = require('./phase1a-model-provider');
const { createVerifiedRehydratingSourceCore } = require('./phase1b-source-context');
const { BID_QUOTATION, BOARD_QUOTATION } = require('./metsera-phase1b-seed');
const { sha256 } = require('./utf8-coordinates');

const ANNOUNCEMENT_BASIS_QUOTATION = 'this improved proposal was made on the basis that Metsera would announce a transaction with Pfizer on or around September 22, 2025';
const POST_DATE_WILLINGNESS_QUOTATION = 'Pfizer may not be prepared to enter into a transaction with Metsera thereafter';
const CHILD_WORKSPACE_KEY = 'metsera-phase1b-bid-refinement';
const REFINEMENT_MARKER = 'METSERA_BID_REFINEMENT_V1';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createMetseraBidRefinementProvider() {
  return createModelProvider({
    provider: 'checked-recorded-response',
    model: 'metsera-expanded-bid-profile',
    parameters: { temperature: 0, live_call: false },
    complete: async (request) => {
      if (request.purpose === 'cross-unit-linkage') {
        const bid = request.candidates.find((row) => row.concept_id === 'bid.proposal');
        const board = request.candidates.find((row) => row.concept_id === 'bid.board_discussion');
        return { links: bid && board ? [{ candidate_id: bid.candidate_id, related_candidate_id: board.candidate_id, relationship: 'CONTEXT_FOR' }] : [] };
      }
      if (request.source_unit.text.includes(BID_QUOTATION)) {
        if (!request.source_unit.text.includes(ANNOUNCEMENT_BASIS_QUOTATION)
          || !request.source_unit.text.includes(POST_DATE_WILLINGNESS_QUOTATION)) {
          throw new Error('METSERA_REFINEMENT_CONDITIONS_NOT_IN_SAVED_UNIT');
        }
        return {
          candidates: [
            {
              concept_id: 'bid.proposal',
              value: {
                bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21',
                consideration: '$47.50 cash plus one non-tradeable CVR worth up to $22.50 per share'
              },
              quotation: BID_QUOTATION
            },
            {
              concept_id: 'bid.announcement_basis',
              value: {
                bidder: 'Pfizer', target: 'Metsera', announcement_date: '2025-09-22',
                date_qualifier: 'ON_OR_AROUND', basis: 'PROPOSAL_BASIS',
                related_bid_evidence_sha256: sha256(Buffer.from(BID_QUOTATION, 'utf8'))
              },
              quotation: ANNOUNCEMENT_BASIS_QUOTATION
            },
            {
              concept_id: 'bid.post_date_willingness',
              value: {
                bidder: 'Pfizer', target: 'Metsera', timing_reference: 'THEREAFTER',
                modality: 'MAY_NOT', willingness: 'ENTER_TRANSACTION',
                related_bid_evidence_sha256: sha256(Buffer.from(BID_QUOTATION, 'utf8'))
              },
              quotation: POST_DATE_WILLINGNESS_QUOTATION
            }
          ],
          proposed_coverage: {
            state: 'COMPLETE',
            concept_ids: ['bid.proposal', 'bid.announcement_basis', 'bid.post_date_willingness']
          }
        };
      }
      return {
        candidates: [{ concept_id: 'bid.board_discussion', value: { proposal_label: 'September 21 Pfizer Proposal' }, quotation: BOARD_QUOTATION }],
        proposed_coverage: { state: 'COMPLETE', concept_ids: ['bid.board_discussion'] }
      };
    },
    usageFor: (request) => ({
      input_tokens: Math.ceil(Buffer.byteLength(JSON.stringify(request), 'utf8') / 4),
      output_tokens: request.purpose === 'cross-unit-linkage' ? 35 : 150,
      cost_usd: 0
    })
  });
}

async function createMetseraBidRefinementSnapshot({ parentSnapshot, loadSource, provider = createMetseraBidRefinementProvider() }) {
  const sourceCore = createVerifiedRehydratingSourceCore({ snapshot: parentSnapshot, loadSource });
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({
    sourceCore,
    provider,
    store,
    extractionProfile: EXPANDED_BID_EXTRACTION_PROFILE
  });
  const started = await analysis.startStorylineAnalysis({
    transaction_id: parentSnapshot.transaction_id,
    admission_set_id: parentSnapshot.admission_set_id,
    extraction_profile_id: EXPANDED_BID_EXTRACTION_PROFILE.profile_id,
    idempotency_key: `metsera-bid-refinement:${parentSnapshot.analysis_snapshot_id}:${EXPANDED_BID_EXTRACTION_PROFILE.version}`
  });
  const completed = await analysis.resumeStorylineAnalysis(started.analysis_run_id);
  if (completed.status !== 'ready') throw new Error('METSERA_BID_REFINEMENT_NOT_READY');
  const snapshot = store.getSnapshot(completed.analysis_snapshot_id);
  const { analysis_snapshot_id: ignored, ...body } = snapshot;
  const childBody = {
    ...body,
    admission_scope: clone(parentSnapshot.admission_scope),
    parent_analysis_snapshot_id: parentSnapshot.analysis_snapshot_id,
    refinement_marker: REFINEMENT_MARKER,
    provider_label: 'Checked recorded provider, no paid model call',
    bid_ordering_state: 'UNKNOWN_NO_EXPLICIT_BID_TO_BID_SEQUENCE_IN_SUPPLIED_UNITS'
  };
  return { analysis_snapshot_id: contentId('analysis-snapshot', childBody), ...childBody };
}

async function installMetseraBidRefinementWorkspace({ store, parentWorkspaceKey = 'metsera-phase1b', loadSource }) {
  const parent = await store.readByWorkspaceKey(parentWorkspaceKey);
  if (!parent) throw new Error('PARENT_REVIEW_WORKSPACE_NOT_FOUND');
  const accepted = parent.state.analysis_snapshot.candidates.filter((candidate) => candidate.concept_id === 'bid.proposal')
    .map((candidate) => [...parent.state.review_overlays].reverse().find((overlay) => overlay.candidate_id === candidate.candidate_id))
    .filter((overlay) => overlay?.review_state === 'ACCEPTED');
  if (accepted.length !== 1) throw new Error('PARENT_ACCEPTED_BID_NOT_UNIQUE');
  let selected = await store.readByWorkspaceKey(CHILD_WORKSPACE_KEY);
  if (!selected) {
    const proposedSnapshot = await createMetseraBidRefinementSnapshot({ parentSnapshot: parent.state.analysis_snapshot, loadSource });
    await store.ensureWorkspace(proposedSnapshot, CHILD_WORKSPACE_KEY, {
      parentWorkspaceRef: {
        workspace_key: parentWorkspaceKey,
        analysis_snapshot_id: parent.state.analysis_snapshot.analysis_snapshot_id
      }
    });
    selected = await store.readByWorkspaceKey(CHILD_WORKSPACE_KEY);
  }
  const childSnapshot = selected.state.analysis_snapshot;
  const expectedParentRef = {
    workspace_key: parentWorkspaceKey,
    analysis_snapshot_id: parent.state.analysis_snapshot.analysis_snapshot_id
  };
  const parentRef = selected.state.parent_workspace_ref;
  if (!parentRef || typeof parentRef !== 'object' || Array.isArray(parentRef)
    || Object.keys(parentRef).length !== 2
    || parentRef.workspace_key !== expectedParentRef.workspace_key
    || parentRef.analysis_snapshot_id !== expectedParentRef.analysis_snapshot_id
    || childSnapshot.parent_analysis_snapshot_id !== parent.state.analysis_snapshot.analysis_snapshot_id
    || childSnapshot.transaction_id !== parent.state.analysis_snapshot.transaction_id
    || childSnapshot.admission_set_id !== parent.state.analysis_snapshot.admission_set_id
    || childSnapshot.refinement_marker !== REFINEMENT_MARKER
    || childSnapshot.extraction_profile?.version !== EXPANDED_BID_EXTRACTION_PROFILE.version
    || contentId('extraction-profile', childSnapshot.extraction_profile) !== contentId('extraction-profile', EXPANDED_BID_EXTRACTION_PROFILE)) {
    throw new Error('CHILD_REFINEMENT_WORKSPACE_MISMATCH');
  }
  const priorReplay = selected.state.review_overlays.find((row) => row.replayed_from_review_overlay_id === accepted[0].review_overlay_id);
  if (priorReplay) return { workspace_key: CHILD_WORKSPACE_KEY, analysis_snapshot_id: childSnapshot.analysis_snapshot_id, replay: clone(priorReplay) };
  if (selected.state.review_overlays.length > 0) throw new Error('CHILD_REVIEW_ALREADY_STARTED');
  const review = require('./phase1b-review').createReviewWorkflow({ store });
  let replay;
  try {
    replay = await review.replayCorrection({
      source_analysis_snapshot_id: parent.state.analysis_snapshot.analysis_snapshot_id,
      target_analysis_snapshot_id: childSnapshot.analysis_snapshot_id,
      review_overlay_id: accepted[0].review_overlay_id,
      expected_target_overlay_head_id: null
    });
  } catch (error) {
    if (!/STALE/.test(error.message || '')) throw error;
    const current = await store.readVersioned(childSnapshot.analysis_snapshot_id);
    replay = current?.state.review_overlays.find((row) => row.replayed_from_review_overlay_id === accepted[0].review_overlay_id);
    if (!replay) throw error;
  }
  if (replay.review_state !== 'ACCEPTED') throw new Error('CHILD_ACCEPTANCE_REPLAY_UNRESOLVED');
  return { workspace_key: CHILD_WORKSPACE_KEY, analysis_snapshot_id: childSnapshot.analysis_snapshot_id, replay };
}

module.exports = {
  ANNOUNCEMENT_BASIS_QUOTATION,
  CHILD_WORKSPACE_KEY,
  POST_DATE_WILLINGNESS_QUOTATION,
  REFINEMENT_MARKER,
  createMetseraBidRefinementProvider,
  createMetseraBidRefinementSnapshot,
  installMetseraBidRefinementWorkspace
};
