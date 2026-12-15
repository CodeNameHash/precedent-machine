'use strict';

const { createClient } = require('@supabase/supabase-js');
const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');
const { createOrdinarySourceIntakeCatalogue } = require('./ordinary-source-intake-catalogue');
const { createSupabaseOrdinarySourceIntakeJobStore } = require('./ordinary-source-intake-job-store');
const { createOrdinarySourceIntakeCoordinator }
  = require('../storylines/ordinary-source-intake-coordinator');

const SAFE_NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;

function createOrdinarySourceIntakeRuntime({ env = process.env, clientFactory = createClient,
  clock = () => new Date().toISOString() } = {}) {
  let catalogue;
  let hostId;
  try {
    loadOrdinaryAnalysisJobStoreConfig(env);
    hostId = env.STORYLINES_ANALYSIS_WORKER_HOST_ID;
    if (typeof hostId !== 'string' || !SAFE_NAME.test(hostId)
      || typeof clientFactory !== 'function' || typeof clock !== 'function') throw new Error();
    catalogue = createOrdinarySourceIntakeCatalogue(env.STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON);
  } catch { throw new Error('ORDINARY_SOURCE_INTAKE_RUNTIME_CONFIG_INVALID'); }
  const store = createSupabaseOrdinarySourceIntakeJobStore({ env, clientFactory });
  const coordinator = createOrdinarySourceIntakeCoordinator({ store, catalogue,
    host_id: hostId, clock });
  return Object.freeze({ listSelections: catalogue.listSelections,
    enqueue: coordinator.enqueue, read: coordinator.read });
}

module.exports = { createOrdinarySourceIntakeRuntime };
