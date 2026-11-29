#!/usr/bin/env node
// Recompiles the process side's prepared artefacts before the application is
// built. The host's `npm run build` runs this first.
//
// Why a build needs it: each prepared artefact (company profiles, process
// summaries, search inputs) records the hash of every library file it was
// compiled from, and the server re-checks those hashes when it reads the
// artefact. Any change under storylines/lib therefore makes the committed
// artefacts stale, and a stale artefact is refused at request time.
//
// Two of the three compilers read a private reading package that is installed
// on the owner's machine and is not in the repository. Where it is absent
// (CI, any build from a clean clone) those two cannot run. That is reported
// and the build continues: the pages that need those artefacts then refuse
// them at request time, which is the fail-closed behaviour they already had.
// Any other failure stops the build.
'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const STEPS = ['compile-company-profiles.cjs', 'compile-process-summaries.cjs', 'compile-prepared-search-inputs.cjs'];
const PRIVATE_PACKAGE_ABSENT = /_PRIVATE_PACKAGE_UNAVAILABLE|COMPANY_SNAPSHOT_READY_DEAL_UNAVAILABLE/;

const skipped = [];
for (const step of STEPS) {
  const result = spawnSync(process.execPath, [path.join('scripts', step), 'write'], { cwd: ROOT, encoding: 'utf8' });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  if (result.status === 0) {
    process.stdout.write(`[storylines] ${step}: ${(result.stdout || '').trim().split('\n').pop()}\n`);
  } else if (PRIVATE_PACKAGE_ABSENT.test(output)) {
    skipped.push(step);
    process.stdout.write(`[storylines] ${step}: SKIPPED, the private reading package is not installed here\n`);
  } else {
    process.stderr.write(output);
    process.stderr.write(`[storylines] ${step} failed; stopping the build\n`);
    process.exit(result.status || 1);
  }
}
if (skipped.length) {
  process.stdout.write(
    `[storylines] ${skipped.length} of ${STEPS.length} prepared artefacts were not recompiled. ` +
      'Pages that read them will refuse them until a build runs where the private package is installed.\n',
  );
}
