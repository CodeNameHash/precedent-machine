'use strict';

const { createClient } = require('@supabase/supabase-js');
const { createOrdinaryAnalysisJob } = require('../storylines/ordinary-analysis-job');
const { createOrdinaryAnalysisCoordinator } = require('../storylines/ordinary-analysis-coordinator');
const { createSupabaseOrdinaryAnalysisJobStore, loadOrdinaryAnalysisJobStoreConfig }
  = require('./ordinary-analysis-job-store');

function createOrdinaryAnalysisSelectionCatalogue(serialised) {
  let rows;
  try { rows = JSON.parse(serialised); } catch {
    throw new Error('ORDINARY_ANALYSIS_SELECTION_CONFIG_INVALID');
  }
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 100) {
    throw new Error('ORDINARY_ANALYSIS_SELECTION_CONFIG_INVALID');
  }
  const bindings = new Map();
  const selections = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || Object.keys(row).sort().join(',') !== 'binding,label,selection_key'
      || typeof row.label !== 'string' || !row.label.trim() || row.label.length > 160
      || /[\u0000-\u001f\u007f]/.test(row.label)
      || !['DEVELOPMENT', 'EVALUATION'].includes(row.binding?.assessment_partition)
      || bindings.has(row.selection_key)) {
      throw new Error('ORDINARY_ANALYSIS_SELECTION_CONFIG_INVALID');
    }
    try {
      createOrdinaryAnalysisJob({ request: { selection_key: row.selection_key,
        request_nonce: '00000000-0000-4000-8000-000000000000' },
      catalogue: { resolve: () => row.binding }, clock: () => '2026-01-01T00:00:00.000Z' });
    } catch {
      throw new Error('ORDINARY_ANALYSIS_SELECTION_CONFIG_INVALID');
    }
    bindings.set(row.selection_key, structuredClone(row.binding));
    selections.push({ selection_key: row.selection_key, label: row.label });
  }
  return Object.freeze({
    resolve: selectionKey => bindings.has(selectionKey)
      ? structuredClone(bindings.get(selectionKey)) : null,
    listSelections: () => structuredClone(selections)
  });
}

function createOrdinaryAnalysisJobRuntime({ env = process.env, client, clock } = {}) {
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const catalogue = createOrdinaryAnalysisSelectionCatalogue(env.STORYLINES_ANALYSIS_SELECTIONS_JSON);
  const database = client || createClient(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const store = createSupabaseOrdinaryAnalysisJobStore({ client: database });
  const coordinator = createOrdinaryAnalysisCoordinator({ store, catalogue, clock });
  return Object.freeze({ listSelections: catalogue.listSelections,
    enqueue: coordinator.enqueue, read: coordinator.read,
    retryFailed: coordinator.retryFailed, readRecoveryChain: coordinator.readRecoveryChain });
}

module.exports = { createOrdinaryAnalysisJobRuntime, createOrdinaryAnalysisSelectionCatalogue };
