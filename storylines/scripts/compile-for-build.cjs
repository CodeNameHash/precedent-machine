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
// (CI, any build from a clean clone) those two cannot run.
//
// A step that cannot run never stops the build: this is the build of the
// whole application, and a Sale Process artefact must not block a Deal Terms
// deploy. It is reported, and the pages that read that artefact find it stale
// and compute the same result live, more slowly. Set
// STORYLINES_COMPILE_STRICT=1 to make any failed step stop the build, which
// is the right setting for a build that is meant to ship current artefacts.
'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const STEPS = ['compile-company-profiles.cjs', 'compile-process-summaries.cjs', 'compile-prepared-search-inputs.cjs'];
const PRIVATE_PACKAGE_ABSENT = /_PRIVATE_PACKAGE_UNAVAILABLE|COMPANY_SNAPSHOT_READY_DEAL_UNAVAILABLE/;

const STRICT = process.env.STORYLINES_COMPILE_STRICT === '1';
const notCompiled = [];
for (const step of STEPS) {
  const result = spawnSync(process.execPath, [path.join('scripts', step), 'write'], { cwd: ROOT, encoding: 'utf8' });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  if (result.status === 0) {
    process.stdout.write(`[storylines] ${step}: ${(result.stdout || '').trim().split('\n').pop()}\n`);
    continue;
  }
  notCompiled.push(step);
  if (PRIVATE_PACKAGE_ABSENT.test(output)) {
    process.stdout.write(`[storylines] ${step}: NOT COMPILED, the private reading package is not installed here\n`);
  } else {
    process.stderr.write(output);
    process.stderr.write(`[storylines] ${step}: NOT COMPILED, it failed (output above)\n`);
  }
}
if (notCompiled.length) {
  process.stdout.write(
    `[storylines] ${notCompiled.length} of ${STEPS.length} prepared artefacts were not recompiled: ${notCompiled.join(', ')}. ` +
      'Pages that read them will find them stale and compute live.\n',
  );
  if (STRICT) process.exit(1);
}
