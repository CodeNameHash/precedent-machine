'use strict';

const { reviewStatus } = require('./review-status');

const { ProductPhase1StoreError } = require('./phase-1-store');
const { ProductPhase3Store } = require('./phase-3-store');
const {
  applyReviewCommand, initialiseReviewState, normaliseReviewRelationships,
  relationshipReviewIsCoherent, ProductReviewError,
} = require('./review-state');
const { ProductReleaseEvaluationError } = require('./release-evaluation');
const { ProductRequestAuthError, getProductActor, requireSameOriginMutation } = require('./request-auth');
const { partyIdentityNeedsDisplayRepair, recoverPartyIdentityForDisplay } = require('./sec-intake');
const { legalSchemaForVersion } = require('./legal-schema-selection');
const { reviewerForRequest } = require('./reviewers');

// Work package 50 (finding (276)): the most item decisions one save takes.
const BATCH_LIMIT = 500;
const BATCHABLE = new Set(['DECIDE_ITEM', 'COMMENT_ITEM', 'RESET_ITEM', 'ADD_MISSING_FACT']);
// Item commands that record which declared reviewer made them.
const REVIEWER_STAMPED = new Set(['DECIDE_ITEM', 'COMMENT_ITEM', 'RESET_ITEM']);

// The reviewer is always the one the server resolved from the pm_reviewer
// cookie (or null): a reviewer sent in the body is replaced, never trusted.
function withReviewer(command, reviewer) {
  if (!command || !REVIEWER_STAMPED.has(command.type)) return command;
  return {
    ...command,
    reviewer: reviewer
      ? { id: reviewer.id, name: reviewer.name, level: reviewer.level, trusted: reviewer.trusted === true }
      : null,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function reviewTimingHistory(review) {
  const publications = [...(review.publications || [])]
    .sort((left, right) => (right.publication_version || 0) - (left.publication_version || 0));
  if (publications.length === 0) return { hasPriorPublication: false };
  const latestPublication = publications[0];
  const draftTransitions = (review.revisions || []).filter((revision) => (
    ['REOPEN', 'RESTORE'].includes(revision.event_type)
    && revision.version > latestPublication.review_version
  )).sort((left, right) => (left.version || 0) - (right.version || 0));
  return {
    hasPriorPublication: true,
    accumulatedDraftSeconds: latestPublication.metrics?.review_time_seconds,
    activeDraftStartedAt: draftTransitions[0]?.created_at,
  };
}

function projectReviewRelationships(review, analysis) {
  if (!review || review.state?.status !== 'DRAFT') return review;
  const state = normaliseReviewRelationships(review.state, analysis);
  return {
    ...review,
    state: {
      ...state,
      relationship_review_coherent: relationshipReviewIsCoherent(state, analysis, legalSchemaForVersion(analysis.legal_schema_version)),
    },
  };
}

async function presentAnalysisIdentity(analysis, store, runId) {
  const parties = analysis.source_document?.parties;
  if (!partyIdentityNeedsDisplayRepair(parties)) return analysis;
  const { sourceDocument } = await store.getRunContext(runId);
  const displayParties = recoverPartyIdentityForDisplay(parties, sourceDocument.canonical_text);
  if (!displayParties) return analysis;
  return {
    ...analysis,
    source_document: { ...analysis.source_document, display_parties: displayParties },
  };
}

function createProductReviewHandler({
  getClient, storeFactory = (client) => new ProductPhase3Store({ client }), actorResolver = getProductActor,
  reviewerResolver = reviewerForRequest, clock, statusOnly = false,
} = {}) {
  if (typeof getClient !== 'function') throw new TypeError('getClient is required');
  return async function productReviewHandler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    const runId = Array.isArray(req.query?.id) ? req.query.id[0] : req.query?.id;
    if (!UUID.test(runId || '')) return res.status(400).json({ error: 'Invalid analysis run ID' });
    if (statusOnly && req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
    try {
      const actor = await actorResolver(req);
      if (req.method === 'POST') requireSameOriginMutation(req);
      const client = getClient();
      if (!client) return res.status(500).json({ error: 'Product database is not configured' });
      const store = storeFactory(client);
      await store.assertAccess({ runId, actor });
      if (statusOnly) {
        const review = await store.getReview({ runId, actor });
        return res.status(200).json({ schema_version: 'PRODUCT_REVIEW_STATUS/V1', run_id: runId, review: reviewStatus(review) });
      }
      const analysis = await store.getAgreementAnalysis(runId);
      if (analysis.kind !== 'draftAnalysis') return res.status(409).json({ error: 'Analysis is not ready', analysis });
      let review = await store.getReview({ runId, actor });
      if (!review) {
        await store.initialiseReview({ runId, state: initialiseReviewState(analysis), actor });
        review = await store.getReview({ runId, actor });
      }
      const referenceSources = typeof store.listReferenceSources === 'function'
        ? await store.listReferenceSources({ actor }) : [];
      if (req.method === 'GET') return res.status(200).json({
        schema_version: 'PRODUCT_REVIEW_WORKSPACE/V1', analysis: await presentAnalysisIdentity(analysis, store, runId),
        review: projectReviewRelationships(review, analysis), reference_sources: referenceSources,
      });
      const body = req.body || {};
      const rawBatch = Array.isArray(body.commands) ? body.commands : null;
      if (!Number.isInteger(body.expected_version) || typeof body.idempotency_key !== 'string'
        || (!body.command && !rawBatch)) {
        return res.status(400).json({ error: 'Invalid review command' });
      }
      const reviewer = await reviewerResolver({ req, client });
      const batch = rawBatch ? rawBatch.map((command) => withReviewer(command, reviewer)) : null;
      if (batch) {
        // A batch records several item-level decisions in one save (work
        // package 50, plan finding (276)): the review of a 97-section deal
        // is 2,398 decisions, and one save per decision is 47 seconds each
        // because every save validates the whole state. Each command in the
        // batch is applied and recorded individually — this changes how they
        // are transported, not what a decision is. Only item-level commands
        // may be batched: publication, release and restore are their own
        // events.
        if (body.command) return res.status(400).json({ error: 'Send one command or a batch, not both' });
        if (batch.length === 0 || batch.length > BATCH_LIMIT) return res.status(400).json({ error: 'Invalid review batch' });
        if (batch.some((command) => !command || !BATCHABLE.has(command.type))) return res.status(400).json({ error: 'Invalid review batch' });
        const legalSchema = legalSchemaForVersion(analysis.legal_schema_version);
        let state = review.state;
        for (const command of batch) {
          state = applyReviewCommand(state, command, { analysis, legalSchema, clock });
        }
        review = await store.saveReview({
          runId, expectedVersion: body.expected_version, state, actor, eventType: 'SAVE',
          // The audit row keeps every command, not just a count: it is the
          // record of which decision was made on which item, and the
          // database's idempotency comparison is content-addressed, so two
          // different batches of the same size are not the same action (the
          // review of 2026-10-25, findings 5 and 6).
          idempotencyKey: body.idempotency_key, command: { type: 'BATCH', commands: batch },
        });
        // A batch answer carries the review, not the 22 MB workspace: the
        // driver that sends batches needs the new version and the decisions,
        // and projecting the whole analysis for every batch is most of what
        // made a save take 40 seconds (work package 50, finding (276)).
        review = await store.getReview({ runId, actor });
        return res.status(200).json({
          schema_version: 'PRODUCT_REVIEW_WORKSPACE/V1', version: review.version, status: review.status,
          review: projectReviewRelationships(review, analysis),
        });
      } else if (body.command.type === 'RESTORE') {
        review = await store.restoreReview({
          runId, expectedVersion: body.expected_version, restoreVersion: body.command.restore_version,
          actor, idempotencyKey: body.idempotency_key,
        });
      } else {
        const command = body.command.type === 'EVALUATE_RELEASE'
          ? { ...body.command, reviewer_identity: actor }
          : withReviewer(body.command, reviewer);
        const timing = body.command.type === 'EVALUATE_RELEASE' ? await store.getReleaseTiming({ runId }) : undefined;
        const state = applyReviewCommand(review.state, command, {
          analysis, legalSchema: legalSchemaForVersion(analysis.legal_schema_version), timing, clock, reviewHistory: reviewTimingHistory(review), referenceSources,
        });
        const eventType = ['PUBLISH', 'REOPEN', 'EVALUATE_RELEASE', 'ACTIVATE_RELEASE', 'ROLLBACK_RELEASE'].includes(body.command.type)
          ? body.command.type : 'SAVE';
        review = await store.saveReview({
          runId, expectedVersion: body.expected_version, state, actor, eventType,
          idempotencyKey: body.idempotency_key, command,
        });
      }
      review = await store.getReview({ runId, actor });
      // A browser that already holds this completed draft can keep its source
      // and proposals. Return the freshly read review, including concurrent edits.
      if (BATCHABLE.has(body.command.type) && typeof analysis.draft_analysis_id === 'string'
        && analysis.draft_analysis_id && body.known_draft_analysis_id === analysis.draft_analysis_id) {
        return res.status(200).json({
          schema_version: 'PRODUCT_REVIEW_UPDATE/V1',
          review: projectReviewRelationships(review, analysis), reference_sources: referenceSources,
        });
      }
      return res.status(200).json({
        schema_version: 'PRODUCT_REVIEW_WORKSPACE/V1', analysis: await presentAnalysisIdentity(analysis, store, runId),
        review: projectReviewRelationships(review, analysis), reference_sources: referenceSources,
      });
    } catch (error) {
      if (error instanceof ProductRequestAuthError) return res.status(error.code === 'CSRF_REQUIRED' ? 403 : 401).json({ error: error.code });
      if (error instanceof ProductReviewError) return res.status(422).json({ error: error.code, message: error.message });
      if (error instanceof ProductReleaseEvaluationError) return res.status(422).json({ error: error.code, message: error.message });
      if (error instanceof ProductPhase1StoreError && error.code === 'OPTIMISTIC_LOCK_CONFLICT') return res.status(409).json({ error: error.code });
      if (error instanceof ProductPhase1StoreError && error.code === 'ACCESS_DENIED') return res.status(404).json({ error: 'Analysis run not found' });
      // The database's own publication rules refuse a state the JavaScript
      // accepted (a published-fact source gap, a summary the RPC will not
      // publish). That is a refusal of the request, not a server fault: the
      // reason is in the message and the client should see it (finding
      // (279)). Before this, every such refusal was the opaque 500 "Product
      // review could not be updated".
      if (error instanceof ProductPhase1StoreError && ['REVIEW_NOT_PUBLISHABLE', 'IDEMPOTENCY_CONFLICT'].includes(error.code)) {
        return res.status(422).json({ error: error.code, message: error.message.replace(/^[A-Z_]+: /, '') });
      }
      // A database-level failure keeps its own words in the body so the
      // operator can read what the RPC objected to without the deployment's
      // logs (finding (279)): the message is the Postgres error, and it
      // carries no credential.
      if (error instanceof ProductPhase1StoreError && error.code === 'DATABASE_ERROR') {
        console.error('[product-review]', error);
        return res.status(500).json({ error: 'DATABASE_ERROR', message: error.message });
      }
      console.error('[product-review]', error);
      return res.status(500).json({ error: 'Product review could not be updated' });
    }
  };
}

module.exports = { createProductReviewHandler, presentAnalysisIdentity, projectReviewRelationships };
