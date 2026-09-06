'use strict';

const TRANSPORT_SCHEMA = 'storylines-phase1c-review-transport/1.0.0';
const QUEUE_SCHEMA = 'storylines-phase1c-review-queue/1.0.0';

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function exactKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...expected].sort().join('\0');
}

function encodePhase1CReviewTransport(workspace) {
  if (!workspace || workspace.workspace_mode !== 'process_draft') return workspace;
  if (!Array.isArray(workspace.review_queue) || !Array.isArray(workspace.draft_items)) {
    throw new Error('PHASE1C_REVIEW_TRANSPORT_WORKSPACE_INVALID');
  }
  const draftIndexes = new Map();
  workspace.draft_items.forEach((item, index) => {
    if (!item || typeof item.candidate_id !== 'string' || draftIndexes.has(item.candidate_id)) {
      throw new Error('PHASE1C_REVIEW_TRANSPORT_WORKSPACE_INVALID');
    }
    draftIndexes.set(item.candidate_id, index);
  });
  const queueIds = new Set();
  const encoded = clone(workspace);
  encoded.review_queue = {
    schema: QUEUE_SCHEMA,
    items: workspace.review_queue.map(item => {
      if (!item || typeof item.candidate_id !== 'string' || queueIds.has(item.candidate_id)) {
        throw new Error('PHASE1C_REVIEW_TRANSPORT_WORKSPACE_INVALID');
      }
      queueIds.add(item.candidate_id);
      const draftItemIndex = draftIndexes.get(item.candidate_id);
      if (draftItemIndex !== undefined
        && JSON.stringify(item) === JSON.stringify(workspace.draft_items[draftItemIndex])) {
        return { kind: 'DRAFT_ITEM_REFERENCE', candidate_id: item.candidate_id,
          draft_item_index: draftItemIndex };
      }
      return { kind: 'INLINE_ITEM', item: clone(item) };
    })
  };
  return { schema: TRANSPORT_SCHEMA, workspace: encoded };
}

function decodePhase1CReviewTransport(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  if (Object.hasOwn(value, 'workspace_mode') && value.workspace_mode !== 'process_draft') return value;
  if (!Object.hasOwn(value, 'schema')) {
    if (value.workspace_mode === 'process_draft') {
      throw new Error('PHASE1C_REVIEW_TRANSPORT_SCHEMA_REQUIRED');
    }
    return value;
  }
  if (value.schema !== TRANSPORT_SCHEMA) throw new Error('PHASE1C_REVIEW_TRANSPORT_SCHEMA_INVALID');
  if (!exactKeys(value, ['schema', 'workspace']) || !value.workspace
    || value.workspace.workspace_mode !== 'process_draft'
    || !Array.isArray(value.workspace.draft_items)
    || !exactKeys(value.workspace.review_queue, ['schema', 'items'])
    || value.workspace.review_queue.schema !== QUEUE_SCHEMA
    || !Array.isArray(value.workspace.review_queue.items)) {
    throw new Error('PHASE1C_REVIEW_TRANSPORT_PAYLOAD_INVALID');
  }
  const draftIds = new Set();
  for (const item of value.workspace.draft_items) {
    if (!item || typeof item.candidate_id !== 'string' || draftIds.has(item.candidate_id)) {
      throw new Error('PHASE1C_REVIEW_TRANSPORT_PAYLOAD_INVALID');
    }
    draftIds.add(item.candidate_id);
  }
  const decoded = clone(value.workspace);
  const queueIds = new Set();
  decoded.review_queue = value.workspace.review_queue.items.map(row => {
    if (exactKeys(row, ['kind', 'candidate_id', 'draft_item_index'])
      && row.kind === 'DRAFT_ITEM_REFERENCE'
      && typeof row.candidate_id === 'string'
      && Number.isSafeInteger(row.draft_item_index) && row.draft_item_index >= 0) {
      const item = value.workspace.draft_items[row.draft_item_index];
      if (!item || item.candidate_id !== row.candidate_id || queueIds.has(row.candidate_id)) {
        throw new Error('PHASE1C_REVIEW_TRANSPORT_REFERENCE_INVALID');
      }
      queueIds.add(row.candidate_id);
      return clone(item);
    }
    if (exactKeys(row, ['kind', 'item']) && row.kind === 'INLINE_ITEM'
      && row.item && typeof row.item.candidate_id === 'string'
      && !queueIds.has(row.item.candidate_id)) {
      queueIds.add(row.item.candidate_id);
      return clone(row.item);
    }
    throw new Error('PHASE1C_REVIEW_TRANSPORT_QUEUE_ITEM_INVALID');
  });
  return decoded;
}

module.exports = {
  QUEUE_SCHEMA,
  TRANSPORT_SCHEMA,
  decodePhase1CReviewTransport,
  encodePhase1CReviewTransport
};
