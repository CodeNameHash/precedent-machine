'use strict';

const assert = require('assert');
const fs = require('fs');
const test = require('node:test');

const verifier = require('../scripts/verify-w0a-baseline-closeout.js');

const ALLOWED_DIFF_PATHS = [
  'docs/workstreams/W0A.json',
  'docs/core/CODEBASE-GUIDE.md',
  'docs/reports/w0a-baseline-closeout.schema.json',
  'docs/reports/w0a-baseline-closeout.json',
  'docs/reports/w0a-route-inventory.schema.json',
  'docs/reports/w0a-route-inventory.json',
  'docs/reports/w0a-seam-inventory.schema.json',
  'docs/reports/w0a-seam-inventory.json',
  'docs/reports/w0a-git-recovery-manifest.schema.json',
  'docs/reports/w0a-git-recovery-manifest.json',
  'scripts/verify-w0a-baseline-closeout.js',
  'tests/w0a-baseline-closeout.test.js',
  'docs/reports/w0a-command-logs/**'
];

test('W0A inventory is source-derived and structurally complete', () => {
  const inventory = require('../docs/reports/w0a-route-inventory.json');
  assert.equal(inventory.audit_commit, 'dd3405dc1365d5b51cdecc58289e1f5a6198a30c');
  assert.equal(inventory.routes.length, 28);
  assert.equal(new Set(inventory.routes.map((route) => route.source)).size, inventory.routes.length);
  assert(inventory.routes.every((route) => route.disposition && route.allowed_methods && route.production_disable));
});

test('W0A classifies every route once', () => {
  const inventory = require('../docs/reports/w0a-route-inventory.json');
  for (const route of inventory.routes) {
    assert(['closed', 'mapped'].includes(route.disposition.state), route.source);
    assert.equal(typeof route.disposition.owner, 'string', route.source);
  }
});

test('W0A marks /admin/programme as preview-visible, not loopback-closed', () => {
  const inventory = require('../docs/reports/w0a-route-inventory.json');
  const route = inventory.routes.find((item) => item.source === '../pages/storylines/admin/programme.js');
  assert(route);
  assert.equal(route.classification, 'preview or development admin surface');
  assert.equal(route.production_disable, 'production disabled, preview read-only remains enabled');
  assert.equal(route.loopback_or_same_origin_gate, 'none');
  assert.equal(route.disposition.finding_id, 'F-PRIVATE-ROUTE-GUARDS');
});

test('W0A seams bind route and non-route evidence to digest-bound files', () => {
  const seams = require('../docs/reports/w0a-seam-inventory.json');
  const closeout = require('../docs/reports/w0a-baseline-closeout.json');
  const evidencePaths = new Set(closeout.evidence.map((item) => item.path));
  assert.equal(new Set(seams.route_sources).size, seams.route_sources.length);
  for (const seam of seams.seams) {
    assert(Array.isArray(seam.evidence_paths) && seam.evidence_paths.length > 0, seam.axis);
    for (const evidencePath of seam.evidence_paths) {
      assert(evidencePaths.has(evidencePath), `${seam.axis}:${evidencePath}`);
    }
  }
  const routeAxis = seams.seams.find((seam) => seam.axis === 'routes');
  assert(routeAxis);
  assert.deepEqual([...routeAxis.covered_route_sources].sort(), [...seams.route_sources].sort());
});

test('W0A has a non-self-referential candidate-attestation rule with exact allowed paths', () => {
  const closeout = require('../docs/reports/w0a-baseline-closeout.json');
  assert.equal(Object.hasOwn(closeout, 'attestation_head'), false);
  assert.deepEqual(closeout.attestation_rule, {
    candidate_head: 'derive current HEAD at verifier run time',
    clean_worktree: true,
    allowed_diff_paths: ALLOWED_DIFF_PATHS,
    self_referential_commit_sha: 'forbidden'
  });
});

test('W0A verifier derives and constrains the candidate instead of trusting stored HEAD data', () => {
  const source = fs.readFileSync('scripts/verify-w0a-baseline-closeout.js', 'utf8');
  assert.match(source, /!Object\.hasOwn\(closeout, 'attestation_head'\)/);
  assert.match(source, /const candidateHead = git\(\['rev-parse', 'HEAD'\]\)/);
  assert.match(source, /\$\{AUDIT\}\.\.\$\{candidateHead\}/);
  assert.match(source, /candidate attestation .* is not clean/);
  assert.match(source, /record\.executed_head === AUDIT/);
  assert.match(source, /captured git status/);
  assert.match(source, /const capturedRecovery = readCapturedRecoveryEvidence\(errors\)/);
  assert.doesNotMatch(source, /const liveBranches = refs\(\['refs\/heads', 'refs\/remotes'\]\)/);
  assert.doesNotMatch(source, /const liveArchive = refs\(\['refs\/archive\/trash-unreachable'\]\)/);
});

test('W0A recovery manifest is bound to the captured audit-time ref command and log', () => {
  const recovery = require('../docs/reports/w0a-git-recovery-manifest.json');
  const commandRecord = require('../docs/reports/w0a-command-logs/git-recovery-refs.json');
  const closeout = require('../docs/reports/w0a-baseline-closeout.json');

  assert.deepEqual(recovery.captured_ref_source, {
    command_record_path: verifier.RECOVERY_CAPTURE_RECORD_REL,
    command: verifier.RECOVERY_CAPTURE_COMMAND,
    output_path: verifier.RECOVERY_CAPTURE_LOG_REL,
    output_sha256: commandRecord.output_sha256
  });
  assert(closeout.evidence.some((item) => item.path === verifier.RECOVERY_CAPTURE_RECORD_REL));
  assert(closeout.evidence.some((item) => item.path === verifier.RECOVERY_CAPTURE_LOG_REL));
});

test('W0A recovery manifest matches the captured git-recovery-refs bytes exactly', () => {
  const recovery = require('../docs/reports/w0a-git-recovery-manifest.json');
  const errors = [];
  const log = fs.readFileSync(verifier.RECOVERY_CAPTURE_LOG_REL, 'utf8');
  const refEntries = verifier.parseRecoveryRefLog(log, 'captured git recovery refs', errors);
  const captured = verifier.partitionRecoveryRefs(refEntries, 'captured git recovery refs', errors);

  verifier.checkExactRefSet('branch recovery manifest', recovery.branches, captured.branches, {}, errors);
  verifier.checkExactRefSet(
    'archive recovery manifest',
    recovery.archive_objects,
    captured.archive_objects,
    { requireUniqueObjectIds: true },
    errors
  );
  assert.deepEqual(errors, []);
});

test('W0A recovery helpers reject malformed, missing and stale captured refs', () => {
  const recovery = require('../docs/reports/w0a-git-recovery-manifest.json');
  const malformedErrors = [];
  verifier.parseRecoveryRefLog('broken-line', 'captured git recovery refs', malformedErrors);
  assert(malformedErrors.some((message) => message.includes('malformed line')));

  const unsupportedErrors = [];
  const unsupportedEntries = verifier.parseRecoveryRefLog(
    'refs/notes/test 0123456789abcdef0123456789abcdef01234567',
    'captured git recovery refs',
    unsupportedErrors
  );
  verifier.partitionRecoveryRefs(unsupportedEntries, 'captured git recovery refs', unsupportedErrors);
  assert(unsupportedErrors.some((message) => message.includes('unsupported ref refs/notes/test')));

  const staleErrors = [];
  verifier.checkExactRefSet(
    'branch recovery manifest',
    [
      {
        ...recovery.branches[0],
        object_id: recovery.branches[0].object_id.replace(/.$/, recovery.branches[0].object_id.endsWith('0') ? '1' : '0')
      }
    ],
    [recovery.branches[0], recovery.branches[1]],
    {},
    staleErrors
  );
  assert(staleErrors.some((message) => message.includes('count does not match the captured audit-time ref set')));
  assert(staleErrors.some((message) => message.includes(`has stale object id for ${recovery.branches[0].ref}`)));
  assert(staleErrors.some((message) => message.includes(`is missing ${recovery.branches[1].ref}`)));
});
