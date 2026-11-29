// The directory every process-side ("Sale Process") path is resolved against:
// server-data/, db/, docs/, rules/, norms/, .extract-runs/, .env.local.
//
// The process side was written as a standalone app whose working directory
// was its own repository root, and it reads a great deal from disk relative
// to that root. It now lives in storylines/ inside the Precedent Machine
// app, whose server runs with the host repository as its working directory.
// This is the one place that knows the difference; nothing else on the
// process side may call process.cwd() to find its files.
//
//   - Next server (dev, start, Vercel): cwd is the host root, so the answer
//     is <cwd>/storylines.
//   - Tests and scripts run from inside storylines/: cwd already is the root.
//
// Deliberately cwd-based rather than __dirname-based: in a webpack-bundled
// server __dirname points into .next/, not at the source tree.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

// The marker is this file at its host-layout path. next-file-tracing.js ships
// it with every Sale Process function, so the answer is the same in a
// serverless function that carries only its traced files as it is in a full
// checkout.
function storylinesRoot() {
  const cwd = process.cwd();
  const nested = path.join(cwd, 'storylines');
  return fs.existsSync(path.join(nested, 'lib', 'root.js')) ? nested : cwd;
}

module.exports = { storylinesRoot };
