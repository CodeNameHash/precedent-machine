'use strict';

const { ProductPhase1Store, ProductPhase1StoreError, failureRecord } = require('./phase-1-store');
const { assertRunModelConfig } = require('./product-model-config');
const { ISSUE_VERSION, SECTION_DRAFT_VERSION } = require('./agreement-draft');
const { validateFactComponents, walk, VALUE_KINDS } = require('./fact-components');
const { validateFactConclusions } = require('./fact-conclusions');
const tableShapes = require('../../contracts/product/table-shapes.v3.json');
const { contentId } = require('../canonical-v2/canonical-bytes');

function rpcError(name, error) {
  const message = error?.message || `${name} failed`;
  const code = /stale section/i.test(message) ? 'STALE_SECTION_ATTEMPT'
    : /collision|duplicate key/i.test(message) ? 'PERSISTENCE_CONFLICT'
      : /incomplete|identity review/i.test(message) ? 'RUN_NOT_FINALIZABLE' : 'DATABASE_ERROR';
  return new ProductPhase1StoreError(code, message, error);
}

function byNode(items, nodeKey = 'structure_node_id') {
  const map = new Map();
  for (const item of items) {
    const nodeId = item[nodeKey];
    if (!map.has(nodeId)) map.set(nodeId, []);
    map.get(nodeId).push(item);
  }
  return map;
}

function sortedStrings(items) {
  return [...items].sort((left, right) => left.localeCompare(right));
}

function sortedObjects(items) {
  return [...items].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
}

function draftFinalizationInput(draft) {
  return {
    schema_version: 'PRODUCT_DRAFT_FINALIZATION/V1',
    draft_analysis_id: draft.draft_analysis_id,
    source_document_id: draft.source_document_id,
    agreement_structure_id: draft.agreement_structure_id,
    legal_schema_version: draft.legal_schema_version,
    legal_schema_revision: draft.legal_schema_revision,
    totals: draft.totals,
    global_issues: draft.issues.filter((item) => item.structure_node_id == null),
    global_coverage_assertions: draft.coverage_assertions.filter((item) => item.structure_node_id == null),
    components: {
      sections: sortedObjects(draft.sections.map((item) => ({
        node_id: item.node_id,
        section_routing_id: item.section_routing_id,
        source_closure_id: item.source_closure_id,
      }))),
      residual_pass_ids: sortedStrings(draft.residual_passes.map((item) => item.residual_pass_id)),
      model_call_ids: sortedStrings(draft.model_calls.map((item) => item.model_call_id)),
      source_closure_ids: sortedStrings(draft.source_closures.map((item) => item.source_closure_id)),
      span_ids: sortedStrings(draft.spans.map((item) => item.span_id)),
      source_closure_spans: sortedObjects(draft.source_closures.flatMap((closure) => closure.spans.map((span) => ({
        source_closure_id: closure.source_closure_id, span_id: span.span_id,
      })))),
      section_routing_ids: sortedStrings(draft.section_routings.map((item) => item.section_routing_id)),
      proposition_group_ids: sortedStrings(draft.proposition_groups.map((item) => item.proposition_group_id)),
      proposal_ids: sortedStrings(draft.proposals.map((item) => item.proposal_id)),
      proposal_spans: sortedObjects(draft.proposals.flatMap((proposal) => proposal.source_span_ids.map((spanId, ordinal) => ({
        proposal_id: proposal.proposal_id, span_id: spanId, ordinal,
      })))),
      fact_link_ids: sortedStrings(draft.fact_links.map((item) => item.fact_link_id)),
      fact_link_spans: sortedObjects(draft.fact_links.flatMap((link) => link.source_span_ids.map((spanId, ordinal) => ({
        fact_link_id: link.fact_link_id, span_id: spanId, ordinal,
      })))),
      section_issue_ids: sortedStrings(draft.issues.filter((item) => item.structure_node_id != null).map((item) => item.issue_id)),
      section_coverage_assertion_ids: sortedStrings(draft.coverage_assertions
        .filter((item) => item.structure_node_id != null).map((item) => item.coverage_assertion_id)),
    },
  };
}

function crossSectionRelationshipStagingInput(draft) {
  const links = draft.fact_links.filter((link) => link.schema_version === 'PRODUCT_FACT_LINK/V2');
  const crossSectionIssues = draft.issues.filter((issue) => (
    issue.code === 'CROSS_SECTION_RELATIONSHIP_UNRESOLVED'
  ));
  const requiredSpanIds = new Set([
    ...links.flatMap((link) => [...link.source_span_ids, ...link.target_source_span_ids]),
    ...crossSectionIssues.flatMap((issue) => issue.source_span_ids || []),
  ]);
  return {
    schema_version: 'PRODUCT_CROSS_SECTION_RELATIONSHIP_STAGING/V1',
    source_document_id: draft.source_document_id,
    spans: draft.spans.filter((span) => requiredSpanIds.has(span.span_id)),
    source_closure_spans: draft.source_closures.flatMap((closure) => closure.spans
      .filter((span) => requiredSpanIds.has(span.span_id))
      .map((span) => ({ source_closure_id: closure.source_closure_id, span_id: span.span_id }))),
    links,
  };
}

const RESULT_TABLE_ORDER = Object.freeze({
  product_section_results: ['structure_node_id'],
  product_model_calls: ['model_call_id'],
  product_source_closures: ['source_closure_id'],
  product_source_spans: ['span_id'],
  product_source_closure_spans: ['source_closure_id', 'span_id'],
  product_section_routings: ['authored_order', 'section_routing_id'],
  product_proposition_groups: ['proposition_group_id'],
  product_proposals: ['proposal_id'],
  product_fact_links: ['fact_link_id'],
  product_issues: ['issue_id'],
  product_coverage_assertions: ['coverage_assertion_id'],
  product_residual_passes: ['residual_pass_id'],
  // Every order must be total within a run (it ends in the table's own
  // key): loadCompletedSectionResults pages with range(), and Postgres may
  // order tied rows differently on each page. Metsera generation 7,
  // 2026-09-14: component rows were paged by (proposal_id, ordinal) alone;
  // a child and a top-level sibling share an ordinal, the tie fell across
  // the 2500-row page boundary, one row came back twice and one never, and
  // draft finalisation failed with DRAFT_NESTED_IDENTITY on that proposal.
  product_fact_components: ['proposal_id', 'ordinal', 'component_id'],
  product_fact_headlines: ['proposal_id'],
  product_fact_conclusions: ['proposal_id'],
});

// FACT_COMPONENTS/V2 (contracts/product/fact-components.v2.json). A section
// result's proposals carry `components` (a tree) and `headline` when the
// section was extracted under the V2 fact model. Flattening happens here,
// on the way into the atomic section commit, so the tree can be stored as
// rows (product_fact_components, product_fact_headlines) alongside the
// proposal instead of only inside its opaque jsonb payload.
function flattenComponentRows(components, proposalId) {
  const rows = [];
  for (const [component, path, parent] of walk(components)) {
    rows.push({
      proposal_id: proposalId,
      component_id: component.component_id,
      parent_component_id: parent ? parent.component_id : null,
      ordinal: path[path.length - 1],
      kind: component.kind,
      label: component.label ?? null,
      text: component.text,
      source_span_id: component.source_span_id ?? null,
      start_byte: Number.isSafeInteger(component.start_byte) ? component.start_byte : null,
      end_byte: Number.isSafeInteger(component.end_byte) ? component.end_byte : null,
      origin: component.origin,
      origin_structure_node_id: component.origin_structure_node_id ?? null,
      gap_before: component.gap_before === true,
      value: component.value ?? null,
      members: component.members ?? null,
      resolves_to: component.resolves_to ?? null,
    });
  }
  return rows;
}

function makeFactComponentsIssue({ problems, familyKey, subtypeKey, nodeId, proposalId, sourceClosureId, sourceSpanIds }) {
  const body = {
    schema_version: ISSUE_VERSION,
    kind: 'VALIDATION',
    code: 'INVALID_FACT_COMPONENTS',
    message: JSON.stringify(problems),
    family_key: familyKey ?? null,
    subtype_key: subtypeKey ?? null,
    structure_node_id: nodeId ?? null,
    proposal_id: proposalId ?? null,
    source_closure_id: sourceClosureId ?? null,
    source_span_ids: sourceSpanIds || [],
    state: 'OPEN',
  };
  return { ...body, issue_id: contentId(ISSUE_VERSION, body) };
}

function makeFactConclusionsIssue({ problems, familyKey, subtypeKey, nodeId, proposalId, sourceClosureId, sourceSpanIds }) {
  const body = {
    schema_version: ISSUE_VERSION,
    kind: 'NOTE',
    code: 'CONCLUSIONS_DROPPED',
    message: JSON.stringify(problems),
    family_key: familyKey ?? null,
    subtype_key: subtypeKey ?? null,
    structure_node_id: nodeId ?? null,
    proposal_id: proposalId ?? null,
    source_closure_id: sourceClosureId ?? null,
    source_span_ids: sourceSpanIds || [],
    state: 'OPEN',
  };
  return { ...body, issue_id: contentId(ISSUE_VERSION, body) };
}

// Validates every V2 proposal's component tree before the section commit.
// A tree with problems is never written to product_fact_components /
// product_fact_headlines; the proposal is marked INVALID and an issue
// records the problems. A V1 proposal (no `components`/`headline`) passes
// through unchanged, so V1 runs are unaffected.
function prepareSectionResultForCommit(result) {
  const spansById = new Map((result.spans || []).map((span) => [span.span_id, span]));
  const issues = [...result.issues];
  const factComponentRows = [];
  const factHeadlineRows = [];
  const factConclusionRows = [];
  const proposals = result.proposals.map((proposal) => {
    if (!Array.isArray(proposal.components) || !proposal.headline) return proposal;
    const problems = validateFactComponents(proposal, { spansById });
    if (problems.length > 0) {
      issues.push(makeFactComponentsIssue({
        problems,
        familyKey: proposal.family_key,
        subtypeKey: proposal.subtype_key,
        nodeId: result.node_id,
        proposalId: proposal.proposal_id,
        sourceClosureId: proposal.source_closure_id,
        sourceSpanIds: proposal.source_span_ids,
      }));
      return proposal.validation_status === 'INVALID' ? proposal : { ...proposal, validation_status: 'INVALID' };
    }
    factComponentRows.push(...flattenComponentRows(proposal.components, proposal.proposal_id));
    // summary (nullable column, migration 20260914140000): the extractor's
    // one-line summary of the provision, written with the headline so the
    // Other provisions table reads it back from the store (Ben, 2026-09-14:
    // "it needs to be a summary of the provision on the right etc - like in
    // the normal course. Not just a sec ref...!"; "1. for now - yes";
    // "everything to be driven by coding and not just a layer on top so all
    // edits need to be repeatable across corpus").
    factHeadlineRows.push({
      proposal_id: proposal.proposal_id,
      label: proposal.headline.label,
      distinguishing_component_ids: proposal.headline.distinguishing_component_ids || [],
      summary: typeof proposal.headline.summary === 'string' && proposal.headline.summary.trim() ? proposal.headline.summary : null,
      coverage_only: proposal.coverage_only === true,
    });
    if (proposal.conclusions) {
      const conclusionProblems = validateFactConclusions(proposal, { tableShapes });
      if (conclusionProblems.length > 0) {
        issues.push(makeFactConclusionsIssue({
          problems: conclusionProblems,
          familyKey: proposal.family_key,
          subtypeKey: proposal.subtype_key,
          nodeId: result.node_id,
          proposalId: proposal.proposal_id,
          sourceClosureId: proposal.source_closure_id,
          sourceSpanIds: proposal.source_span_ids,
        }));
        // Safety net behind the compiler's own check: the readout row is
        // not written and a note records why; the proposal payload (whose
        // id was hashed over its conclusions) is stored exactly as compiled.
        return proposal;
      }
      factConclusionRows.push({
        proposal_id: proposal.proposal_id,
        table_key: proposal.conclusions.table_key,
        row_label: proposal.conclusions.row_label,
        cells: proposal.conclusions.cells,
      });
    }
    return proposal;
  });
  return {
    ...result,
    proposals,
    issues,
    ...(factComponentRows.length ? { fact_component_rows: factComponentRows } : {}),
    ...(factHeadlineRows.length ? { fact_headline_rows: factHeadlineRows } : {}),
    ...(factConclusionRows.length ? { fact_conclusion_rows: factConclusionRows } : {}),
  };
}

// Rebuilds one proposal's component tree from its flat, ordinal-ordered rows.
function buildComponentTree(rows) {
  const byParent = new Map();
  for (const row of rows) {
    const key = row.parent_component_id || null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(row);
  }
  const build = (parentId) => (byParent.get(parentId) || [])
    .slice()
    .sort((left, right) => left.ordinal - right.ordinal)
    .map((row) => ({
      component_id: row.component_id,
      kind: row.kind,
      label: row.label,
      text: row.text,
      source_span_id: row.source_span_id,
      start_byte: Number(row.start_byte),
      end_byte: Number(row.end_byte),
      origin: row.origin,
      ...(row.origin !== 'OWN' ? { origin_structure_node_id: row.origin_structure_node_id ?? null } : {}),
      gap_before: row.gap_before === true,
      // Mirror the writer's key rules (fact-components buildComponentTree)
      // exactly: a value kind always carries `value`, a reference kind always
      // carries `resolves_to`, a litany always carries `members`, and each
      // may be null. Dropping a null key changes the proposal's content id
      // (NCS generation 4, 2026-09-13: PERIOD with value null).
      ...(VALUE_KINDS.has(row.kind) ? { value: row.value ?? null } : {}),
      ...(row.kind === 'LITANY' ? { members: Array.isArray(row.members) ? row.members : [] } : {}),
      ...(row.kind === 'CROSS_REFERENCE' || row.kind === 'DEFINED_TERM' ? { resolves_to: row.resolves_to ?? null } : {}),
      children: build(row.component_id),
    }));
  return build(null);
}

// Attaches `components` and `headline` from the stored rows to proposals
// that have them. Every other proposal reads back exactly as it was written:
// a V1 proposal has neither key, and a held V2 proposal (tree rejected, no
// rows written) keeps the tree in its payload because its proposal_id was
// hashed over it (NCS generation 4, 2026-09-13: stripping the keys broke
// DRAFT_NESTED_IDENTITY on the first held proposal).
function withFactComponents(proposalPayloads, componentRowsByProposal, headlineByProposal) {
  return proposalPayloads.map((payload) => {
    const { coverage_only, ...rest } = payload;
    const componentRows = componentRowsByProposal.get(payload.proposal_id);
    const headlineRow = headlineByProposal.get(payload.proposal_id);
    if (!componentRows || !componentRows.length || !headlineRow) return rest;
    return {
      ...rest,
      components: buildComponentTree(componentRows),
      headline: {
        label: headlineRow.label,
        distinguishing_component_ids: headlineRow.distinguishing_component_ids || [],
        // Older generations have no summary; the key is absent, not null,
        // so a stored V2 fact reads back exactly as it was written.
        ...(typeof headlineRow.summary === 'string' && headlineRow.summary.trim() ? { summary: headlineRow.summary } : {}),
      },
      coverage_only: headlineRow.coverage_only === true,
    };
  });
}

// A proposal's `conclusions` are compiled into it before its id is computed,
// so the payload is the truth and reads back exactly as written. The stored
// conclusions row (Part 3, FACT_CONCLUSIONS/V1) is attached only to a payload
// that carries no conclusions of its own (none today; kept for a future
// write path that stores the readout outside the payload).
function withFactConclusions(proposalPayloads, conclusionRowsByProposal) {
  return proposalPayloads.map((payload) => {
    if (Object.hasOwn(payload, 'conclusions')) return payload;
    const row = conclusionRowsByProposal.get(payload.proposal_id);
    if (!row) return payload;
    return {
      ...payload,
      conclusions: { table_key: row.table_key, row_label: row.row_label, cells: row.cells },
    };
  });
}

async function selectAllRunRows(client, table, runId, filters = null) {
  const rows = [];
  const pageSize = table === 'product_model_calls' ? 50 : 500;
  for (;;) {
    let query = client.from(table).select('*').eq('run_id', runId);
    for (const [column, value] of Object.entries(filters || {})) query = query.eq(column, value);
    for (const column of RESULT_TABLE_ORDER[table]) query = query.order(column);
    const result = await query.range(rows.length, rows.length + pageSize - 1);
    if (result.error) throw rpcError(`loadCompletedSectionResults:${table}`, result.error);
    const page = result.data || [];
    if (page.length === 0) return rows;
    rows.push(...page);
  }
}

function freezePayload(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezePayload(child);
    Object.freeze(value);
  }
  return value;
}

async function readWorkerContext(store, runId, { payloads, modelConfig }) {
  const client = store.client;
  const [run, mapping] = await Promise.all([
    store.getRun(runId),
    client.from('product_run_structures').select('structure_id').eq('run_id', runId).maybeSingle(),
  ]);
  if (!run || run.run_id !== runId.toLowerCase()) throw rpcError('getRunContext:run');
  if (mapping.error || !mapping.data?.structure_id) throw rpcError('getRunContext:mapping', mapping.error);
  assertRunModelConfig(run, modelConfig);
  const structureId = mapping.data.structure_id;
  // Read the small immutable identity fields in parallel. The canonical
  // filing and its tree stay in PostgreSQL on a cache hit.
  const [sourceRow, structureRow] = await Promise.all([
    client.from('product_source_documents').select('source_document_id,payload_sha256')
      .eq('source_document_id', run.source_document_id).maybeSingle(),
    client.from('product_agreement_structures').select('structure_id,source_document_id,payload_sha256')
      .eq('structure_id', structureId).maybeSingle(),
  ]);
  if (sourceRow.error || structureRow.error) throw rpcError('getRunContext:versions', sourceRow.error || structureRow.error);
  const source = sourceRow.data, structure = structureRow.data;
  if (!source?.payload_sha256 || source.source_document_id !== run.source_document_id ||
      !structure?.payload_sha256 || structure.structure_id !== structureId || structure.source_document_id !== run.source_document_id) {
    throw new ProductPhase1StoreError('DATABASE_ERROR', 'source or structure mapping changed or is missing');
  }
  const key = JSON.stringify([run.run_id, source.source_document_id, source.payload_sha256, structure.structure_id, structure.payload_sha256]);
  if (!payloads.has(key)) {
    // Share the pending read across loops too. Version predicates reject a
    // body replaced between the manifest and the payload queries.
    const pending = Promise.all([
      client.from('product_source_documents').select('payload')
        .eq('source_document_id', source.source_document_id).eq('payload_sha256', source.payload_sha256).maybeSingle(),
      client.from('product_agreement_structures').select('payload').eq('structure_id', structure.structure_id)
        .eq('source_document_id', source.source_document_id).eq('payload_sha256', structure.payload_sha256).maybeSingle(),
    ]).then(([sourceRow, structureRow]) => {
      const sourceDocument = sourceRow.data?.payload, agreementStructure = structureRow.data?.payload;
      if (sourceRow.error || !sourceDocument) throw rpcError('getRunContext:source', sourceRow.error);
      if (structureRow.error || !agreementStructure) throw rpcError('getRunContext:structure', structureRow.error);
      if (sourceDocument.source_document_id !== source.source_document_id || agreementStructure.agreement_id !== source.source_document_id ||
          !sourceDocument.canonical_text_sha256 ||
          agreementStructure.source_sha256 !== sourceDocument.canonical_text_sha256) {
        throw new ProductPhase1StoreError('DATABASE_ERROR', 'source and agreement structure payload identities differ');
      }
      return { sourceDocument: freezePayload(sourceDocument), agreementStructure: freezePayload(agreementStructure) };
    }).catch(error => {
      payloads.delete(key);
      throw error;
    });
    payloads.set(key, pending);
  }
  return { run, ...await payloads.get(key) };
}

class ProductPhase2Store extends ProductPhase1Store {
  async recordModelCall({ runId, nodeId, workerId, attemptToken, call }) {
    const { data, error } = await this.client.rpc('product_phase2_record_model_call', {
      p_run_id: runId,
      p_node_id: nodeId,
      p_worker_id: workerId,
      p_attempt_token: attemptToken,
      p_call: call,
    });
    if (error) throw rpcError('recordModelCall', error);
    return data;
  }

  // The calls recorded for one section across its attempts (work package
  // D3, plan finding (142)): a later attempt reuses the ones an interrupted
  // attempt completed.
  async loadSectionModelCalls({ runId, nodeId }) {
    const { data, error } = await this.client.from('product_model_calls').select('*')
      .eq('run_id', runId).eq('structure_node_id', nodeId).order('created_at');
    if (error) throw rpcError('loadSectionModelCalls', error);
    return data || [];
  }

  async failSection({ runId, nodeId, workerId, attemptToken, error: failure, modelCalls = [] }) {
    const { data, error } = await this.client.rpc('product_phase2_fail_section', {
      p_run_id: runId,
      p_node_id: nodeId,
      p_worker_id: workerId,
      p_attempt_token: attemptToken,
      p_error: failureRecord(failure),
      p_model_calls: modelCalls,
    });
    if (error) throw rpcError('failSection', error);
    return data;
  }

  async commitSection({ runId, nodeId, workerId, attemptToken, result }) {
    const { data, error } = await this.client.rpc('product_phase2_commit_section', {
      p_run_id: runId,
      p_node_id: nodeId,
      p_worker_id: workerId,
      p_attempt_token: attemptToken,
      p_result: prepareSectionResultForCommit(result),
    });
    if (error) throw rpcError('commitSection', error);
    return data;
  }

  // Work package 39 (the review of 2026-10-25, blocker): the finalise is
  // idempotent, the staging before it is not — product_phase2_stage_cross_
  // section_relationships refuses a run that already has a draft row
  // (ERRCODE 55000, "cross-section relationships cannot be staged for this
  // run"). So an attempt whose finalise RPC committed but whose response
  // timed out ("upstream request timeout", recorded in finding (250)) used
  // to fail on its retry at the staging call, and the run fell to FAILED
  // with the draft in place — the exact failure the retry was added to
  // prevent. The staging now runs only when the run has no draft row
  // (`hasFinalizedDraft`), and a staging refusal re-checks the row: if the
  // draft is there, the finalise RPC below returns it, unchanged.
  async hasFinalizedDraft(runId) {
    const builder = this.client.from('product_draft_analyses');
    // A client double without reads (the resolver test's) stages as the
    // store always did; the real client reads the row.
    if (!builder || typeof builder.select !== 'function') return false;
    const { data, error } = await builder.select('draft_analysis_id').eq('run_id', runId).maybeSingle();
    if (error) throw rpcError('hasFinalizedDraft', error);
    return Boolean(data);
  }

  async finalizeDraft({ runId, draft }) {
    const hasCrossSectionOutput = draft.fact_links.some((link) => (
      link.schema_version === 'PRODUCT_FACT_LINK/V2'
    )) || draft.issues.some((issue) => issue.code === 'CROSS_SECTION_RELATIONSHIP_UNRESOLVED');
    if (hasCrossSectionOutput && !(await this.hasFinalizedDraft(runId))) {
      const staged = await this.client.rpc('product_phase2_stage_cross_section_relationships', {
        p_run_id: runId,
        p_staging: crossSectionRelationshipStagingInput(draft),
      });
      if (staged.error) {
        // A concurrent attempt staged or finalised between the check and the
        // call: the draft row is the proof that nothing is missing.
        if (!(await this.hasFinalizedDraft(runId))) throw rpcError('stageCrossSectionRelationships', staged.error);
      }
    }
    const { data, error } = await this.client.rpc('product_phase2_finalize_saved_run', {
      p_run_id: runId,
      p_finalization: draftFinalizationInput(draft),
    });
    if (error) throw rpcError('finalizeDraft', error);
    return data;
  }

  // The lawyer preview read model (work package 38, plan finding (251)):
  // the preview payload of a finished run, stored once and served by
  // lib/product/preview-handler.js. The delivery rule lives in
  // lib/product/preview-read-model.js; the stale flag is written here and
  // by every review save (lib/product/phase-3-store.js saveReview). A
  // deployment without the table (before the migration) has no model and
  // the handler stays on the live read.
  async getPreviewReadModel(runId) {
    const { data, error } = await this.client.from('product_preview_reads')
      .select('run_id,payload,built_at,stale,review_version').eq('run_id', runId).maybeSingle();
    if (error) throw rpcError('getPreviewReadModel', error);
    return data || null;
  }

  // The run's review session version (0 when the run has no review yet):
  // one indexed row, read on every model hit, and the freshness authority
  // for the read model (lib/product/preview-read-model.js).
  async getReviewVersion(runId) {
    const { data, error } = await this.client.from('product_review_sessions')
      .select('version').eq('run_id', runId).maybeSingle();
    if (error) throw rpcError('getReviewVersion', error);
    return Number(data?.version || 0);
  }

  // A client without writes (the pg facade the cutover scripts read through
  // has only select/eq/order/range) skips the cache rather than failing the
  // page: the live read is the answer either way, and the log stays quiet.
  async savePreviewReadModel({ runId, payload, reviewVersion = 0 }) {
    const builder = this.client.from('product_preview_reads');
    if (!builder || typeof builder.upsert !== 'function') return;
    const { error } = await builder.upsert({
      run_id: runId, payload, built_at: new Date().toISOString(), stale: false, review_version: Number(reviewVersion) || 0,
    }, { onConflict: 'run_id' });
    if (error) throw rpcError('savePreviewReadModel', error);
  }

  async markPreviewReadModelStale(runId) {
    const builder = this.client.from('product_preview_reads');
    if (!builder || typeof builder.update !== 'function') return;
    const { error } = await builder.update({ stale: true }).eq('run_id', runId);
    if (error) throw rpcError('markPreviewReadModelStale', error);
  }

  async getAgreementAnalysis(runId) {
    const { data, error } = await this.client.rpc('product_phase2_get_analysis', { p_run_id: runId });
    if (error) throw rpcError('getAgreementAnalysis', error);
    return data;
  }

  async getRunContext(runId, workerContext) {
    if (workerContext) return readWorkerContext(this, runId, workerContext);
    const run = await this.getRun(runId);
    if (!run) throw new ProductPhase1StoreError('DATABASE_ERROR', 'analysis run not found');
    const sourceResult = await this.client.from('product_source_documents')
      .select('payload').eq('source_document_id', run.source_document_id).maybeSingle();
    if (sourceResult.error || !sourceResult.data) throw rpcError('getRunContext:source', sourceResult.error);
    const structure = await this.getStructureForRun(runId);
    if (!structure) throw new ProductPhase1StoreError('DATABASE_ERROR', 'AgreementStructure not found');
    return { run, sourceDocument: sourceResult.data.payload, agreementStructure: structure };
  }

  // Draft-level issues: the rows finalisation writes with no structure node
  // (SCHEMA_DRIFT_FACT_TYPE, the family-level coverage issues). The section
  // read above keys every issue by its node and so never returns them; the
  // preview page reads them here so a drift the draft recorded is shown
  // (Metsera generation 7, 2026-09-14: six drift issues stored, none on the
  // page). Ben: "everything to be driven by coding and not just a layer on
  // top so all edits need to be repeatable across corpus".
  async loadDraftIssues(runId) {
    const rows = await selectAllRunRows(this.client, 'product_issues', runId);
    return rows.filter((row) => row.structure_node_id == null).map((row) => row.payload);
  }

  async loadCompletedSectionResults(runId) {
    const tableNames = [
      'product_section_results', 'product_model_calls', 'product_source_closures', 'product_source_spans',
      'product_source_closure_spans', 'product_section_routings', 'product_proposition_groups',
      'product_proposals', 'product_fact_links', 'product_issues', 'product_coverage_assertions',
      'product_residual_passes', 'product_fact_components', 'product_fact_headlines',
      'product_fact_conclusions',
    ];
    const rows = {};
    await Promise.all(tableNames.map(async (table) => {
      rows[table] = await selectAllRunRows(this.client, table, runId);
    }));
    const calls = byNode(rows.product_model_calls);
    const closures = new Map(rows.product_source_closures.map((row) => [row.source_closure_id, row]));
    const spans = new Map(rows.product_source_spans.map((row) => [row.span_id, row]));
    const closureSpanIds = new Map();
    for (const row of rows.product_source_closure_spans) {
      if (!closureSpanIds.has(row.source_closure_id)) closureSpanIds.set(row.source_closure_id, []);
      closureSpanIds.get(row.source_closure_id).push(row.span_id);
    }
    const routings = new Map(rows.product_section_routings.map((row) => [row.structure_node_id, row.payload]));
    const groups = byNode(rows.product_proposition_groups);
    const proposals = byNode(rows.product_proposals);
    const proposalNode = new Map(rows.product_proposals.map((row) => [row.proposal_id, row.structure_node_id]));
    const links = byNode(rows.product_fact_links.map((row) => ({ ...row, structure_node_id: proposalNode.get(row.from_proposal_id) })));
    const issues = byNode(rows.product_issues.filter((row) => row.structure_node_id));
    const coverage = byNode(rows.product_coverage_assertions.filter((row) => row.structure_node_id));
    const residualPasses = new Map(rows.product_residual_passes.map((row) => [row.structure_node_id, row.payload]));
    const componentRowsByProposal = byNode(rows.product_fact_components, 'proposal_id');
    const headlineByProposal = new Map(rows.product_fact_headlines.map((row) => [row.proposal_id, row]));
    const conclusionsByProposal = new Map(rows.product_fact_conclusions.map((row) => [row.proposal_id, row]));
    return rows.product_section_results.sort((left, right) => {
      const leftRoute = rows.product_section_routings.find((row) => row.structure_node_id === left.structure_node_id);
      const rightRoute = rows.product_section_routings.find((row) => row.structure_node_id === right.structure_node_id);
      return leftRoute.authored_order - rightRoute.authored_order;
    }).map((row) => {
      const closureRow = closures.get(row.source_closure_id);
      const sectionSpans = (closureSpanIds.get(row.source_closure_id) || []).map((id) => spans.get(id)).filter(Boolean)
        .map((span) => ({
          schema_version: 'PRODUCT_SOURCE_SPAN/V1',
          span_id: span.span_id,
          source_document_id: span.source_document_id,
          coordinate_system: span.coordinate_system,
          start_byte: Number(span.start_byte),
          end_byte: Number(span.end_byte),
          text_sha256: span.text_sha256,
          kind: span.kind,
          structure_node_id: span.structure_node_id,
          exact_text: span.exact_text,
        })).sort((left, right) => left.span_id.localeCompare(right.span_id));
      const sourceClosure = { ...closureRow.payload, spans: sectionSpans };
      const modelCalls = (calls.get(row.structure_node_id) || []).map((call) => ({
        schema_version: 'PRODUCT_MODEL_CALL/V1',
        model_call_id: call.model_call_id,
        call_kind: call.call_kind,
        prompt_version: call.prompt_version,
        provider_id: call.provider_id,
        model_id: call.model_id,
        structure_node_id: call.structure_node_id,
        ...(call.invocation_id ? { invocation_id: call.invocation_id } : {}),
        request: call.request,
        response: call.response,
        input_tokens: Number(call.input_tokens),
        output_tokens: Number(call.output_tokens),
        cost_microusd: Number(call.cost_microusd),
        duration_ms: Number(call.duration_ms),
        // A call reused from an earlier attempt (work package D3) names its
        // original; the field is part of the record's identity.
        ...(call.resumed_from_model_call_id ? { resumed_from_model_call_id: call.resumed_from_model_call_id } : {}),
      })).sort((left, right) => left.model_call_id.localeCompare(right.model_call_id));
      const payloads = (items, nodeId, idKey) => (items.get(nodeId) || []).map((item) => item.payload)
        .sort((left, right) => String(left[idKey]).localeCompare(String(right[idKey])));
      const residualPass = residualPasses.get(row.structure_node_id);
      if (!residualPass) {
        throw new ProductPhase1StoreError('DATABASE_ERROR', `paragraph residual pass missing for ${row.structure_node_id}`);
      }
      return {
        schema_version: SECTION_DRAFT_VERSION,
        node_id: row.structure_node_id,
        section_reference: routings.get(row.structure_node_id).section_reference,
        source_closure: sourceClosure,
        model_calls: modelCalls,
        routing: routings.get(row.structure_node_id),
        residual_pass: residualPass,
        spans: sectionSpans,
        proposals: withFactConclusions(
          withFactComponents(
            payloads(proposals, row.structure_node_id, 'proposal_id'),
            componentRowsByProposal,
            headlineByProposal,
          ),
          conclusionsByProposal,
        ),
        groups: payloads(groups, row.structure_node_id, 'proposition_group_id'),
        links: payloads(links, row.structure_node_id, 'fact_link_id'),
        issues: payloads(issues, row.structure_node_id, 'issue_id'),
        coverage: payloads(coverage, row.structure_node_id, 'coverage_assertion_id'),
        section_result_id: row.section_result_id,
      };
    });
  }

  // The lawyer preview read (lib/product/preview-handler.js): the same
  // completed sections as loadCompletedSectionResults, restricted to what
  // the preview page renders. It skips the model calls (the run's prompts
  // and responses, by far the largest rows), the proposition groups, fact
  // links and coverage assertions, the residual passes and the
  // closure-to-span membership rows, and it reads only the full-section
  // span behind a fact instead of every span of every closure. The full
  // read above is unchanged for the analysis, finalisation and review paths.
  async loadPreviewSectionResults(runId) {
    const [sectionRows, closureRows, spanRows, routingRows, proposalRows, issueRows, componentRows, headlineRows, conclusionRows] = await Promise.all([
      selectAllRunRows(this.client, 'product_section_results', runId),
      selectAllRunRows(this.client, 'product_source_closures', runId),
      // Only the full-section span behind a fact is ever rendered.
      selectAllRunRows(this.client, 'product_source_spans', runId, { kind: 'FULL_SECTION' }),
      selectAllRunRows(this.client, 'product_section_routings', runId),
      selectAllRunRows(this.client, 'product_proposals', runId),
      selectAllRunRows(this.client, 'product_issues', runId),
      selectAllRunRows(this.client, 'product_fact_components', runId),
      selectAllRunRows(this.client, 'product_fact_headlines', runId),
      selectAllRunRows(this.client, 'product_fact_conclusions', runId),
    ]);
    const closures = new Map(closureRows.map((row) => [row.source_closure_id, row]));
    const spans = new Map(spanRows.map((row) => [row.span_id, row]));
    const routings = new Map(routingRows.map((row) => [row.structure_node_id, row.payload]));
    const proposals = byNode(proposalRows);
    const issues = byNode(issueRows.filter((row) => row.structure_node_id));
    const componentRowsByProposal = byNode(componentRows, 'proposal_id');
    const headlineByProposal = new Map(headlineRows.map((row) => [row.proposal_id, row]));
    const conclusionsByProposal = new Map(conclusionRows.map((row) => [row.proposal_id, row]));
    const payloads = (items, nodeId, idKey) => (items.get(nodeId) || []).map((item) => item.payload)
      .sort((left, right) => String(left[idKey]).localeCompare(String(right[idKey])));
    // The page's evidence sidebar reads a fact's full-section words. The
    // closure names that one span; no other span is read.
    const fullSectionSpan = (closureRow) => {
      const span = spans.get(closureRow?.payload?.full_section_span_id);
      if (!span) return null;
      return {
        schema_version: 'PRODUCT_SOURCE_SPAN/V1',
        span_id: span.span_id,
        source_document_id: span.source_document_id,
        coordinate_system: span.coordinate_system,
        start_byte: Number(span.start_byte),
        end_byte: Number(span.end_byte),
        text_sha256: span.text_sha256,
        kind: span.kind,
        structure_node_id: span.structure_node_id,
        exact_text: span.exact_text,
      };
    };
    return sectionRows.sort((left, right) => {
      const leftRoute = routings.get(left.structure_node_id) || {};
      const rightRoute = routings.get(right.structure_node_id) || {};
      return leftRoute.authored_order - rightRoute.authored_order;
    }).map((row) => {
      const route = routings.get(row.structure_node_id);
      const closureRow = closures.get(row.source_closure_id);
      const span = fullSectionSpan(closureRow);
      return {
        schema_version: SECTION_DRAFT_VERSION,
        node_id: row.structure_node_id,
        section_reference: route?.section_reference,
        source_closure: closureRow ? { ...closureRow.payload } : undefined,
        routing: route,
        spans: span ? [span] : [],
        proposals: withFactConclusions(
          withFactComponents(
            payloads(proposals, row.structure_node_id, 'proposal_id'),
            componentRowsByProposal,
            headlineByProposal,
          ),
          conclusionsByProposal,
        ),
        groups: [],
        links: [],
        issues: payloads(issues, row.structure_node_id, 'issue_id'),
        coverage: [],
      };
    });
  }
}

module.exports = { ProductPhase2Store, crossSectionRelationshipStagingInput, withFactComponents, withFactConclusions, RESULT_TABLE_ORDER };
