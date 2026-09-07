'use strict';

const { contentId } = require('../storylines/phase0-analysis');

const PAGE_SCHEMA = 'storylines-ordinary-analysis-draft-page/1.0.0';
const TARGET_BYTES = 225000;
const MAX_BYTES = 250000;

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function bytes(value) { return Buffer.byteLength(JSON.stringify(value), 'utf8'); }
function cursor(pageSetId, ordinal) {
  return contentId('ordinary-analysis-draft-page-cursor', { page_set_id: pageSetId, ordinal });
}
function pageSetId(body) {
  return contentId('ordinary-analysis-draft-page-set', body);
}
function alignedDiagnostics(diagnostics, proposals, start, end) {
  if (!diagnostics) return undefined;
  const items = diagnostics.items.slice(start, end);
  if (items.some((item, index) => item.candidate_id !== proposals[index].candidate_id)) {
    throw new Error('ORDINARY_ANALYSIS_DRAFT_PAGE_ALIGNMENT_INVALID');
  }
  const automation = diagnostics.automation && { ...clone(diagnostics.automation),
    assessments: diagnostics.automation.assessments.slice(start, end) };
  if (automation?.assessments.some((item, index) =>
    item.candidate_id !== proposals[index].candidate_id)) {
    throw new Error('ORDINARY_ANALYSIS_DRAFT_PAGE_ALIGNMENT_INVALID');
  }
  return { ...clone(diagnostics), items, ...(automation ? { automation } : {}) };
}
function makePage(body, id, start, end) {
  const proposals = body.result.proposals.slice(start, end);
  const next = end < body.result.proposals.length ? cursor(id, end) : null;
  const result = { ...body.result, schema: PAGE_SCHEMA, page_set_id: id,
    total_proposals: body.result.proposals.length, start_ordinal: start,
    cursor: start === 0 ? null : cursor(id, start), proposals,
    candidate_ids: proposals.map(proposal => proposal.candidate_id),
    diagnostics: alignedDiagnostics(body.result.diagnostics, proposals, start, end),
    next_cursor: next };
  if (!body.result.diagnostics) delete result.diagnostics;
  return { ...body, result };
}
function planOrdinaryAnalysisDraftPages(body, { targetBytes = TARGET_BYTES,
  maxBytes = MAX_BYTES } = {}) {
  if (!body?.result || body.result.scope_kind !== 'ANALYSIS_RUN'
    || !Array.isArray(body.result.proposals) || !Number.isSafeInteger(targetBytes)
    || !Number.isSafeInteger(maxBytes) || targetBytes < 1 || maxBytes < targetBytes) {
    throw new Error('ORDINARY_ANALYSIS_DRAFT_PAGE_INPUT_INVALID');
  }
  const id = pageSetId(body);
  if (bytes(makePage(body, id, 0, 0)) > maxBytes) {
    throw new Error('ORDINARY_ANALYSIS_DRAFT_PAGE_COMMON_METADATA_TOO_LARGE');
  }
  const pages = [];
  let start = 0;
  while (start < body.result.proposals.length || (start === 0 && pages.length === 0)) {
    let end = start; let selected = null;
    let low = start + 1; let high = body.result.proposals.length;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const trial = makePage(body, id, start, middle);
      if (bytes(trial) <= targetBytes) { selected = trial; end = middle; low = middle + 1; }
      else high = middle - 1;
    }
    if (!selected) {
      selected = makePage(body, id, start, Math.min(start + 1, body.result.proposals.length));
      end = Math.min(start + 1, body.result.proposals.length);
    }
    if (bytes(selected) > maxBytes) {
      throw new Error('ORDINARY_ANALYSIS_DRAFT_PAGE_ROW_TOO_LARGE');
    }
    pages.push(Object.freeze(selected));
    start = end;
    if (body.result.proposals.length === 0) break;
  }
  return Object.freeze({ page_set_id: id, pages: Object.freeze(pages) });
}
function selectOrdinaryAnalysisDraftPage(body, requestedCursor) {
  const planned = planOrdinaryAnalysisDraftPages(body);
  if (requestedCursor == null) return planned.pages[0];
  const page = planned.pages.find(item => item.result.start_ordinal > 0
    && cursor(planned.page_set_id, item.result.start_ordinal) === requestedCursor);
  if (!page) throw new Error('ORDINARY_ANALYSIS_DRAFT_PAGE_CURSOR_INVALID');
  return page;
}

module.exports = { MAX_BYTES, PAGE_SCHEMA, TARGET_BYTES,
  planOrdinaryAnalysisDraftPages, selectOrdinaryAnalysisDraftPage };
