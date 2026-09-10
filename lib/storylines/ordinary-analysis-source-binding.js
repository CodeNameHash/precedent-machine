'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadLocalSourceBundle, loadCombinedLocalSourceDescriptor }
  = require('./local-source-bundle');

function readOrdinaryAnalysisSourceBinding(directory) {
  const bundle = loadLocalSourceBundle({ directory }).bundle;
  try { fs.lstatSync(path.join(directory, 'combined-source-bundle.json')); } catch (error) {
    if (error.code === 'ENOENT') return { source_bundle_id: bundle.bundle_id };
    throw error;
  }
  const combined = loadCombinedLocalSourceDescriptor({ directory });
  if (combined.bundle.bundle_id !== bundle.bundle_id) {
    throw new Error('ORDINARY_ANALYSIS_WORKER_BINDING_DRIFT');
  }
  return { source_bundle_id: bundle.bundle_id,
    combined_source_bundle_id: combined.combinedSourceBundle.combined_source_bundle_id };
}

module.exports = { readOrdinaryAnalysisSourceBinding };
