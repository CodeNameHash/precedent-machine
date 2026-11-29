'use strict';

// Each registered counterfactual changes one behaviour in an isolated test
// process. There are no provider, network, database or source file writes.
// The --require child injects one in-memory module before loading its fixture.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve(process.env.PRECISION_CHECKOUT || path.join(__dirname, '../../../..'));
const trials = require('./hypotheses.json');

function inject(id) {
  const trial = trials.find(row => row.id === id);
  const filename = path.join(root, trial.module);
  const code = fs.readFileSync(filename, 'utf8');
  if (code.split(trial.original).length !== 2) throw new Error('Intervention no longer uniquely applies to ' + id);
  const replacement = new Module(filename, module);
  replacement.filename = filename;
  replacement.paths = Module._nodeModulePaths(path.dirname(filename));
  require.cache[filename] = replacement;
  replacement._compile(code.replace(trial.original, () => trial.replacement), filename);
  replacement.loaded = true;
}

inject(process.env.PRECISION_INTERVENTION);
