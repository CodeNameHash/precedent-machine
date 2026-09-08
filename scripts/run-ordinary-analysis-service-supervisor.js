#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { loadPrivateSupervisorSettings, createFileSupervisorStore,
  runOrdinaryAnalysisServiceSupervisor }
  = require('../lib/server/ordinary-analysis-service-supervisor');
const { createConfiguredOrdinaryAnalysisServiceHealthLifecycle }
  = require('../lib/server/ordinary-analysis-service-health');

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SERVICE_SUPERVISOR_CLI_${code}`); }
function argumentsFrom(argv) {
  if (!Array.isArray(argv) || argv.length !== 2 || argv[0] !== '--config'
    || typeof argv[1] !== 'string' || !path.isAbsolute(argv[1])) fail('ARGUMENT_INVALID');
  return { config_file: argv[1] };
}
async function main(argv = process.argv.slice(2), { signals = process, stdout = process.stdout,
  supervisor = runOrdinaryAnalysisServiceSupervisor,
  healthLifecycleFactory = createConfiguredOrdinaryAnalysisServiceHealthLifecycle } = {}) {
  const input = argumentsFrom(argv);
  if (!signals || typeof signals.on !== 'function' || typeof signals.off !== 'function'
    || !stdout || typeof stdout.write !== 'function' || typeof supervisor !== 'function') fail('CONFIG_INVALID');
  const controller = new AbortController();
  const stop = () => controller.abort();
  signals.on('SIGINT', stop); signals.on('SIGTERM', stop);
  try {
    const loadSettings = () => loadPrivateSupervisorSettings(input.config_file);
    const first = loadSettings();
    const store = createFileSupervisorStore({ directory: first.STORYLINES_ANALYSIS_WORKER_STATE_DIR });
    let healthDisabled = false;
    const createHealthLifecycle = () => {
      if (healthDisabled) return null;
      try { return healthLifecycleFactory({ env: first }); }
      catch { healthDisabled = true; return null; }
    };
    const result = await supervisor({ loadSettings, store, signal: controller.signal,
      healthLifecycleFactory: createHealthLifecycle });
    stdout.write(`${JSON.stringify(result)}\n`);
    return result;
  } finally { signals.off('SIGINT', stop); signals.off('SIGTERM', stop); }
}
async function runCli(argv = process.argv.slice(2), options = {}) {
  try { await main(argv, options); return 0; }
  catch { (options.stderr || process.stderr).write('ORDINARY_ANALYSIS_SERVICE_SUPERVISOR_FAILED\n'); return 1; }
}
if (require.main === module) runCli().then(code => { process.exitCode = code; });
module.exports = { argumentsFrom, main, runCli };
