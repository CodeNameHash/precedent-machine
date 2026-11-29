#!/usr/bin/env node
'use strict';

const child = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const REPORTS = path.join(ROOT, 'docs/reports');
const AUDIT = 'dd3405dc1365d5b51cdecc58289e1f5a6198a30c';

const CLOSEOUT_REL = 'docs/reports/w0a-baseline-closeout.json';
const ROUTES_REL = 'docs/reports/w0a-route-inventory.json';
const SEAMS_REL = 'docs/reports/w0a-seam-inventory.json';
const RECOVERY_REL = 'docs/reports/w0a-git-recovery-manifest.json';
const COMMAND_LOG_PREFIX = 'docs/reports/w0a-command-logs/';
const RECOVERY_CAPTURE_RECORD_REL = `${COMMAND_LOG_PREFIX}git-recovery-refs.json`;
const RECOVERY_CAPTURE_LOG_REL = `${COMMAND_LOG_PREFIX}git-recovery-refs.log`;
const RECOVERY_CAPTURE_COMMAND =
  "git for-each-ref --format='%(refname) %(objectname)' refs/heads refs/remotes refs/archive/trash-unreachable";

const REQUIRED_COMMANDS = ['pnpm test', 'pnpm typecheck', 'pnpm lint', 'pnpm build'];
const REQUIRED_ROUTE_FIELDS = [
  'route',
  'source',
  'surface_kind',
  'rendering',
  'auth_policy',
  'allowed_methods',
  'cors_policy',
  'request_size_limit',
  'rate_limit_policy',
  'cache_policy',
  'data_sensitivity',
  'bounded_serving',
  'service_role_access',
  'production_disable',
  'loopback_or_same_origin_gate',
  'classification',
  'disposition'
];
const REQUIRED_COMMAND_RECORD_FIELDS = [
  'command',
  'audited_commit',
  'executed_head',
  'executed_ref',
  'executed_at_utc',
  'exit_code',
  'environment_policy',
  'output_path',
  'output_sha256'
];
const ALLOWED_BRANCH_DISPOSITIONS = new Set([
  'retained recovery or source ref',
  'superseded, do not merge'
]);
const ALLOWED_ARCHIVE_DISPOSITIONS = new Set([
  'locally retained pending durable archive'
]);
const TRACKED_ALLOWED_DIFF_PATHS = [
  'docs/workstreams/W0A.json',
  'docs/core/CODEBASE-GUIDE.md',
  'docs/reports/w0a-baseline-closeout.schema.json',
  CLOSEOUT_REL,
  'docs/reports/w0a-route-inventory.schema.json',
  ROUTES_REL,
  'docs/reports/w0a-seam-inventory.schema.json',
  SEAMS_REL,
  'docs/reports/w0a-git-recovery-manifest.schema.json',
  RECOVERY_REL,
  'scripts/verify-w0a-baseline-closeout.js',
  'tests/w0a-baseline-closeout.test.js'
];
const ALLOWED_DIFF_PATTERNS = [...TRACKED_ALLOWED_DIFF_PATHS, 'docs/reports/w0a-command-logs/**'];

function run(command, options = {}) {
  return child.execFileSync(command[0], command.slice(1), {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options
  });
}

function capture(command, options = {}) {
  try {
    return { code: 0, output: run(command, options) };
  } catch (error) {
    return { code: error.status || 1, output: `${error.stdout || ''}${error.stderr || ''}` };
  }
}

function git(args, options = {}) {
  return run(['git', ...args], options).trim();
}

function relative(file) {
  const rel = path.relative(ROOT, file).replaceAll(path.sep, '/');
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`path escapes repository: ${file}`);
  }
  return rel;
}

function resolveRepoPath(rel) {
  if (typeof rel !== 'string' || !rel.trim()) throw new Error('repository path must be a non-empty string');
  if (path.isAbsolute(rel) || rel.includes('\0')) throw new Error(`repository path must be relative: ${rel}`);
  const file = path.resolve(ROOT, rel);
  const relFromRoot = path.relative(ROOT, file);
  if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
    throw new Error(`repository path escapes root: ${rel}`);
  }
  return file;
}

function assertNoSymlinkSegments(file, { allowMissingLeaf = false } = {}) {
  const rel = relative(file);
  const parts = rel.split('/').filter(Boolean);
  let current = ROOT;
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index]);
    if (!fs.existsSync(current)) {
      if (allowMissingLeaf && index === parts.length - 1) return;
      continue;
    }
    if (fs.lstatSync(current).isSymbolicLink()) {
      throw new Error(`symlinked path is forbidden: ${relative(current)}`);
    }
  }
}

function prepareRepoFile(rel) {
  const file = resolveRepoPath(rel);
  const dir = path.dirname(file);
  assertNoSymlinkSegments(dir);
  fs.mkdirSync(dir, { recursive: true });
  assertNoSymlinkSegments(dir);
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) {
    throw new Error(`symlinked file is forbidden: ${rel}`);
  }
  return file;
}

function ensureRepoDirectory(rel) {
  const dir = resolveRepoPath(rel);
  assertNoSymlinkSegments(dir);
  fs.mkdirSync(dir, { recursive: true });
  assertNoSymlinkSegments(dir);
  if (!fs.statSync(dir).isDirectory()) {
    throw new Error(`directory required: ${rel}`);
  }
  return dir;
}

function ensureRegularRepoFile(rel) {
  const file = resolveRepoPath(rel);
  if (!fs.existsSync(file)) throw new Error(`missing repository file: ${rel}`);
  assertNoSymlinkSegments(path.dirname(file));
  const stats = fs.lstatSync(file);
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error(`regular non-symlink file required: ${rel}`);
  }
  return file;
}

function digest(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function json(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function write(relOrFile, value) {
  const rel = path.isAbsolute(relOrFile) ? relative(relOrFile) : relOrFile;
  const file = prepareRepoFile(rel);
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function writeText(rel, value) {
  const file = prepareRepoFile(rel);
  fs.writeFileSync(file, value);
  return file;
}

function isAllowedDiffPath(file) {
  return file === COMMAND_LOG_PREFIX.slice(0, -1) || TRACKED_ALLOWED_DIFF_PATHS.includes(file) || file.startsWith(COMMAND_LOG_PREFIX);
}

function parseNameOnly(text) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean);
}

function parseStatusEntries(text) {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .map((line) => {
      const rawPath = line.slice(3);
      const finalPath = rawPath.includes(' -> ') ? rawPath.split(' -> ').pop() : rawPath;
      return { raw: line, path: finalPath.trim() };
    });
}

function sourceFiles() {
  return git(['ls-tree', '-r', '--name-only', AUDIT, 'pages'])
    .split('\n')
    .filter(Boolean)
    .filter((file) => {
      if (file === 'pages/_app.js' || file === 'pages/_document.js') return false;
      if (file.startsWith('../pages/api/storylines/')) return true;
      return /export\s+default\s+/.test(git(['show', `${AUDIT}:${file}`]));
    });
}

function routeFor(file) {
  const api = file.startsWith('../pages/api/storylines/');
  const adminApi = file.startsWith('../pages/api/storylines/admin/');
  const previewAdminPage = file === '../pages/storylines/admin/programme.js';
  const developmentOnlyAdminPage = file === '../pages/storylines/admin/prototype/deal-workflows.js';
  const developmentOnlyAdmin = adminApi || developmentOnlyAdminPage;
  const route =
    file === '../pages/storylines/legacy/index.js'
      ? '/'
      : `/${file
          .replace(/^pages\//, '')
          .replace(/\.js$/, '')
          .replace(/\/index$/, '')
          .replace(/^api\//, 'api/')}`.replace(/\/+/g, '/');
  const pageSsr = !api && /getServerSideProps/.test(git(['show', `${AUDIT}:${file}`]));
  const legacy = ['/', '/storylines/legacy/canon', '/storylines/legacy/deals/[dealId]', '/storylines/legacy/deals/[dealId]/background', '/storylines/legacy/draft-background'].includes(route);
  const privateRoute =
    api ||
    previewAdminPage ||
    legacy ||
    route === '/storylines/legacy/review-chronology' ||
    route === '/storylines/legacy/query' ||
    route === '/storylines/legacy/classic/[dealId]';
  const method = (() => {
    if (!api) return 'GET';
    const text = git(['show', `${AUDIT}:${file}`]);
    if (file.endsWith('deal-objects.js')) return 'GET, OPTIONS';
    if (text.includes("req.method === 'GET'") && text.includes("req.method === 'POST'")) return 'GET, POST';
    if (text.includes("req.method !== 'POST'")) return 'POST';
    if (text.includes("req.method !== 'GET'")) return 'GET';
    return 'ANY (no gate)';
  })();
  const limit =
    file.endsWith('draft-background.js')
      ? '1mb'
      : file.endsWith('review-chronology.js') ||
          file.endsWith('review-docx.js') ||
          file.endsWith('draft-background-export.js')
        ? '2mb'
        : 'framework default or none declared';
  const cache = file.endsWith('deal-objects.js')
    ? 'public, s-maxage=300, stale-while-revalidate=3600'
    : file.endsWith('span-context.js')
      ? 'private, max-age=300'
      : file.endsWith('trust/report.js')
        ? 'no-store'
        : 'none declared';
  const directDb = ['corrections.js', 'event-history.js', 'review-chronology.js', 'storyline-feedback.js', 'span-context.js', 'report.js'].includes(path.basename(file));
  const finding = (() => {
    if (developmentOnlyAdmin) return null;
    if (legacy) return 'F-LEGACY-PRIVATE-PAGES';
    if (file.endsWith('retry-pm-misses.js')) return 'F-CRON-FAIL-OPEN';
    if (file.endsWith('corrections.js') || file.endsWith('storyline-feedback.js')) return 'F-UNAUTHENTICATED-MUTATIONS';
    if (previewAdminPage || privateRoute || directDb) return 'F-PRIVATE-ROUTE-GUARDS';
    return 'F-ROUTE-CLASSIFICATION-CLOSED';
  })();

  return {
    route,
    source: file,
    surface_kind: api ? 'api' : 'page',
    rendering: api ? 'server handler' : pageSsr ? 'server-rendered' : 'client-rendered',
    auth_policy: developmentOnlyAdmin
      ? 'development-only, no user auth'
      : previewAdminPage
        ? 'preview read-only or development local editor, no user auth'
        : privateRoute
          ? 'no user guard in audited source'
          : 'none declared',
    allowed_methods: method,
    cors_policy: file.endsWith('deal-objects.js') ? 'wildcard origin, GET and OPTIONS' : 'none declared',
    request_size_limit: limit,
    rate_limit_policy: 'none declared',
    cache_policy: cache,
    data_sensitivity:
      developmentOnlyAdmin || previewAdminPage
        ? 'programme administration'
        : file.endsWith('deal-objects.js')
          ? 'committed corpus export'
          : privateRoute || directDb
            ? 'private deal, review or service-role data'
            : 'mixed or product data',
    bounded_serving: ['../pages/storylines/index.js', '../pages/storylines/deals/index.js'].includes(file)
      ? 'not bounded: corpus-wide shared loader'
      : file.endsWith('span-context.js')
        ? 'bounded context window'
        : 'not demonstrated',
    service_role_access: directDb ? 'yes' : 'not observed',
    production_disable: developmentOnlyAdmin
      ? 'yes, NODE_ENV development gate'
      : previewAdminPage
        ? 'production disabled, preview read-only remains enabled'
        : 'no',
    loopback_or_same_origin_gate: adminApi ? 'loopback and exact same-origin gate' : 'none',
    classification: developmentOnlyAdmin
      ? 'development-only closed surface'
      : previewAdminPage
        ? 'preview or development admin surface'
        : legacy
          ? 'legacy private page'
          : 'current product or API surface',
    disposition: finding
      ? {
          state: finding === 'F-ROUTE-CLASSIFICATION-CLOSED' ? 'closed' : 'mapped',
          ...(finding === 'F-ROUTE-CLASSIFICATION-CLOSED' ? {} : { finding_id: finding }),
          owner: finding === 'F-ROUTE-CLASSIFICATION-CLOSED' ? 'W0A' : 'W3C',
          gate: 'M1'
        }
      : { state: 'closed', owner: 'W0A', gate: 'M1' }
  };
}

function refs(prefixes) {
  const raw = git(['for-each-ref', '--format=%(refname) %(objectname)', ...prefixes]).split('\n').filter(Boolean);
  return raw.map((line) => {
    const [ref, object_id] = line.split(' ');
    return { ref, object_id };
  });
}

function parseRecoveryRefLog(text, label, errors) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^(\S+)\s+([0-9a-f]{40})$/);
      if (!match) {
        errors.push(`${label} has malformed line: ${line}`);
        return null;
      }
      return { ref: match[1], object_id: match[2] };
    })
    .filter(Boolean);
}

function partitionRecoveryRefs(refEntries, label, errors) {
  const branches = [];
  const archive_objects = [];
  for (const entry of refEntries) {
    if (entry.ref.startsWith('refs/archive/trash-unreachable/')) {
      archive_objects.push(entry);
      continue;
    }
    if (entry.ref.startsWith('refs/heads/') || entry.ref.startsWith('refs/remotes/')) {
      branches.push(entry);
      continue;
    }
    errors.push(`${label} includes unsupported ref ${entry.ref}`);
  }
  return { branches, archive_objects };
}

function readCapturedRecoveryEvidence(errors) {
  const record = safeReadRepoJson(RECOVERY_CAPTURE_RECORD_REL, errors);
  const logText = safeReadRepoText(RECOVERY_CAPTURE_LOG_REL, errors);
  if (!record || logText === null) return null;

  check(record.command === RECOVERY_CAPTURE_COMMAND, 'git recovery ref command record has a stale command', errors);
  check(record.audited_commit === AUDIT, 'git recovery ref command record has a stale audited commit', errors);
  check(record.executed_head === AUDIT, 'git recovery ref command record ran against another commit', errors);
  check(record.exit_code === 0, 'git recovery ref command record did not succeed', errors);
  check(record.output_path === RECOVERY_CAPTURE_LOG_REL, 'git recovery ref command record has a stale output path', errors);
  try {
    const log = ensureRegularRepoFile(RECOVERY_CAPTURE_LOG_REL);
    check(digest(log) === record.output_sha256, 'git recovery ref command record has a stale output digest', errors);
  } catch (error) {
    errors.push(`git recovery ref log is invalid: ${error.message}`);
  }

  const refEntries = parseRecoveryRefLog(logText, 'captured git recovery refs', errors);
  const sets = partitionRecoveryRefs(refEntries, 'captured git recovery refs', errors);
  return { record, ...sets };
}

function findings() {
  return [
    [
      'F-LEGACY-PRIVATE-PAGES',
      'high',
      'W3C',
      'M1',
      'Five legacy private pages remain unguarded or unretired.',
      [ROUTES_REL]
    ],
    [
      'F-UNAUTHENTICATED-MUTATIONS',
      'critical',
      'W3C',
      'M1',
      'Corrections and storyline feedback accept unauthenticated writes.',
      [ROUTES_REL]
    ],
    [
      'F-CRON-FAIL-OPEN',
      'critical',
      'W3C',
      'M1',
      'PM retry cron accepts a missing secret and has no allowed-method gate.',
      [ROUTES_REL]
    ],
    [
      'F-PRIVATE-ROUTE-GUARDS',
      'high',
      'W3C',
      'M1',
      'Private reads, preview admin, drafting, review and service-role surfaces lack proved user guards.',
      [ROUTES_REL]
    ],
    [
      'F-CORPUS-WIDE-SERVING',
      'high',
      'W3C-6',
      'M1',
      'Shared library and phrasebook loaders can read corpus-wide data in one request.',
      ['docs/core/CODEBASE-GUIDE.md', ROUTES_REL]
    ],
    [
      'F-DEPENDENCY-ADVISORIES',
      'high',
      'W3D',
      'M1',
      'Installed production dependency advisories require applicability review or remediation.',
      [
        `${COMMAND_LOG_PREFIX}pnpm-audit-prod.log`,
        `${COMMAND_LOG_PREFIX}pnpm-why.log`,
        `${COMMAND_LOG_PREFIX}package-state.log`
      ]
    ],
    [
      'F-ZERO-NETWORK-CI',
      'medium',
      'W3C',
      'M1',
      'CI=true was observed, but the test harness does not deny outbound network.',
      [`${COMMAND_LOG_PREFIX}ci-true-pnpm-test.log`, `${COMMAND_LOG_PREFIX}rg-surfaces.log`]
    ],
    [
      'F-RECOVERY-DURABILITY',
      'medium',
      'W0A',
      'M1',
      'Recovered objects exist only in local archive refs until an approved durable destination is selected.',
      [RECOVERY_REL, `${COMMAND_LOG_PREFIX}git-recovery-refs.log`]
    ],
    [
      'F-ROUTE-CLASSIFICATION-CLOSED',
      'medium',
      'W0A',
      'M1',
      'Route is inventoried with no further W0A finding.',
      [ROUTES_REL]
    ]
  ].map(([id, severity, owner, gate, effect, evidence_paths]) => ({
    id,
    severity,
    state: id === 'F-ROUTE-CLASSIFICATION-CLOSED' ? 'closed' : 'mapped',
    owner,
    blocking_gate: gate,
    bounded_effect: effect,
    evidence_paths
  }));
}

function schemas() {
  write('docs/reports/w0a-route-inventory.schema.json', {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    additionalProperties: false,
    required: ['schema_version', 'audit_commit', 'derived_by', 'routes'],
    properties: {
      schema_version: { const: 1 },
      audit_commit: { type: 'string', pattern: '^[0-9a-f]{40}$' },
      derived_by: { type: 'string', minLength: 1 },
      routes: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          additionalProperties: false,
          required: REQUIRED_ROUTE_FIELDS,
          properties: {
            route: { type: 'string', minLength: 1 },
            source: { type: 'string', pattern: '^pages/.+\\.js$' },
            surface_kind: { enum: ['api', 'page'] },
            rendering: { enum: ['server handler', 'server-rendered', 'client-rendered'] },
            auth_policy: { type: 'string', minLength: 1 },
            allowed_methods: { type: 'string', minLength: 1 },
            cors_policy: { type: 'string', minLength: 1 },
            request_size_limit: { type: 'string', minLength: 1 },
            rate_limit_policy: { type: 'string', minLength: 1 },
            cache_policy: { type: 'string', minLength: 1 },
            data_sensitivity: { type: 'string', minLength: 1 },
            bounded_serving: { type: 'string', minLength: 1 },
            service_role_access: { type: 'string', minLength: 1 },
            production_disable: { type: 'string', minLength: 1 },
            loopback_or_same_origin_gate: { type: 'string', minLength: 1 },
            classification: { type: 'string', minLength: 1 },
            disposition: {
              type: 'object',
              additionalProperties: false,
              required: ['state', 'owner', 'gate'],
              properties: {
                state: { enum: ['closed', 'mapped'] },
                finding_id: { type: 'string', minLength: 1 },
                owner: { type: 'string', minLength: 1 },
                gate: { type: 'string', minLength: 1 }
              }
            }
          }
        }
      }
    }
  });

  write('docs/reports/w0a-seam-inventory.schema.json', {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    additionalProperties: false,
    required: ['schema_version', 'audit_commit', 'source_complete', 'route_sources', 'seams', 'findings'],
    properties: {
      schema_version: { const: 1 },
      audit_commit: { type: 'string', pattern: '^[0-9a-f]{40}$' },
      source_complete: { const: true },
      route_sources: { type: 'array', minItems: 1, items: { type: 'string', pattern: '^pages/.+\\.js$' } },
      seams: {
        type: 'array',
        minItems: 7,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['axis', 'status', 'evidence_paths', 'disposition'],
          properties: {
            axis: { type: 'string', minLength: 1 },
            status: { const: 'complete' },
            evidence_paths: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } },
            disposition: { enum: ['closed', 'mapped'] },
            finding_id: { type: 'string', minLength: 1 },
            statement: { type: 'string', minLength: 1 },
            covered_route_sources: {
              type: 'array',
              minItems: 1,
              items: { type: 'string', pattern: '^pages/.+\\.js$' }
            }
          }
        }
      },
      findings: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'severity', 'state', 'owner', 'blocking_gate', 'bounded_effect', 'evidence_paths'],
          properties: {
            id: { type: 'string', minLength: 1 },
            severity: { enum: ['critical', 'high', 'medium'] },
            state: { enum: ['closed', 'mapped'] },
            owner: { type: 'string', minLength: 1 },
            blocking_gate: { type: 'string', minLength: 1 },
            bounded_effect: { type: 'string', minLength: 1 },
            evidence_paths: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } }
          }
        }
      }
    }
  });

  write('docs/reports/w0a-git-recovery-manifest.schema.json', {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    additionalProperties: false,
    required: ['schema_version', 'audit_commit', 'captured_ref_source', 'branches', 'archive_objects', 'durability_follow_up'],
    properties: {
      schema_version: { const: 1 },
      audit_commit: { type: 'string', pattern: '^[0-9a-f]{40}$' },
      captured_ref_source: {
        type: 'object',
        additionalProperties: false,
        required: ['command_record_path', 'command', 'output_path', 'output_sha256'],
        properties: {
          command_record_path: { const: RECOVERY_CAPTURE_RECORD_REL },
          command: { const: RECOVERY_CAPTURE_COMMAND },
          output_path: { const: RECOVERY_CAPTURE_LOG_REL },
          output_sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' }
        }
      },
      branches: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['ref', 'object_id', 'disposition', 'evidence_basis'],
          properties: {
            ref: { type: 'string', pattern: '^refs/' },
            object_id: { type: 'string', pattern: '^[0-9a-f]{40}$' },
            disposition: { enum: [...ALLOWED_BRANCH_DISPOSITIONS] },
            evidence_basis: { type: 'string', minLength: 1 }
          }
        }
      },
      archive_objects: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['ref', 'object_id', 'disposition', 'evidence_basis'],
          properties: {
            ref: { type: 'string', pattern: '^refs/archive/trash-unreachable/' },
            object_id: { type: 'string', pattern: '^[0-9a-f]{40}$' },
            disposition: { enum: [...ALLOWED_ARCHIVE_DISPOSITIONS] },
            evidence_basis: { type: 'string', minLength: 1 }
          }
        }
      },
      durability_follow_up: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'owner', 'gate', 'blocks', 'bounded_effect'],
        properties: {
          id: { const: 'F-RECOVERY-DURABILITY' },
          owner: { type: 'string', minLength: 1 },
          gate: { type: 'string', minLength: 1 },
          blocks: { type: 'string', minLength: 1 },
          bounded_effect: { type: 'string', minLength: 1 }
        }
      }
    }
  });

  write('docs/reports/w0a-baseline-closeout.schema.json', {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    additionalProperties: false,
    required: ['schema_version', 'audit_commit', 'attestation_rule', 'evidence', 'command_records', 'pm_boundary'],
    properties: {
      schema_version: { const: 1 },
      audit_commit: { type: 'string', pattern: '^[0-9a-f]{40}$' },
      attestation_rule: {
        type: 'object',
        additionalProperties: false,
        required: ['candidate_head', 'clean_worktree', 'allowed_diff_paths', 'self_referential_commit_sha'],
        properties: {
          candidate_head: { const: 'derive current HEAD at verifier run time' },
          clean_worktree: { const: true },
          allowed_diff_paths: {
            type: 'array',
            minItems: ALLOWED_DIFF_PATTERNS.length,
            items: { type: 'string', minLength: 1 }
          },
          self_referential_commit_sha: { const: 'forbidden' }
        }
      },
      evidence: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['path', 'sha256'],
          properties: {
            path: { type: 'string', minLength: 1 },
            sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' }
          }
        }
      },
      command_records: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          additionalProperties: false,
          required: REQUIRED_COMMAND_RECORD_FIELDS,
          properties: {
            command: { type: 'string', minLength: 1 },
            audited_commit: { type: 'string', pattern: '^[0-9a-f]{40}$' },
            executed_head: { type: 'string', pattern: '^[0-9a-f]{40}$' },
            executed_ref: { type: 'string', minLength: 1 },
            executed_at_utc: { type: 'string', minLength: 1 },
            exit_code: { type: 'integer' },
            environment_policy: { type: 'string', minLength: 1 },
            output_path: { type: 'string', pattern: '^docs/reports/w0a-command-logs/.+\\.log$' },
            output_sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' }
          }
        }
      },
      pm_boundary: { type: 'string', minLength: 1 }
    }
  });
}

function recoveryManifestState() {
  const errors = [];
  const captured = readCapturedRecoveryEvidence(errors);
  if (errors.length) throw new Error(errors.join('\n'));
  return {
    captured_ref_source: {
      command_record_path: RECOVERY_CAPTURE_RECORD_REL,
      command: RECOVERY_CAPTURE_COMMAND,
      output_path: captured.record.output_path,
      output_sha256: captured.record.output_sha256
    },
    branches: captured.branches,
    archive_objects: captured.archive_objects
  };
}

function writeEvidence() {
  schemas();
  const routes = sourceFiles().map(routeFor).sort((a, b) => a.source.localeCompare(b.source));
  const recovery = recoveryManifestState();

  write(ROUTES_REL, {
    schema_version: 1,
    audit_commit: AUDIT,
    derived_by: 'git ls-tree plus source export scan',
    routes
  });

  write(RECOVERY_REL, {
    schema_version: 1,
    audit_commit: AUDIT,
    captured_ref_source: recovery.captured_ref_source,
    branches: recovery.branches.map(({ ref, object_id }) => ({
      ref,
      object_id,
      disposition: ref.includes('v2-resolvers') ? 'superseded, do not merge' : 'retained recovery or source ref',
      evidence_basis: 'exact captured audit-time git-recovery-refs output'
    })),
    archive_objects: recovery.archive_objects.map(({ ref, object_id }) => ({
      ref,
      object_id,
      disposition: 'locally retained pending durable archive',
      evidence_basis: 'exact captured audit-time git-recovery-refs output'
    })),
    durability_follow_up: {
      id: 'F-RECOVERY-DURABILITY',
      owner: 'W0A',
      gate: 'M1',
      blocks: 'does not block W2 or the roadmap foundation lock',
      bounded_effect: 'local clone loss would remove the recovery namespace'
    }
  });

  const routeSources = routes.map((route) => route.source);
  write(SEAMS_REL, {
    schema_version: 1,
    audit_commit: AUDIT,
    source_complete: true,
    route_sources: routeSources,
    seams: [
      {
        axis: 'routes',
        status: 'complete',
        evidence_paths: [ROUTES_REL],
        disposition: 'mapped',
        covered_route_sources: routeSources
      },
      {
        axis: 'model_and_network',
        status: 'complete',
        evidence_paths: [`${COMMAND_LOG_PREFIX}rg-surfaces.log`, `${COMMAND_LOG_PREFIX}ci-true-pnpm-test.log`],
        disposition: 'mapped',
        finding_id: 'F-ZERO-NETWORK-CI'
      },
      {
        axis: 'precedent_machine_coupling',
        status: 'complete',
        evidence_paths: [`${COMMAND_LOG_PREFIX}rg-surfaces.log`],
        disposition: 'closed',
        statement: 'No producer runtime, database, CI or credential contract is asserted.'
      },
      {
        axis: 'raw_and_direct_database',
        status: 'complete',
        evidence_paths: [ROUTES_REL, `${COMMAND_LOG_PREFIX}rg-surfaces.log`],
        disposition: 'mapped',
        finding_id: 'F-PRIVATE-ROUTE-GUARDS'
      },
      {
        axis: 'dependency_state',
        status: 'complete',
        evidence_paths: [
          `${COMMAND_LOG_PREFIX}pnpm-audit-prod.log`,
          `${COMMAND_LOG_PREFIX}pnpm-why.log`,
          `${COMMAND_LOG_PREFIX}package-state.log`
        ],
        disposition: 'mapped',
        finding_id: 'F-DEPENDENCY-ADVISORIES'
      },
      {
        axis: 'corpus_wide_serving',
        status: 'complete',
        evidence_paths: ['docs/core/CODEBASE-GUIDE.md', ROUTES_REL],
        disposition: 'mapped',
        finding_id: 'F-CORPUS-WIDE-SERVING'
      },
      {
        axis: 'git_and_trash_recovery',
        status: 'complete',
        evidence_paths: [RECOVERY_REL, `${COMMAND_LOG_PREFIX}git-recovery-refs.log`],
        disposition: 'mapped',
        finding_id: 'F-RECOVERY-DURABILITY'
      }
    ],
    findings: findings()
  });
}

function commandRecords() {
  const dir = resolveRepoPath(COMMAND_LOG_PREFIX.slice(0, -1));
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => json(path.join(dir, name)));
}

function writeCloseout() {
  const commandLogDir = ensureRepoDirectory(COMMAND_LOG_PREFIX.slice(0, -1));
  const evidencePaths = [
    'docs/workstreams/W0A.json',
    'docs/core/CODEBASE-GUIDE.md',
    'docs/reports/w0a-baseline-closeout.schema.json',
    'docs/reports/w0a-route-inventory.schema.json',
    ROUTES_REL,
    'docs/reports/w0a-seam-inventory.schema.json',
    SEAMS_REL,
    'docs/reports/w0a-git-recovery-manifest.schema.json',
    RECOVERY_REL,
    'scripts/verify-w0a-baseline-closeout.js',
    'tests/w0a-baseline-closeout.test.js',
    ...fs
      .readdirSync(commandLogDir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => `${COMMAND_LOG_PREFIX}${entry.name}`)
      .sort()
  ];

  const evidence = evidencePaths.map((rel) => {
    const file = ensureRegularRepoFile(rel);
    return { path: rel, sha256: digest(file) };
  });

  write(CLOSEOUT_REL, {
    schema_version: 1,
    audit_commit: AUDIT,
    attestation_rule: {
      candidate_head: 'derive current HEAD at verifier run time',
      clean_worktree: true,
      allowed_diff_paths: ALLOWED_DIFF_PATTERNS,
      self_referential_commit_sha: 'forbidden'
    },
    evidence,
    command_records: commandRecords(),
    pm_boundary:
      'Commit 99d9e952e039b2853320a5faafd1ee710945c41d is design learning only. Producer contract facts may come only from PROTOCOL.md, PINS.md and numbered A records. This closeout asserts no Precedent Machine runtime, database, CI, credential or undocumented-field dependency.'
  });
}

function captureWorkspaceState() {
  const head = git(['rev-parse', 'HEAD']);
  const ref = capture(['git', 'symbolic-ref', '--short', '-q', 'HEAD']);
  return {
    head,
    ref: ref.code === 0 ? ref.output.trim() : 'DETACHED'
  };
}

function captureCommand(name, command) {
  const stamp = new Date().toISOString();
  const workspace = captureWorkspaceState();
  let result;
  try {
    result = {
      code: 0,
      output: child.execSync(command, {
        cwd: ROOT,
        encoding: 'utf8',
        shell: '/bin/zsh',
        stdio: ['ignore', 'pipe', 'pipe']
      })
    };
  } catch (error) {
    result = { code: error.status || 1, output: `${error.stdout || ''}${error.stderr || ''}` };
  }

  const logRel = `${COMMAND_LOG_PREFIX}${name}.log`;
  const log = writeText(logRel, result.output);
  write(`${COMMAND_LOG_PREFIX}${name}.json`, {
    command,
    audited_commit: AUDIT,
    executed_head: workspace.head,
    executed_ref: workspace.ref,
    executed_at_utc: stamp,
    exit_code: result.code,
    environment_policy:
      command === 'CI=true pnpm test'
        ? 'CI=true required for baseline test evidence; command captured without secrets'
        : 'captured without secrets',
    output_path: relative(log),
    output_sha256: digest(log)
  });
  return result.code;
}

function check(condition, message, errors) {
  if (!condition) errors.push(message);
}

function safeReadRepoJson(rel, errors) {
  try {
    return json(ensureRegularRepoFile(rel));
  } catch (error) {
    errors.push(error.message);
    return null;
  }
}

function safeReadRepoText(rel, errors) {
  try {
    return fs.readFileSync(ensureRegularRepoFile(rel), 'utf8');
  } catch (error) {
    errors.push(error.message);
    return null;
  }
}

function checkUnique(list, label, keyFn, errors) {
  const seen = new Set();
  for (const item of list) {
    const key = keyFn(item);
    if (seen.has(key)) {
      errors.push(`${label} has duplicate ${key}`);
      return;
    }
    seen.add(key);
  }
}

function checkAllowedPaths(paths, label, errors) {
  const invalid = paths.filter((file) => !isAllowedDiffPath(file));
  check(invalid.length === 0, `${label} includes non-W0A path: ${invalid.join(', ')}`, errors);
}

function checkExactRefSet(label, manifestRefs, expectedRefs, { requireUniqueObjectIds = false } = {}, errors) {
  checkUnique(manifestRefs, `${label} refs`, (item) => item.ref, errors);
  if (requireUniqueObjectIds) {
    checkUnique(manifestRefs, `${label} object ids`, (item) => item.object_id, errors);
  }

  const manifestMap = new Map(manifestRefs.map((item) => [item.ref, item.object_id]));
  const expectedMap = new Map(expectedRefs.map((item) => [item.ref, item.object_id]));

  check(manifestMap.size === expectedMap.size, `${label} count does not match the captured audit-time ref set`, errors);
  for (const [ref, objectId] of expectedMap.entries()) {
    check(manifestMap.has(ref), `${label} is missing ${ref}`, errors);
    check(manifestMap.get(ref) === objectId, `${label} has stale object id for ${ref}`, errors);
  }
  for (const ref of manifestMap.keys()) {
    check(expectedMap.has(ref), `${label} has unsupported ref ${ref}`, errors);
  }
}

function sameMembers(left, right) {
  return left.length === right.length && left.every((item) => right.includes(item));
}

function verify() {
  const errors = [];
  const closeout = safeReadRepoJson(CLOSEOUT_REL, errors);
  const routes = safeReadRepoJson(ROUTES_REL, errors);
  const seams = safeReadRepoJson(SEAMS_REL, errors);
  const recovery = safeReadRepoJson(RECOVERY_REL, errors);
  if (!closeout || !routes || !seams || !recovery) return errors;

  check(
    closeout.audit_commit === AUDIT &&
      routes.audit_commit === AUDIT &&
      seams.audit_commit === AUDIT &&
      recovery.audit_commit === AUDIT,
    'audit commit is stale or inconsistent',
    errors
  );
  check(!Object.hasOwn(closeout, 'attestation_head'), 'self-referential attestation head is forbidden', errors);
  check(
    closeout.attestation_rule?.candidate_head === 'derive current HEAD at verifier run time' &&
      closeout.attestation_rule?.clean_worktree === true &&
      closeout.attestation_rule?.self_referential_commit_sha === 'forbidden',
    'invalid run-time attestation rule',
    errors
  );
  check(
    Array.isArray(closeout.attestation_rule?.allowed_diff_paths) &&
      sameMembers(closeout.attestation_rule.allowed_diff_paths, ALLOWED_DIFF_PATTERNS),
    'allowed diff paths are not exact',
    errors
  );

  const expectedSources = sourceFiles().sort();
  const actualSources = routes.routes.map((route) => route.source).sort();
  checkUnique(routes.routes, 'route inventory', (route) => route.source, errors);
  check(
    expectedSources.length === actualSources.length && expectedSources.every((file, index) => file === actualSources[index]),
    'route inventory is missing, stale or has an extra source',
    errors
  );
  for (const route of routes.routes) {
    for (const field of REQUIRED_ROUTE_FIELDS) {
      check(route[field] !== undefined, `route ${route.source} lacks ${field}`, errors);
    }
  }

  const previewAdminRoute = routes.routes.find((route) => route.source === '../pages/storylines/admin/programme.js');
  check(Boolean(previewAdminRoute), 'route inventory is missing ../pages/storylines/admin/programme.js', errors);
  if (previewAdminRoute) {
    check(previewAdminRoute.classification === 'preview or development admin surface', '../pages/storylines/admin/programme.js classification is stale', errors);
    check(previewAdminRoute.loopback_or_same_origin_gate === 'none', '../pages/storylines/admin/programme.js gate claim is wrong', errors);
    check(
      previewAdminRoute.production_disable === 'production disabled, preview read-only remains enabled',
      '../pages/storylines/admin/programme.js production-disable state is wrong',
      errors
    );
    check(
      previewAdminRoute.disposition?.finding_id === 'F-PRIVATE-ROUTE-GUARDS',
      '../pages/storylines/admin/programme.js must map to the private-route finding',
      errors
    );
  }

  check(seams.source_complete === true, 'seam inventory must mark source_complete true', errors);
  check(Array.isArray(seams.route_sources), 'seam inventory is missing route_sources', errors);
  if (Array.isArray(seams.route_sources)) {
    checkUnique(seams.route_sources, 'seam inventory route sources', (item) => item, errors);
    check(
      sameMembers([...seams.route_sources].sort(), expectedSources),
      'seam inventory route_sources do not match the audited route set',
      errors
    );
  }
  for (const seam of seams.seams || []) {
    check(Array.isArray(seam.evidence_paths) && seam.evidence_paths.length > 0, `seam axis ${seam.axis} lacks evidence paths`, errors);
    for (const rel of seam.evidence_paths || []) {
      check(closeout.evidence.some((item) => item.path === rel), `seam axis ${seam.axis} evidence is not digest-bound: ${rel}`, errors);
    }
  }
  const routeAxis = (seams.seams || []).find((seam) => seam.axis === 'routes');
  check(Boolean(routeAxis), 'seam inventory is missing the routes axis', errors);
  if (routeAxis) {
    check(Array.isArray(routeAxis.covered_route_sources), 'routes seam lacks covered_route_sources', errors);
    if (Array.isArray(routeAxis.covered_route_sources)) {
      checkUnique(routeAxis.covered_route_sources, 'routes seam covered sources', (item) => item, errors);
      check(
        sameMembers([...routeAxis.covered_route_sources].sort(), expectedSources),
        'routes seam does not cover every audited route exactly once',
        errors
      );
    }
  }
  for (const finding of seams.findings || []) {
    check(Array.isArray(finding.evidence_paths) && finding.evidence_paths.length > 0, `finding ${finding.id} lacks evidence paths`, errors);
    for (const rel of finding.evidence_paths || []) {
      check(closeout.evidence.some((item) => item.path === rel), `finding ${finding.id} evidence is not digest-bound: ${rel}`, errors);
    }
  }

  const capturedRecovery = readCapturedRecoveryEvidence(errors);
  check(
    recovery.captured_ref_source?.command_record_path === RECOVERY_CAPTURE_RECORD_REL &&
      recovery.captured_ref_source?.command === RECOVERY_CAPTURE_COMMAND &&
      recovery.captured_ref_source?.output_path === RECOVERY_CAPTURE_LOG_REL,
    'recovery manifest capture binding is stale',
    errors
  );
  if (capturedRecovery) {
    check(
      recovery.captured_ref_source?.output_sha256 === capturedRecovery.record.output_sha256,
      'recovery manifest capture digest is stale',
      errors
    );
    check(closeout.evidence.some((item) => item.path === RECOVERY_CAPTURE_RECORD_REL), 'recovery manifest command record is not digest-bound', errors);
    check(closeout.evidence.some((item) => item.path === RECOVERY_CAPTURE_LOG_REL), 'recovery manifest log is not digest-bound', errors);
    const closeoutRecoveryRecord = (closeout.command_records || []).find((record) => record.command === RECOVERY_CAPTURE_COMMAND);
    check(Boolean(closeoutRecoveryRecord), 'missing git recovery ref command record', errors);
    if (closeoutRecoveryRecord) {
      for (const field of REQUIRED_COMMAND_RECORD_FIELDS) {
        check(
          closeoutRecoveryRecord[field] === capturedRecovery.record[field],
          `git recovery ref command record diverges from the captured file: ${field}`,
          errors
        );
      }
    }
    checkExactRefSet('branch recovery manifest', recovery.branches || [], capturedRecovery.branches, {}, errors);
    checkExactRefSet(
      'archive recovery manifest',
      recovery.archive_objects || [],
      capturedRecovery.archive_objects,
      { requireUniqueObjectIds: true },
      errors
    );
  }
  for (const branch of recovery.branches || []) {
    check(ALLOWED_BRANCH_DISPOSITIONS.has(branch.disposition), `unsupported branch disposition: ${branch.ref}`, errors);
    check(
      branch.evidence_basis === 'exact captured audit-time git-recovery-refs output',
      `branch recovery manifest has a stale evidence basis for ${branch.ref}`,
      errors
    );
    check(capture(['git', 'cat-file', '-e', branch.object_id]).code === 0, `branch recovery manifest object is missing: ${branch.object_id}`, errors);
  }
  for (const item of recovery.archive_objects || []) {
    check(ALLOWED_ARCHIVE_DISPOSITIONS.has(item.disposition), `unsupported archive disposition: ${item.ref}`, errors);
    check(
      item.evidence_basis === 'exact captured audit-time git-recovery-refs output',
      `archive recovery manifest has a stale evidence basis for ${item.ref}`,
      errors
    );
    check(capture(['git', 'cat-file', '-e', item.object_id]).code === 0, `archive recovery manifest object is missing: ${item.object_id}`, errors);
  }

  checkUnique(closeout.command_records || [], 'command records', (record) => record.command, errors);
  for (const record of closeout.command_records || []) {
    for (const field of REQUIRED_COMMAND_RECORD_FIELDS) {
      check(record[field] !== undefined, `command record lacks ${field}: ${record.command || 'unknown'}`, errors);
    }
    check(record.audited_commit === AUDIT, `command record has stale audited commit: ${record.command}`, errors);
    check(record.executed_head === AUDIT, `command record ran against another commit: ${record.command}`, errors);
    check(typeof record.executed_ref === 'string' && record.executed_ref.length > 0, `command record lacks executed_ref: ${record.command}`, errors);
    try {
      const log = ensureRegularRepoFile(record.output_path || '');
      check(record.output_path.startsWith(COMMAND_LOG_PREFIX), `command record log escapes the command-log namespace: ${record.command}`, errors);
      check(digest(log) === record.output_sha256, `invalid command record digest: ${record.command}`, errors);
    } catch (error) {
      errors.push(`invalid command record file for ${record.command}: ${error.message}`);
    }
  }
  for (const command of REQUIRED_COMMANDS) {
    check(
      closeout.command_records.some((record) => record.command === command && record.exit_code === 0),
      `missing successful command record: ${command}`,
      errors
    );
  }

  checkUnique(closeout.evidence || [], 'closeout evidence', (item) => item.path, errors);
  for (const item of closeout.evidence || []) {
    try {
      const file = ensureRegularRepoFile(item.path);
      check(digest(file) === item.sha256, `bad digest-bound evidence: ${item.path}`, errors);
    } catch (error) {
      errors.push(`bad digest-bound evidence: ${item.path}: ${error.message}`);
    }
  }

  const capturedHead = safeReadRepoText(`${COMMAND_LOG_PREFIX}git-head.log`, errors);
  if (capturedHead !== null) check(capturedHead.trim() === AUDIT, 'captured git-head log does not match the audited commit', errors);
  const capturedStatus = safeReadRepoText(`${COMMAND_LOG_PREFIX}git-status.log`, errors);
  if (capturedStatus !== null) {
    checkAllowedPaths(parseStatusEntries(capturedStatus).map((entry) => entry.path), 'captured git status', errors);
  }
  const capturedDiff = safeReadRepoText(`${COMMAND_LOG_PREFIX}git-diff.log`, errors);
  if (capturedDiff !== null) checkAllowedPaths(parseNameOnly(capturedDiff), 'captured git diff', errors);
  const capturedDiffCached = safeReadRepoText(`${COMMAND_LOG_PREFIX}git-diff-cached.log`, errors);
  if (capturedDiffCached !== null) checkAllowedPaths(parseNameOnly(capturedDiffCached), 'captured cached git diff', errors);

  const candidateHead = git(['rev-parse', 'HEAD']);
  const status = git(['status', '--porcelain=v1', '--untracked-files=all']);
  check(status === '', `candidate attestation ${candidateHead} is not clean`, errors);
  const ancestry = capture(['git', 'merge-base', '--is-ancestor', AUDIT, candidateHead]);
  check(
    ancestry.code === 0 && candidateHead !== AUDIT,
    'candidate attestation is not a later descendant of the audited source commit',
    errors
  );
  const changed = parseNameOnly(git(['diff', '--name-only', `${AUDIT}..${candidateHead}`]));
  checkAllowedPaths(changed, 'candidate attestation diff', errors);
  return errors;
}

function cli() {
  if (process.argv.includes('--write')) {
    writeEvidence();
    writeCloseout();
  }

  if (process.argv.includes('--capture')) {
    const commands = [
      ['git-recovery-refs', RECOVERY_CAPTURE_COMMAND],
      ['git-head', 'git rev-parse HEAD'],
      ['git-status', 'git status --porcelain=v1 --untracked-files=all'],
      ['git-diff', 'git diff --name-only'],
      ['git-diff-cached', 'git diff --cached --name-only'],
      ['pages', 'find pages -type f | sort'],
      ['api-pages', 'find ../pages/api/storylines -type f | sort'],
      [
        'rg-surfaces',
        "rg -n 'fetch\\(|axios|got\\(|undici|openai|anthropic|model|LLM|gpt-|Responses|PM_SUPABASE|precedent-machine|deal-terms|edgar|process\\.env|SUPABASE|postgres|new Client\\(|createClient\\(' lib pages scripts package.json next.config.* pnpm-lock.yaml"
      ],
      [
        'rg-admin-gates',
        "rg -n 'NODE_ENV !== '\\''development'\\''|loopback_only|assertExactRequestOrigin|isLoopbackAddress|requireTrustedFetchMetadata' ../pages/storylines/admin ../pages/api/storylines/admin lib/admin"
      ],
      ['pnpm-audit-prod', 'pnpm audit --prod --json'],
      ['pnpm-why', 'pnpm why next @supabase/supabase-js'],
      ['package-state', `node -p "const p=require('./package.json'); JSON.stringify({dependencies:p.dependencies,devDependencies:p.devDependencies},null,2)"`],
      ['ci-true-pnpm-test', 'CI=true pnpm test'],
      ['pnpm-test', 'pnpm test'],
      ['pnpm-typecheck', 'pnpm typecheck'],
      ['pnpm-lint', 'pnpm lint'],
      ['pnpm-build', 'pnpm build'],
      ['w0a-test', 'node --test tests/w0a-baseline-closeout.test.js'],
      ['programme-registers', 'node scripts/validate-programme-registers.js'],
      ['git-diff-check', 'git diff --check']
    ];
    let code = 0;
    for (const [name, command] of commands) {
      const exitCode = captureCommand(name, command);
      if (name === 'git-recovery-refs') {
        writeEvidence();
      }
      writeCloseout();
      if (['pnpm-test', 'pnpm-typecheck', 'pnpm-lint', 'pnpm-build'].includes(name)) {
        code ||= exitCode;
      }
    }
    writeEvidence();
    writeCloseout();
    process.exitCode = code;
  }

  if (!process.argv.includes('--write') && !process.argv.includes('--capture')) {
    const errors = verify();
    if (errors.length) {
      console.error(errors.join('\n'));
      process.exitCode = 1;
    } else {
      console.log('W0A baseline closeout verified.');
    }
  }
}

if (require.main === module) {
  cli();
}

module.exports = {
  ALLOWED_DIFF_PATTERNS,
  AUDIT,
  RECOVERY_CAPTURE_COMMAND,
  RECOVERY_CAPTURE_LOG_REL,
  RECOVERY_CAPTURE_RECORD_REL,
  checkExactRefSet,
  parseRecoveryRefLog,
  partitionRecoveryRefs,
  recoveryManifestState,
  verify
};
