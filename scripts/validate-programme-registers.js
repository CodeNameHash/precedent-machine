const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const Ajv2020 = require('ajv/dist/2020').default;
const addFormats = require('ajv-formats');
const { validateW6AManifestPilot } = require('./validate-w6a-manifest-pilot');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function uniqueIds(rows, label) {
  const ids = new Set();
  for (const row of rows) {
    assert(row && typeof row.id === 'string' && row.id, `${label} has a missing ID`);
    assert(!ids.has(row.id), `${label} has duplicate ID ${row.id}`);
    ids.add(row.id);
  }
  return ids;
}

function assertRequiredProperties(value, required, label) {
  for (const field of required || []) {
    assert(Object.prototype.hasOwnProperty.call(value, field), `${label} lacks required field ${field}`);
  }
}

function assertExactObjectKeys(actual, expectedKeys, label) {
  assert(actual && typeof actual === 'object' && !Array.isArray(actual), `${label} must be an object`);
  const actualKeys = Object.keys(actual).sort();
  const sortedExpected = [...expectedKeys].sort();
  assert(
    actualKeys.length === sortedExpected.length && actualKeys.every((key, index) => key === sortedExpected[index]),
    `${label} must contain exactly these keys: ${sortedExpected.join(', ')}`
  );
}

function assertExactDerivedCountMap(actual, expected, label) {
  assertExactObjectKeys(actual, Object.keys(expected), label);
  for (const [key, value] of Object.entries(expected)) {
    assert(actual[key] === value, `${label} value for ${key} is stale`);
  }
}

function validateWithSchema(schema, value, label) {
  const ajv = new Ajv2020({ allErrors: true, strict: false, $data: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  if (!validate(value)) {
    const detail = validate.errors.map((error) => `${error.instancePath || '/'} ${error.message}`).join('; ');
    throw new Error(`${label} fails its JSON Schema: ${detail}`);
  }
}

function parseDependencyCell(value) {
  if (!value || value === 'none') return [];
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

function parsePlanWorkstreams(planText) {
  const section = planText.slice(planText.indexOf('## Workstream map'), planText.indexOf('## W0.'));
  const rows = new Map();
  for (const line of section.split('\n')) {
    if (!/^\| W[A-Z0-9]+ \|/.test(line)) continue;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    assert(cells.length === 7, `PLAN workstream row has ${cells.length} columns: ${line}`);
    const [id, name, status, duration, startAfter, completionRequires, gate] = cells;
    assert(!rows.has(id), `PLAN has duplicate workstream ${id}`);
    rows.set(id, {
      id,
      name,
      status,
      duration,
      start_after: parseDependencyCell(startAfter),
      completion_requires: parseDependencyCell(completionRequires),
      gate
    });
  }
  return rows;
}

function equalSets(left, right) {
  return left.length === right.length && [...left].sort().every((value, index) => value === [...right].sort()[index]);
}

function assertAcyclic(rows, dependencyKeys, label) {
  const graph = new Map(rows.map((row) => [row.id, dependencyKeys.flatMap((key) => row[key] || [])]));
  const visiting = new Set();
  const complete = new Set();

  function visit(id, pathIds) {
    if (visiting.has(id)) throw new Error(`${label} cycle: ${[...pathIds, id].join(' -> ')}`);
    if (complete.has(id)) return;
    visiting.add(id);
    for (const dependency of graph.get(id) || []) visit(dependency, [...pathIds, id]);
    visiting.delete(id);
    complete.add(id);
  }

  for (const id of graph.keys()) visit(id, []);
}

function validDay(value) {
  return value === null || (Number.isInteger(value) && value >= 0);
}

function hasExactBaseCommit(value) {
  return /^[0-9a-f]{40}$/.test(value || '');
}

function assertLeafLifecycle(row, label) {
  if (row.id === 'W0' && row.brief_review_state === 'not_required' && row.brief_path === null) {
    assert(row.status === 'complete', 'W0 recovered baseline metadata must stay complete');
    assert(row.owner && row.branch && hasExactBaseCommit(row.base_commit), 'W0 recovered baseline metadata must keep exact owner, branch and base_commit');
    return;
  }
  const metadata = [row.owner, row.branch, row.base_commit];
  const populated = metadata.filter((value) => typeof value === 'string' && value.length > 0).length;
  assert(populated === 0 || populated === metadata.length, `${label} has partial owner, branch or base-commit metadata`);
  if (populated === metadata.length) assert(hasExactBaseCommit(row.base_commit), `${label} lacks an exact base commit`);
  if (row.brief_review_state === 'drafted') {
    assert(row.status === 'not_started', `${label} drafted leaf cannot be ${row.status}`);
    assert(populated === 0, `${label} drafted leaf must not keep owner, branch or base-commit metadata`);
  }
  if (['in_progress', 'complete'].includes(row.status)) {
    assert(populated === metadata.length, `${label} active or complete leaf lacks owner, branch or exact base commit`);
  }
  if (row.status === 'complete') {
    assert(row.brief_review_state === 'checked', `${label} complete leaf must be checked`);
  }
  if (row.brief_review_state === 'checked') {
    assert(populated === metadata.length, `${label} checked leaf lacks owner, branch or exact base commit`);
  }
  if (row.status === 'not_started' && row.brief_review_state !== 'checked') {
    assert(populated === 0, `${label} unstarted unchecked leaf must not look assigned`);
  }
}

function childCriticalPath(workstream, field) {
  const children = workstream.children || [];
  const childById = new Map(children.map((child) => [child.id, child]));
  const memo = new Map();

  function finish(childId) {
    if (memo.has(childId)) return memo.get(childId);
    const child = childById.get(childId);
    const predecessors = [...new Set([
      ...(child.start_after || []),
      ...(child.completion_requires || [])
    ])].filter((dependency) => childById.has(dependency));
    const result = (child[field] || 0) + Math.max(0, ...predecessors.map(finish));
    memo.set(childId, result);
    return result;
  }

  return Math.max(0, ...children.map((child) => finish(child.id)));
}

const W0A_EVIDENCE_PATHS = {
  closeout: 'docs/reports/w0a-baseline-closeout.json',
  routes: 'docs/reports/w0a-route-inventory.json',
  recovery: 'docs/reports/w0a-git-recovery-manifest.json',
  seams: 'docs/reports/w0a-seam-inventory.json'
};
const W0A_WORKSPACE_STATUS_COMMAND = 'git status --porcelain=v1 --untracked-files=all';
const W0A_ALLOWED_ATTESTATION_PATHS = [
  'docs/core/CODEBASE-GUIDE.md',
  W0A_EVIDENCE_PATHS.closeout,
  W0A_EVIDENCE_PATHS.routes,
  W0A_EVIDENCE_PATHS.recovery,
  W0A_EVIDENCE_PATHS.seams,
  'docs/reports/w0a-command-logs'
];
const W0A_REQUIRED_FINDING_AXES = [
  'model_or_network',
  'pm_coupling',
  'raw_database_access',
  'dependency_state',
  'corpus_wide_in_memory_serving',
  'git_trash_recovery'
];
const W0A_ADMIN_ROUTE_SOURCES = [
  'pages/admin/programme.js',
  'pages/admin/prototype/deal-workflows.js',
  'pages/api/admin/programme-brief.js',
  'pages/api/admin/programme-features.js',
  'pages/api/admin/programme-proposal.js'
];
const W0A_ROUTE_DISCOVERY_COMMAND = 'find pages -type f | sort';
const W0A_API_ROUTE_DISCOVERY_COMMAND = 'find pages/api -type f | sort';
const W0A_GENERAL_AUDIT_RG_COMMAND = 'rg -n "fetch\\(|axios|got\\(|undici|openai|anthropic|model|LLM|gpt-|Responses|PM_SUPABASE|precedent-machine|deal-terms|edgar|process\\.env|SUPABASE|postgres|new Client\\(|createClient\\(" lib pages scripts package.json next.config.* pnpm-lock.yaml';
const W0A_ADMIN_GATE_RG_COMMAND = 'rg -n "NODE_ENV !== \'development\'|loopback_only|assertExactRequestOrigin|isLoopbackAddress|requireTrustedFetchMetadata" pages/admin pages/api/admin lib/admin';
const W0A_GIT_RECOVERY_COMMAND = 'git for-each-ref --format=\'%(refname) %(objectname)\' refs/remotes/trash-recovery refs/archive/trash-unreachable';
const PROGRAMME_PLAN_LOCK_PATH = 'docs/reports/programme-plan-lock.json';

const PM_HANDOFF_ROW_RULES = {
  'DA-C1': { external_ref: 'Precedent Machine A-0004', message_id: 'A-0004', classification: 'contract_delivery' },
  'DA-C2': { external_ref: 'Precedent Machine A-0006', message_id: 'A-0006', classification: 'contract_delivery' },
  'DA-C3': { external_ref: 'Precedent Machine A-0007', message_id: 'A-0007', classification: 'contract_delivery' },
  'DA-A0008': { external_ref: 'Precedent Machine A-0008', message_id: 'A-0008', classification: 'informational_only' }
};

function sourceFilesBelow(directory) {
  if (!fs.existsSync(directory)) return [];
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...sourceFilesBelow(entryPath));
    else if (entry.isFile() && /\.(?:js|jsx|ts|tsx)$/.test(entry.name)) files.push(entryPath);
  }
  return files.sort();
}

function sourceDerivedRoutePaths(rootDir) {
  const pagesRoot = path.join(rootDir, 'pages');
  return sourceFilesBelow(pagesRoot).filter((file) => {
    const relative = path.relative(rootDir, file).split(path.sep).join('/');
    if (relative.startsWith('pages/api/')) return true;
    const source = fs.readFileSync(file, 'utf8');
    return !/^pages\/(?:_app|_document)\./.test(relative) && /\bexport\s+default\b/.test(source);
  }).map((file) => path.relative(rootDir, file).split(path.sep).join('/')).sort();
}

function routePathFromSource(sourcePath) {
  let routePath = sourcePath.replace(/^pages/, '').replace(/\.(?:js|jsx|ts|tsx)$/, '');
  routePath = routePath.replace(/\/index$/, '') || '/';
  return routePath;
}

function gitRefs(rootDir, prefixes) {
  const output = childProcess.execFileSync(
    'git',
    ['for-each-ref', '--format=%(refname)\t%(objectname)', ...prefixes],
    { cwd: rootDir, encoding: 'utf8' }
  );
  return output.trim().split('\n').filter(Boolean).map((line) => {
    const [ref, objectId] = line.split('\t');
    return { ref, objectId };
  }).filter((row) => !row.ref.endsWith('/HEAD'));
}

function gitTrackedDiffPorcelain(rootDir, scopes) {
  return childProcess.execFileSync(
    'git',
    ['diff', '--name-only', 'HEAD', '--', ...scopes],
    { cwd: rootDir, encoding: 'utf8' }
  ).trim().split('\n').filter(Boolean);
}

function gitUntrackedPorcelain(rootDir, scopes) {
  return childProcess.execFileSync(
    'git',
    ['ls-files', '--others', '--exclude-standard', '--', ...scopes],
    { cwd: rootDir, encoding: 'utf8' }
  ).trim().split('\n').filter(Boolean);
}

function gitFilesAtCommit(rootDir, commit, prefixes) {
  const output = childProcess.execFileSync(
    'git',
    ['ls-tree', '-r', '--name-only', commit, '--', ...prefixes],
    { cwd: rootDir, encoding: 'utf8' }
  );
  return output.trim().split('\n').filter(Boolean);
}

function gitFileBytesAtCommit(rootDir, commit, filePath) {
  return childProcess.execFileSync(
    'git',
    ['show', `${commit}:${filePath}`],
    { cwd: rootDir }
  );
}

function gitIsAncestor(rootDir, ancestor, descendant) {
  try {
    childProcess.execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], { cwd: rootDir, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function sourceDerivedRoutePathsAtCommit(rootDir, commit) {
  return gitFilesAtCommit(rootDir, commit, ['pages']).filter((relative) => {
    if (!/\.(?:js|jsx|ts|tsx)$/.test(relative)) return false;
    if (relative.startsWith('pages/api/')) return true;
    if (/^pages\/(?:_app|_document)\./.test(relative)) return false;
    return /\bexport\s+default\b/.test(gitFileBytesAtCommit(rootDir, commit, relative).toString('utf8'));
  }).sort();
}

function routeSurfaceKindAtCommit(rootDir, commit, sourcePath) {
  if (sourcePath.startsWith('pages/api/')) return 'api';
  const source = gitFileBytesAtCommit(rootDir, commit, sourcePath).toString('utf8');
  return /\b(?:getServerSideProps|getInitialProps)\b/.test(source) ? 'server_rendered_page' : 'product_page';
}

function assertPathAllowedUnderPrefixes(value, prefixes, label) {
  assert(typeof value === 'string' && value.length > 0, `${label} lacks a path`);
  assert(prefixes.some((prefix) => value === prefix || value.startsWith(`${prefix}/`)), `${label} ${value} is outside the allowed attestation paths`);
}

function validateW0AEvidence(rootDir, roadmap) {
  const byId = new Map(roadmap.workstreams.map((row) => [row.id, row]));
  const w0 = byId.get('W0');
  const w0a = byId.get('W0A');
  const w0p = byId.get('W0P');
  const w1 = byId.get('W1');
  const w14 = w1?.children?.find((row) => row.id === 'W1-4');
  const m0 = roadmap.milestones.find((row) => row.id === 'M0');
  const w2 = byId.get('W2');

  assert(w0?.name === 'Baseline repository recovery' && w0.status === 'complete', 'W0 must remain completed repository recovery only');
  assert(w0a, 'ROADMAP lacks W0A baseline audit closeout');
  assert(w0p, 'ROADMAP lacks W0P PM handoff receipt verification');
  assert(equalSets(w0a.start_after, ['W0']) && w0a.completion_requires.length === 0, 'W0A must start after W0 only');
  if (w0a.status !== 'not_started') {
    assert(w0a.brief_review_state === 'checked', 'W0A brief must be checked before execution');
  }
  assert(equalSets(w0p.start_after, ['W0']) && w0p.completion_requires.length === 0, 'W0P must start after W0 only');
  assert(w14 && equalSets(w14.completion_requires, ['W0A']), 'W1-4 must require W0A before close');
  assert(w2 && equalSets(w2.completion_requires, ['DA-C3', 'W0A']), 'W2 must require DA-C3 and W0A before close');
  assert(m0, 'ROADMAP lacks M0');
  assert(equalSets(m0.depends_on, ['W0']), 'M0 foundation-ready milestone must depend on W0 only');
  assert(m0.decision_requires.length === 0, 'M0 foundation-ready milestone must not require Ben or product decisions');
  assert(
    m0.build_and_integration_days?.min === 0 && m0.build_and_integration_days?.max === 0,
    'M0 foundation-ready milestone must not add remaining execution days after the current audit pass'
  );
  assert(!m0.adversarial_repair_from, 'M0 foundation-ready milestone must not cite future W2R as its audit source');
  assert(
    m0.estimate_basis.includes('current adversarial pass')
      && m0.estimate_basis.includes('does not wait for W0A, W0P, W1, W2, W2B, W2I or W2R execution days'),
    'M0 estimate basis must describe the audit-pass lock and exclude first-wave execution days'
  );

  if (w0a.status !== 'complete') return;
  for (const evidencePath of Object.values(W0A_EVIDENCE_PATHS)) {
    const fullPath = path.join(rootDir, evidencePath);
    assert(fs.existsSync(fullPath), `W0A cannot complete without ${evidencePath}`);
    assert(!fs.lstatSync(fullPath).isSymbolicLink(), `W0A evidence ${evidencePath} must not be a symlink`);
  }

  const routeBytes = fs.readFileSync(path.join(rootDir, W0A_EVIDENCE_PATHS.routes));
  const routeInventory = JSON.parse(routeBytes.toString('utf8'));
  assertExactObjectKeys(routeInventory, ['schema_version', 'audit_commit', 'routes'], 'W0A route inventory');
  assert(routeInventory.schema_version === 1 && hasExactBaseCommit(routeInventory.audit_commit), 'W0A route inventory has invalid identity');
  const repositoryHead = childProcess.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: rootDir, encoding: 'utf8' }).trim();
  assert(routeInventory.audit_commit !== repositoryHead, 'W0A route inventory audit_commit must be the prior audited source commit, not the attestation HEAD');
  assert(Array.isArray(routeInventory.routes), 'W0A route inventory routes must be an array');
  const routeRowsByPath = new Map();
  const routeRowsBySource = new Map();
  const validOwnerIds = new Set(flattenTaskRows(roadmap).map((row) => row.id));
  const routeSources = routeInventory.routes.map((row, index) => {
    assertExactObjectKeys(row, ['source_path', 'route_path', 'surface_kind', 'classification', 'auth_policy', 'allowed_methods', 'cors_policy', 'request_size_limit', 'rate_limit_policy', 'cache_policy', 'data_sensitivity', 'bounded_serving', 'service_role_access', 'owner_workstream', 'production_disabled', 'loopback_gate', 'same_origin_gate'], `W0A route ${index}`);
    assert(['api', 'server_rendered_page', 'product_page'].includes(row.surface_kind), `W0A route ${index} has invalid surface kind`);
    assert(['guarded', 'production_disabled', 'public_allowlist', 'gap_mapped'].includes(row.classification), `W0A route ${index} has invalid classification`);
    assert(typeof row.route_path === 'string' && row.route_path.length > 0, `W0A route ${index} lacks route path`);
    assert(row.route_path === routePathFromSource(row.source_path), `W0A route ${index} has a route path that differs from its source`);
    assert(row.surface_kind === routeSurfaceKindAtCommit(rootDir, routeInventory.audit_commit, row.source_path), `W0A route ${index} has a surface kind that differs from the audited commit`);
    for (const field of ['auth_policy', 'cors_policy', 'request_size_limit', 'rate_limit_policy', 'cache_policy', 'data_sensitivity']) {
      assert(typeof row[field] === 'string' && row[field].length > 0, `W0A route ${index} lacks ${field}`);
    }
    assert(Array.isArray(row.allowed_methods) && row.allowed_methods.length > 0 && row.allowed_methods.every((method) => typeof method === 'string' && method.length > 0), `W0A route ${index} lacks allowed methods`);
    assert(typeof row.bounded_serving === 'boolean', `W0A route ${index} lacks bounded-serving result`);
    assert(typeof row.service_role_access === 'boolean', `W0A route ${index} lacks service-role result`);
    assert(typeof row.production_disabled === 'boolean', `W0A route ${index} lacks production_disabled`);
    assert(typeof row.loopback_gate === 'boolean', `W0A route ${index} lacks loopback_gate`);
    assert(typeof row.same_origin_gate === 'boolean', `W0A route ${index} lacks same_origin_gate`);
    assert(validOwnerIds.has(row.owner_workstream), `W0A route ${index} names missing owner ${row.owner_workstream}`);
    assert(!routeRowsByPath.has(row.route_path), `W0A route inventory duplicates route ${row.route_path}`);
    routeRowsByPath.set(row.route_path, row);
    assert(!routeRowsBySource.has(row.source_path), `W0A route inventory duplicates source ${row.source_path}`);
    routeRowsBySource.set(row.source_path, row);
    return row.source_path;
  });
  assert(new Set(routeSources).size === routeSources.length, 'W0A route inventory has duplicate source paths');
  assert(equalSets(routeSources, sourceDerivedRoutePathsAtCommit(rootDir, routeInventory.audit_commit)), 'W0A route inventory differs from the source-derived route set at the audited commit');
  for (const legacyPath of ['/', '/canon', '/deals/[dealId]', '/deals/[dealId]/background', '/draft-background']) {
    const row = routeRowsByPath.get(legacyPath);
    assert(row, `W0A route inventory lacks legacy route ${legacyPath}`);
    assert(row.owner_workstream.startsWith('W3C'), `W0A legacy route ${legacyPath} lacks a W3C guard-or-retire owner`);
    assert(['guarded', 'production_disabled', 'gap_mapped'].includes(row.classification), `W0A legacy route ${legacyPath} is not guarded, disabled or mapped for repair`);
  }
  for (const adminSource of W0A_ADMIN_ROUTE_SOURCES) {
    const row = routeRowsBySource.get(adminSource);
    assert(row?.classification === 'production_disabled', `W0A development-only route ${adminSource} must be production-disabled`);
    assert(row.production_disabled === true, `W0A development-only route ${adminSource} must record production_disabled=true`);
    assert(row.loopback_gate === true, `W0A development-only route ${adminSource} must record loopback_gate=true`);
    assert(row.same_origin_gate === true, `W0A development-only route ${adminSource} must record same_origin_gate=true`);
  }
  const cron = routeRowsByPath.get('/api/cron/retry-pm-misses');
  assert(cron?.owner_workstream.startsWith('W3C'), 'W0A retry cron lacks a W3C hardening owner');
  const cronSource = fs.readFileSync(path.join(rootDir, 'pages/api/cron/retry-pm-misses.js'), 'utf8');
  const cronHasMethodGate = /req\.method/.test(cronSource);
  if (cronHasMethodGate) {
    assert(!cron.allowed_methods.includes('ANY'), 'W0A retry cron keeps an unrestricted method after a method gate exists');
  } else {
    assert(cron.classification === 'gap_mapped' && cron.allowed_methods.includes('ANY'), 'W0A retry cron must record its missing method gate as a mapped gap');
  }

  const recoveryBytes = fs.readFileSync(path.join(rootDir, W0A_EVIDENCE_PATHS.recovery));
  const recovery = JSON.parse(recoveryBytes.toString('utf8'));
  assertExactObjectKeys(recovery, ['schema_version', 'audit_commit', 'branches', 'archive_objects'], 'W0A Git recovery manifest');
  assert(recovery.schema_version === 1 && recovery.audit_commit === routeInventory.audit_commit, 'W0A recovery manifest has stale audit identity');
  assert(Array.isArray(recovery.branches) && recovery.branches.length > 0, 'W0A recovery manifest lacks branches');
  assert(Array.isArray(recovery.archive_objects) && recovery.archive_objects.length > 0, 'W0A recovery manifest lacks archive objects');
  for (const [label, rows] of [['branch', recovery.branches], ['archive object', recovery.archive_objects]]) {
    const identities = new Set();
    rows.forEach((row, index) => {
      assert(row && typeof row === 'object' && hasExactBaseCommit(row.object_id), `W0A ${label} ${index} lacks an exact object ID`);
      const identity = label === 'branch' ? row.source_ref : row.archive_ref;
      assert(typeof identity === 'string' && identity.length > 0, `W0A ${label} ${index} lacks its ref identity`);
      assert(!identities.has(identity), `W0A recovery manifest duplicates ${identity}`);
      identities.add(identity);
      assert(typeof row.disposition === 'string' && row.disposition.length > 0, `W0A ${label} ${index} lacks disposition`);
      assert(typeof row.evidence === 'string' && row.evidence.length > 0, `W0A ${label} ${index} lacks evidence`);
    });
  }
  const currentBranches = gitRefs(rootDir, ['refs/heads', 'refs/remotes']);
  const currentArchives = gitRefs(rootDir, ['refs/archive/trash-unreachable']);
  const currentBranchMap = new Map(currentBranches.map((row) => [row.ref, row.objectId]));
  for (const row of recovery.branches) {
    assert(currentBranchMap.has(row.source_ref), `W0A source branch manifest lacks current ref ${row.source_ref}`);
    assert(gitIsAncestor(rootDir, row.object_id, currentBranchMap.get(row.source_ref)), `W0A source branch manifest value for ${row.source_ref} is stale`);
  }
  assertExactDerivedCountMap(
    Object.fromEntries(recovery.archive_objects.map((row) => [row.archive_ref, row.object_id])),
    Object.fromEntries(currentArchives.map((row) => [row.ref, row.objectId])),
    'W0A archive object manifest'
  );
  const seamBytes = fs.readFileSync(path.join(rootDir, W0A_EVIDENCE_PATHS.seams));
  const seamInventory = JSON.parse(seamBytes.toString('utf8'));
  assertExactObjectKeys(seamInventory, ['schema_version', 'audit_commit', 'seams', 'completeness'], 'W0A seam inventory');
  assert(seamInventory.schema_version === 1 && seamInventory.audit_commit === routeInventory.audit_commit, 'W0A seam inventory has stale audit identity');
  assert(Array.isArray(seamInventory.seams) && seamInventory.seams.length > 0, 'W0A seam inventory must contain seams');
  assertExactObjectKeys(seamInventory.completeness, ['routes', 'model_or_network', 'pm_coupling', 'raw_database_access', 'dependency_state', 'corpus_wide_in_memory_serving', 'git_trash_recovery'], 'W0A seam completeness');
  Object.entries(seamInventory.completeness).forEach(([key, value]) => {
    assert(typeof value === 'boolean', `W0A seam completeness ${key} must be boolean`);
    assert(value === true, `W0A seam completeness ${key} must be true`);
  });
  const seamFindingIds = new Set();
  const seamKeys = new Set();
  let routeSeamCount = 0;
  for (const [index, seam] of seamInventory.seams.entries()) {
    assertExactObjectKeys(seam, ['source_path', 'seam_type', 'disposition', 'finding_id', 'source_complete'], `W0A seam ${index}`);
    assert(typeof seam.source_path === 'string' && seam.source_path.length > 0, `W0A seam ${index} lacks source_path`);
    assert(['route', ...W0A_REQUIRED_FINDING_AXES].includes(seam.seam_type), `W0A seam ${index} has invalid seam_type ${seam.seam_type}`);
    assert(['closed', 'mapped'].includes(seam.disposition), `W0A seam ${index} has invalid disposition ${seam.disposition}`);
    assert(typeof seam.source_complete === 'boolean', `W0A seam ${index} lacks source_complete`);
    assert(seam.source_complete === true, `W0A seam ${index} must set source_complete=true`);
    const seamKey = `${seam.seam_type}:${seam.source_path}`;
    assert(!seamKeys.has(seamKey), `W0A seam inventory duplicates ${seamKey}`);
    seamKeys.add(seamKey);
    if (seam.seam_type === 'route') {
      routeSeamCount += 1;
      assert(routeRowsByPath.has(routePathFromSource(seam.source_path)), `W0A seam ${index} route source is not in the audited route inventory`);
    }
    if (seam.disposition === 'mapped') {
      assert(typeof seam.finding_id === 'string' && seam.finding_id.length > 0, `W0A seam ${index} mapped seam lacks finding_id`);
      seamFindingIds.add(seam.finding_id);
    } else {
      assert(seam.finding_id === null, `W0A seam ${index} closed seam must use null finding_id`);
    }
  }
  assert(routeSeamCount === routeInventory.routes.length, 'W0A seam inventory must cover every audited route exactly once');
  const closeout = readJson(path.join(rootDir, W0A_EVIDENCE_PATHS.closeout));
  assertExactObjectKeys(closeout, ['schema_version', 'kind', 'baseline_commit', 'audit_commit', 'workspace_state', 'workspace_snapshot', 'route_inventory', 'seam_inventory', 'git_recovery_manifest', 'command_evidence', 'findings', 'pm_boundary'], 'W0A closeout');
  assert(closeout.schema_version === 1 && closeout.kind === 'w0a_baseline_code_and_recovery_audit_closeout', 'W0A closeout has invalid contract identity');
  assert(closeout.baseline_commit === w0.base_commit && closeout.audit_commit === routeInventory.audit_commit, 'W0A closeout has stale commit binding');
  assert(closeout.workspace_state === 'clean', 'W0A closeout must bind one clean committed audited head');
  assertExactObjectKeys(closeout.workspace_snapshot, ['status_command', 'porcelain'], 'W0A workspace_snapshot');
  assert(closeout.workspace_snapshot.status_command === W0A_WORKSPACE_STATUS_COMMAND, 'W0A workspace_snapshot must bind the exact whole-repository git status command');
  assert(closeout.workspace_snapshot.porcelain === '', 'W0A workspace_snapshot must record an empty whole-repository porcelain result');
  const workspacePorcelain = childProcess.execFileSync(
    'git',
    ['status', '--porcelain=v1', '--untracked-files=all'],
    { cwd: rootDir, encoding: 'utf8' }
  );
  assert(workspacePorcelain === '', 'W0A current worktree must have an empty whole-repository git status porcelain');
  const attestationDiff = childProcess.execFileSync(
    'git',
    ['diff', '--name-only', `${closeout.audit_commit}..${repositoryHead}`],
    { cwd: rootDir, encoding: 'utf8' }
  ).trim().split('\n').filter(Boolean);
  assert(attestationDiff.length > 0, 'W0A attestation diff must contain the evidence and guide outputs');
  for (const changedPath of attestationDiff) {
    assertPathAllowedUnderPrefixes(changedPath, W0A_ALLOWED_ATTESTATION_PATHS, 'W0A attestation diff path');
  }
  assertSameArtifactReference(closeout.route_inventory, { path: W0A_EVIDENCE_PATHS.routes, digest: sha256Digest(routeBytes) }, 'W0A closeout route inventory');
  assertSameArtifactReference(closeout.seam_inventory, { path: W0A_EVIDENCE_PATHS.seams, digest: sha256Digest(seamBytes) }, 'W0A closeout seam inventory');
  assertSameArtifactReference(closeout.git_recovery_manifest, { path: W0A_EVIDENCE_PATHS.recovery, digest: sha256Digest(recoveryBytes) }, 'W0A closeout recovery manifest');
  const expectedCommands = [
    'git rev-parse HEAD',
    'git status --porcelain=v1 --untracked-files=all',
    'git diff --name-only',
    'git diff --cached --name-only',
    'find pages -type f | sort',
    'find pages/api -type f | sort',
    'rg -n "fetch\\(|axios|got\\(|undici|openai|anthropic|model|LLM|gpt-|Responses|PM_SUPABASE|precedent-machine|deal-terms|edgar|process\\.env|SUPABASE|postgres|new Client\\(|createClient\\(" lib pages scripts package.json next.config.* pnpm-lock.yaml',
    'rg -n "NODE_ENV !== \'development\'|loopback_only|assertExactRequestOrigin|isLoopbackAddress|requireTrustedFetchMetadata" pages/admin pages/api/admin lib/admin',
    'git for-each-ref --format=\'%(refname) %(objectname)\' refs/remotes/trash-recovery refs/archive/trash-unreachable',
    'pnpm audit --prod --json',
    'pnpm why next @supabase/supabase-js',
    'node -p "const p=require(\'./package.json\'); JSON.stringify({dependencies:p.dependencies,devDependencies:p.devDependencies},null,2)"'
  ];
  assert(Array.isArray(closeout.command_evidence) && closeout.command_evidence.length === expectedCommands.length, 'W0A closeout must contain the full audit command set');
  assert(equalSets(closeout.command_evidence.map((row) => row.command), expectedCommands), 'W0A closeout command set is incomplete');
  const commandOutputs = new Map();
  for (const [index, row] of closeout.command_evidence.entries()) {
    assertExactObjectKeys(row, ['command', 'commit', 'ran_at', 'exit_code', 'environment_policy', 'output'], `W0A command ${index}`);
    assert(row.commit === closeout.audit_commit && row.exit_code === 0, `W0A command ${index} is stale or failed`);
    assertDateTime(row.ran_at, `W0A command ${index} ran_at`);
    assert(typeof row.environment_policy === 'string' && row.environment_policy.length > 0, `W0A command ${index} lacks environment policy`);
    const output = readReferencedJsonArtifact(rootDir, row.output, `W0A command ${index} output`);
    assertExactObjectKeys(output.value, ['command', 'audit_commit', 'exit_code', 'stdout', 'stderr'], `W0A command ${index} output payload`);
    assert(output.value.command === row.command, `W0A command ${index} output records the wrong command`);
    assert(output.value.audit_commit === closeout.audit_commit, `W0A command ${index} output records the wrong audit commit`);
    assert(output.value.exit_code === row.exit_code, `W0A command ${index} output records the wrong exit code`);
    commandOutputs.set(row.command, output.value);
  }
  const routeDiscoveryOutput = commandOutputs.get(W0A_ROUTE_DISCOVERY_COMMAND);
  const apiRouteOutput = commandOutputs.get(W0A_API_ROUTE_DISCOVERY_COMMAND);
  const generalRgOutput = commandOutputs.get(W0A_GENERAL_AUDIT_RG_COMMAND);
  const adminGateRgOutput = commandOutputs.get(W0A_ADMIN_GATE_RG_COMMAND);
  const gitRecoveryOutput = commandOutputs.get(W0A_GIT_RECOVERY_COMMAND);
  assert(routeDiscoveryOutput && apiRouteOutput && generalRgOutput && adminGateRgOutput && gitRecoveryOutput, 'W0A closeout command evidence lacks a required audit output payload');
  for (const sourcePath of routeSources) {
    if (sourcePath.startsWith('pages/api/')) assertTextContains(apiRouteOutput.stdout, sourcePath, `W0A API route discovery output for ${sourcePath}`);
    assertTextContains(routeDiscoveryOutput.stdout, sourcePath, `W0A route discovery output for ${sourcePath}`);
  }
  for (const adminSource of W0A_ADMIN_ROUTE_SOURCES) {
    assertTextContains(adminGateRgOutput.stdout, adminSource, `W0A admin gate output for ${adminSource}`);
  }
  const seamEvidenceChecks = {
    model_or_network: () => assertTextContains(generalRgOutput.stdout, 'lib/openai.js', 'W0A model/network audit output'),
    pm_coupling: () => assertTextContains(generalRgOutput.stdout, 'pages/api/cron/retry-pm-misses.js', 'W0A PM coupling audit output'),
    raw_database_access: () => assertTextContains(generalRgOutput.stdout, 'lib/pg.js', 'W0A raw database audit output'),
    dependency_state: () => assertTextContains(commandOutputs.get('node -p "const p=require(\'./package.json\'); JSON.stringify({dependencies:p.dependencies,devDependencies:p.devDependencies},null,2)"').command, './package.json', 'W0A dependency-state package command'),
    corpus_wide_in_memory_serving: () => assertTextContains(generalRgOutput.stdout, 'pages/storylines/deals/[dealId].js', 'W0A corpus-wide serving audit output'),
    git_trash_recovery: () => assertTextContains(gitRecoveryOutput.stdout, 'refs/archive/trash-unreachable', 'W0A Git recovery audit output')
  };
  for (const seam of seamInventory.seams) {
    if (seam.seam_type !== 'route') seamEvidenceChecks[seam.seam_type]();
  }
  assert(Array.isArray(closeout.findings) && closeout.findings.length > 0, 'W0A closeout lacks finding dispositions');
  const milestoneIds = new Set((roadmap.milestones || []).map((row) => row.id));
  const expectedGapRoutes = routeInventory.routes
    .filter((row) => row.classification === 'gap_mapped')
    .map((row) => row.route_path)
    .sort();
  const seenRequiredAxes = new Set();
  const seenGapRoutes = new Set();
  for (const [index, finding] of closeout.findings.entries()) {
    assertExactObjectKeys(finding, ['id', 'axis', 'route_path', 'severity', 'state', 'owner_workstream', 'blocking_gate', 'bounded_effect', 'evidence'], `W0A finding ${index}`);
    assert(['critical', 'high', 'medium', 'low'].includes(finding.severity), `W0A finding ${index} has invalid severity`);
    assert(['closed', 'mapped'].includes(finding.state), `W0A finding ${index} is not closed or mapped`);
    assert(validOwnerIds.has(finding.owner_workstream), `W0A finding ${index} owner ${finding.owner_workstream} is not a real task ID`);
    assert(milestoneIds.has(finding.blocking_gate), `W0A finding ${index} blocking_gate ${finding.blocking_gate} is not a real milestone ID`);
    assert(typeof finding.bounded_effect === 'string' && finding.bounded_effect.length > 0, `W0A finding ${index} lacks bounded effect`);
    readReferencedArtifact(rootDir, finding.evidence, `W0A finding ${index} evidence`);
    assert(seamFindingIds.has(finding.id) || finding.state === 'closed', `W0A finding ${index} is not referenced by any mapped seam`);
    if (finding.axis === 'gap_mapped_route') {
      assert(typeof finding.route_path === 'string' && finding.route_path.length > 0, `W0A finding ${index} gap_mapped_route lacks route_path`);
      assert(expectedGapRoutes.includes(finding.route_path), `W0A finding ${index} route_path ${finding.route_path} is not a mapped route`);
      assert(!seenGapRoutes.has(finding.route_path), `W0A finding ${index} duplicates mapped route ${finding.route_path}`);
      seenGapRoutes.add(finding.route_path);
    } else {
      assert(W0A_REQUIRED_FINDING_AXES.includes(finding.axis), `W0A finding ${index} has invalid axis ${finding.axis}`);
      assert(finding.route_path === null, `W0A finding ${index} non-route axis must use null route_path`);
      assert(!seenRequiredAxes.has(finding.axis), `W0A finding ${index} duplicates axis ${finding.axis}`);
      seenRequiredAxes.add(finding.axis);
    }
  }
  assert(equalSets([...seenRequiredAxes], W0A_REQUIRED_FINDING_AXES), 'W0A findings must cover each mandatory audit axis exactly once');
  assert(equalSets([...seenGapRoutes].sort(), expectedGapRoutes), 'W0A findings must cover each gap_mapped route exactly once');
  assertExactObjectKeys(closeout.pm_boundary, ['design_learning_pin', 'contract_sources', 'internal_dependency_allowed', 'code_reuse_requires_approved_licence_cleared_brief'], 'W0A PM boundary');
  assert(closeout.pm_boundary.design_learning_pin === '99d9e952e039b2853320a5faafd1ee710945c41d', 'W0A PM design-learning pin is wrong');
  assert(equalSets(closeout.pm_boundary.contract_sources, ['PROTOCOL.md', 'PINS.md', 'numbered A records']), 'W0A PM contract sources are not exact');
  assert(closeout.pm_boundary.internal_dependency_allowed === false, 'W0A PM boundary permits an internal dependency');
  assert(closeout.pm_boundary.code_reuse_requires_approved_licence_cleared_brief === true, 'W0A PM code reuse lacks the future approval and licence gate');
}

function validateChildRows(workstream, statuses, briefStates, workstreamIds, decisionIds) {
  if (!Array.isArray(workstream.children) || !workstream.children.length) return;
  assert(workstream.children.length >= 2, `${workstream.id} parent with children must have at least two children`);
  uniqueIds(workstream.children, `${workstream.id} children`);
  assert(workstream.branch === null, `${workstream.id} parent with children cannot keep a branch`);
  assert(workstream.base_commit === null, `${workstream.id} parent with children cannot keep a base commit`);
  assert(workstream.owner === null, `${workstream.id} parent with children cannot keep an owner`);

  const childIds = new Set(workstream.children.map((child) => child.id));
  const childGraph = [];

  for (const child of workstream.children) {
    assert(statuses.has(child.status), `${workstream.id}/${child.id} has invalid status ${child.status}`);
    assert(briefStates.has(child.brief_review_state), `${workstream.id}/${child.id} has invalid brief review state`);
    assert(validDay(child.min_days) && validDay(child.max_days), `${workstream.id}/${child.id} has invalid day fields`);
    if (child.min_days !== null && child.max_days !== null) {
      assert(child.min_days <= child.max_days, `${workstream.id}/${child.id} has reversed day range`);
    }
    for (const field of ['start_after', 'completion_requires']) {
      assert(Array.isArray(child[field]), `${workstream.id}/${child.id} must have ${field}`);
      assert(new Set(child[field]).size === child[field].length, `${workstream.id}/${child.id} has duplicate ${field}`);
      for (const dependency of child[field]) {
        assert(dependency !== child.id, `${workstream.id}/${child.id} depends on itself`);
        assert(workstreamIds.has(dependency) || workstream.children.some((item) => item.id === dependency), `${workstream.id}/${child.id} names missing dependency ${dependency}`);
      }
    }
    assert(Array.isArray(child.decision_requires), `${workstream.id}/${child.id} must have decision_requires`);
    assert(new Set(child.decision_requires).size === child.decision_requires.length, `${workstream.id}/${child.id} has duplicate decision_requires`);
    for (const decision of child.decision_requires) {
      assert(decisionIds.has(decision), `${workstream.id}/${child.id} names missing decision ${decision}`);
    }
    childGraph.push({
      id: child.id,
      start_after: child.start_after.filter((dependency) => childIds.has(dependency)),
      completion_requires: child.completion_requires.filter((dependency) => childIds.has(dependency))
    });
    assertLeafLifecycle(child, `${workstream.id}/${child.id}`);
    if (child.brief_path !== null) {
      assert(child.brief_path === `docs/workstreams/${child.id}.json`, `${workstream.id}/${child.id} has invalid brief path`);
    }
    if (child.brief_review_state !== 'not_drafted') {
      assert(child.brief_path === `docs/workstreams/${child.id}.json`, `${workstream.id}/${child.id} ${child.brief_review_state} child lacks its brief path`);
    }
  }

  assertAcyclic(childGraph, ['start_after', 'completion_requires'], `${workstream.id} children`);
  if (workstream.min_days !== null && workstream.max_days !== null) {
    const minimum = childCriticalPath(workstream, 'min_days');
    const maximum = childCriticalPath(workstream, 'max_days');
    assert(workstream.min_days === minimum && workstream.max_days === maximum, `${workstream.id} parent range ${workstream.min_days}-${workstream.max_days} differs from child critical path ${minimum}-${maximum}`);
  }
}

function assertSafeRelativePath(value, label) {
  assert(typeof value === 'string' && value.length > 0, `${label} must be a non-empty relative path`);
  assert(!path.isAbsolute(value), `${label} must be relative to the repository`);
  assert(!value.includes('\\'), `${label} must use forward slashes`);
  const normalized = path.posix.normalize(value);
  assert(normalized === value && normalized !== '.' && normalized !== '..' && !normalized.startsWith('../'), `${label} escapes or is not a normal repository path`);
}

function assertRegularFileInsideRoot(rootDir, relativePath, label) {
  assertSafeRelativePath(relativePath, label);
  const realRoot = fs.realpathSync(rootDir);
  const candidate = path.resolve(realRoot, ...relativePath.split('/'));
  const relative = path.relative(realRoot, candidate);
  assert(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative), `${label} escapes the repository root`);
  let cursor = realRoot;
  for (const component of relative.split(path.sep)) {
    cursor = path.join(cursor, component);
    const stat = fs.lstatSync(cursor);
    assert(!stat.isSymbolicLink(), `${label} must not use a symbolic link`);
  }
  assert(fs.statSync(candidate).isFile(), `${label} must be a regular file`);
  const realCandidate = fs.realpathSync(candidate);
  const realRelative = path.relative(realRoot, realCandidate);
  assert(realRelative && realRelative !== '..' && !realRelative.startsWith(`..${path.sep}`) && !path.isAbsolute(realRelative), `${label} resolves outside the repository root`);
  return candidate;
}

function validateGeneratedChildrenMetadata(workstream) {
  const generated = workstream.generated_children;
  if (!generated) return;
  assert(workstream.work_type === 'internal', `${workstream.id} generated children require an internal parent`);
  assert(Array.isArray(workstream.children) && workstream.children.length > 0, `${workstream.id} generated children require a parent with static reducer children`);
  for (const field of ['plan_path', 'result_root', 'completion_evidence_path']) {
    assertSafeRelativePath(generated[field], `${workstream.id} generated_children.${field}`);
  }
  assert(generated.plan_path.endsWith('.json'), `${workstream.id} generated child plan must be JSON`);
  assert(generated.completion_evidence_path.endsWith('.json'), `${workstream.id} generated child completion evidence must be JSON`);
  assert(generated.plan_path !== generated.completion_evidence_path, `${workstream.id} generated child plan and completion evidence paths must differ`);
  assert(!generated.result_root.endsWith('/'), `${workstream.id} generated child result root must not end with a slash`);
  assert(!generated.plan_path.startsWith(`${generated.result_root}/`), `${workstream.id} generated child plan must be outside the result root`);
  assert(!generated.completion_evidence_path.startsWith(`${generated.result_root}/`), `${workstream.id} generated child completion evidence must be outside the result root`);
  let idPattern;
  try {
    idPattern = new RegExp(generated.id_pattern);
  } catch {
    throw new Error(`${workstream.id} generated child ID pattern is not a valid regular expression`);
  }
  assert(generated.id_pattern.startsWith('^') && generated.id_pattern.endsWith('$'), `${workstream.id} generated child ID pattern must match the complete ID`);
  assert(Array.isArray(generated.terminal_outcomes) && generated.terminal_outcomes.length > 0, `${workstream.id} generated children lack terminal outcomes`);
  assert(Array.isArray(generated.non_terminal_outcomes) && generated.non_terminal_outcomes.length > 0, `${workstream.id} generated children lack non-terminal outcomes`);
  const outcomes = new Set(generated.terminal_outcomes);
  for (const outcome of generated.non_terminal_outcomes) {
    assert(!outcomes.has(outcome), `${workstream.id} generated child outcome ${outcome} is both terminal and non-terminal`);
    outcomes.add(outcome);
  }
  const childById = new Map(workstream.children.map((child) => [child.id, child]));
  assert(childById.has(generated.completion_reducer_child_id), `${workstream.id} generated child reducer ${generated.completion_reducer_child_id} is not a static child`);
  const reducerClosure = new Set();
  const pending = [generated.completion_reducer_child_id];
  while (pending.length) {
    const childId = pending.pop();
    if (reducerClosure.has(childId)) continue;
    reducerClosure.add(childId);
    const child = childById.get(childId);
    for (const dependencyId of [...child.start_after, ...child.completion_requires]) {
      if (childById.has(dependencyId)) pending.push(dependencyId);
    }
  }
  for (const child of workstream.children) {
    assert(reducerClosure.has(child.id), `${workstream.id} generated child reducer ${generated.completion_reducer_child_id} does not close over ${child.id}`);
  }
  return idPattern;
}

function wildcardStringsMayOverlap(first, second) {
  const queue = [[0, 0]];
  const visited = new Set();

  while (queue.length) {
    const [left, right] = queue.shift();
    const key = `${left}:${right}`;
    if (visited.has(key)) continue;
    visited.add(key);
    if (left === first.length && right === second.length) return true;

    const leftToken = first[left];
    const rightToken = second[right];
    if (leftToken === '*') queue.push([left + 1, right]);
    if (rightToken === '*') queue.push([left, right + 1]);
    if (leftToken === undefined || rightToken === undefined) continue;
    if (leftToken === '*' && rightToken !== '*') queue.push([left, right + 1]);
    else if (rightToken === '*' && leftToken !== '*') queue.push([left + 1, right]);
    else if (leftToken !== '*' && rightToken !== '*' && leftToken === rightToken) queue.push([left + 1, right + 1]);
  }

  return false;
}

function ownedPathPatternsMayOverlap(first, second) {
  const leftSegments = first.split('/');
  const rightSegments = second.split('/');
  const queue = [[0, 0]];
  const visited = new Set();

  while (queue.length) {
    const [left, right] = queue.shift();
    const key = `${left}:${right}`;
    if (visited.has(key)) continue;
    visited.add(key);
    if (left === leftSegments.length && right === rightSegments.length) return true;

    const leftSegment = leftSegments[left];
    const rightSegment = rightSegments[right];
    if (leftSegment === '**') queue.push([left + 1, right]);
    if (rightSegment === '**') queue.push([left, right + 1]);
    if (leftSegment === undefined || rightSegment === undefined) continue;
    if (leftSegment === '**' && rightSegment !== '**') queue.push([left, right + 1]);
    else if (rightSegment === '**' && leftSegment !== '**') queue.push([left + 1, right]);
    else if (leftSegment !== '**' && rightSegment !== '**' && wildcardStringsMayOverlap(leftSegment, rightSegment)) queue.push([left + 1, right + 1]);
  }

  return false;
}

function assertNoParallelBriefFileOwnership(roadmap, briefs) {
  const rows = roadmap.workstreams.flatMap((workstream) => [
    workstream,
    ...(workstream.children || []).map((child) => ({ ...child, parent_id: workstream.id }))
  ]);
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const childrenByParent = new Map(roadmap.workstreams.map((workstream) => [
    workstream.id,
    (workstream.children || []).map((child) => child.id)
  ]));

  function startDependencies(id) {
    const row = rowById.get(id);
    if (!row) return [];
    const inherited = row.parent_id ? rowById.get(row.parent_id)?.start_after || [] : [];
    const direct = [...(row.start_after || []), ...inherited];
    return [...new Set(direct.flatMap((dependency) => [dependency, ...(childrenByParent.get(dependency) || [])]))];
  }

  function startsAfter(afterId, beforeId, visited = new Set()) {
    if (visited.has(afterId)) return false;
    visited.add(afterId);
    for (const dependency of startDependencies(afterId)) {
      if (dependency === beforeId || startsAfter(dependency, beforeId, visited)) return true;
    }
    return false;
  }

  for (let left = 0; left < briefs.length; left += 1) {
    for (let right = left + 1; right < briefs.length; right += 1) {
      const first = briefs[left];
      const second = briefs[right];
      if (startsAfter(first.workstream_id, second.workstream_id) || startsAfter(second.workstream_id, first.workstream_id)) continue;
      for (const firstPath of first.files_owned) {
        for (const secondPath of second.files_owned) {
          if (!ownedPathPatternsMayOverlap(firstPath, secondPath)) continue;
        assert(
          false,
          `${first.workstream_id} and ${second.workstream_id} can run in parallel but own overlapping paths ${firstPath} and ${secondPath}`
        );
      }
    }
  }
  }
}

function validateDraftedBriefFiles(rootDir, roadmap, briefSchema) {
  const rows = roadmap.workstreams.flatMap((workstream) => [workstream, ...(workstream.children || [])]);
  const briefs = [];
  const directApprovalPaths = new Set([
    'docs/reports/w1-approval-gate.json',
    'docs/reports/five-deal-gate-approval.json',
    'docs/reports/internal-proof-release-approval.json',
    'docs/reports/w6i-expected-document-rules-approval.json',
    'docs/reports/public-release-approval.json',
    'docs/reports/sale-process-taxonomy-approval.json',
    'docs/reports/proof-corpus-50-approval.json',
    'docs/reports/deal-terms-public-expansion-approval.json',
    'docs/core/PROOF-QUALITY-POLICY.json',
    'docs/core/PUBLIC-PRODUCT-POLICY.json',
    'docs/core/PUBLIC-INCLUSION-POLICY.json'
  ]);
  for (const row of rows) {
    if (!['drafted', 'checked', 'changes_requested'].includes(row.brief_review_state)) continue;
    const expectedPath = `docs/workstreams/${row.id}.json`;
    assert(row.brief_path === expectedPath, `${row.id} ${row.brief_review_state} brief has invalid path`);
    const absolutePath = path.join(rootDir, expectedPath);
    assert(fs.existsSync(absolutePath), `${row.id} ${row.brief_review_state} brief file is missing`);
    const brief = readJson(absolutePath);
    validateWithSchema(briefSchema, brief, expectedPath);
    assert(brief.workstream_id === row.id, `${expectedPath} identifies ${brief.workstream_id}, not ${row.id}`);
    assert(brief.review_state === row.brief_review_state, `${expectedPath} review state differs from ROADMAP`);
    for (const field of ['start_after', 'completion_requires', 'decision_requires']) {
      assert(equalSets(brief[field] || [], row[field] || []), `${expectedPath} ${field} differs from ROADMAP`);
    }
    const ownedPaths = new Set(brief.files_owned || []);
    for (const readOnlyPath of brief.files_read_only || []) {
      assert(!ownedPaths.has(readOnlyPath), `${expectedPath} lists ${readOnlyPath} in both files_owned and files_read_only`);
    }
    if (!Array.isArray(row.children) || row.children.length === 0) {
      for (const ownedPath of brief.files_owned || []) {
        assert(!directApprovalPaths.has(ownedPath), `${row.id} execution leaf owns direct Ben approval file ${ownedPath}`);
      }
      briefs.push(brief);
    }
  }
  assertNoParallelBriefFileOwnership(roadmap, briefs);
}

function validateExecutableBriefReturnContracts(rootDir, roadmap) {
  for (const row of flattenTaskRows(roadmap)) {
    if (!row.brief_path) continue;
    if (!(row.brief_review_state === 'checked' || row.status === 'in_progress')) continue;
    const brief = readJson(path.join(rootDir, row.brief_path));
    const contract = brief.return_contract || '';
    assert(/branch name|pushed branch/i.test(contract), `${row.id} checked or active brief return_contract must name the branch`);
    assert(/head commit SHA|head SHA|head commit/i.test(contract), `${row.id} checked or active brief return_contract must name the exact head commit SHA`);
    assert(/acceptance command/i.test(contract) && /pass or fail/i.test(contract), `${row.id} checked or active brief return_contract must report each acceptance command result`);
    assert(/remaining/i.test(contract) && /risk|blocker/i.test(contract), `${row.id} checked or active brief return_contract must report remaining risks or blockers`);
    assert(/exact blocker|legal question/i.test(contract), `${row.id} checked or active brief return_contract must limit escalation to one exact blocker or legal question`);
  }
}

function flattenTaskRows(roadmap) {
  return roadmap.workstreams.flatMap((workstream) => [
    { ...workstream, parent_id: null },
    ...(workstream.children || []).map((child) => ({ ...child, parent_id: workstream.id }))
  ]);
}

function allTaskDependenciesComplete(row, taskById) {
  return [...(row.start_after || []), ...(row.completion_requires || [])]
    .every((id) => taskById.get(id)?.status === 'complete');
}

function allDecisionsApproved(row, decisionById) {
  return (row.decision_requires || []).every((id) => decisionById.get(id)?.status === 'approved');
}

function validateParentRollup(workstream, taskById, decisionById) {
  if (!workstream.children?.length) return;
  const children = workstream.children;
  const allComplete = children.every((child) => child.status === 'complete');
  const anyInProgress = children.some((child) => child.status === 'in_progress');
  const anyBlocked = children.some((child) => child.status === 'blocked');
  const anyComplete = children.some((child) => child.status === 'complete');
  const closureReady = allTaskDependenciesComplete(workstream, taskById) && allDecisionsApproved(workstream, decisionById);

  if (allComplete) {
    const expected = closureReady ? 'complete' : 'blocked';
    assert(workstream.status === expected, `${workstream.id} parent status must be ${expected} after all children complete`);
    return;
  }
  if (anyInProgress) {
    assert(workstream.status === 'in_progress', `${workstream.id} parent must be in_progress while a child is in progress`);
    return;
  }
  if (anyBlocked) {
    assert(workstream.status === 'blocked', `${workstream.id} parent must be blocked while a child is blocked and none is active`);
    return;
  }
  if (anyComplete) {
    assert(['in_progress', 'blocked'].includes(workstream.status), `${workstream.id} parent with partial child completion must be in_progress or blocked`);
    return;
  }
  assert(['not_started', 'blocked'].includes(workstream.status), `${workstream.id} parent with unstarted children must be not_started or blocked`);
}

function validateCombinedDependencyGraph(roadmap, taskRows, decisionById) {
  const taskById = new Map(taskRows.map((row) => [row.id, row]));
  const nodeIds = new Set([...taskById.keys(), ...decisionById.keys()]);
  const graphRows = [];

  for (const row of taskRows) {
    const childIds = row.parent_id === null ? (row.children || []).map((child) => child.id) : [];
    graphRows.push({
      id: row.id,
      depends_on: [...(row.start_after || []), ...(row.completion_requires || []), ...(row.decision_requires || []), ...childIds]
    });
  }
  for (const decision of decisionById.values()) {
    graphRows.push({ id: decision.id, depends_on: decision.depends_on });
  }
  for (const row of graphRows) {
    for (const dependency of row.depends_on) {
      assert(nodeIds.has(dependency), `${row.id} names missing combined dependency ${dependency}`);
    }
  }
  assertAcyclic(graphRows, ['depends_on'], 'ROADMAP task and decision graph');
}

function validateTaskLifecycle(taskRows, taskById, decisionById) {
  for (const row of taskRows) {
    if (row.status === 'in_progress') {
      for (const dependency of row.start_after || []) {
        assert(taskById.get(dependency)?.status === 'complete', `${row.id} started before ${dependency} completed`);
      }
    }
    if (row.status !== 'complete') continue;
    for (const dependency of [...(row.start_after || []), ...(row.completion_requires || [])]) {
      assert(taskById.get(dependency)?.status === 'complete', `${row.id} completed before ${dependency}`);
    }
    for (const decision of row.decision_requires || []) {
      assert(decisionById.get(decision)?.status === 'approved', `${row.id} completed before decision ${decision} was approved`);
    }
  }
}

function validatePlanLock(rootDir, roadmap, taskRows, taskById, decisionById) {
  if (roadmap.plan_state !== 'locked') return;
  const lockFile = assertRegularFileInsideRoot(rootDir, PROGRAMME_PLAN_LOCK_PATH, 'programme plan-lock record');
  const record = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  assertExactObjectKeys(record, ['adversarial_review_digest', 'decisions_digest', 'features_digest', 'operating_rules_digest', 'plan_digest', 'product_digest', 'roadmap_digest', 'schema_version', 'technical_spec_digest', 'verdict'], 'programme plan-lock record');
  assert(record.schema_version === 1, 'programme plan-lock record has unsupported schema version');
  assert(record.verdict === 'PASS', 'plan cannot lock without a PASS programme plan-lock verdict');
  const digestByPath = {
    roadmap_digest: 'docs/core/ROADMAP.json',
    plan_digest: 'docs/PLAN.md',
    features_digest: 'docs/core/FEATURES.json',
    product_digest: 'docs/core/PRODUCT.md',
    technical_spec_digest: 'docs/core/TECHNICAL-SPEC.md',
    decisions_digest: 'docs/core/DECISIONS.md',
    operating_rules_digest: 'docs/core/OPERATING-RULES.md',
    adversarial_review_digest: 'docs/review/plan-lock-adversarial-review.md'
  };
  for (const [field, relativePath] of Object.entries(digestByPath)) {
    const file = assertRegularFileInsideRoot(rootDir, relativePath, `programme plan-lock ${field}`);
    assert(record[field] === sha256Digest(fs.readFileSync(file)), `programme plan-lock ${field} is stale`);
  }
  const firstWaveIds = new Set(['W0A', 'W0P', 'W1-1']);
  const firstWaveLeaves = taskRows.filter((row) => firstWaveIds.has(row.id));
  assert(firstWaveLeaves.length === firstWaveIds.size, 'plan lock lacks one or more first-wave briefs');
  for (const row of firstWaveLeaves) {
    assert(row.brief_review_state === 'checked', `plan cannot lock while next authorised executable brief ${row.id} is ${row.brief_review_state}`);
    assertLeafLifecycle(row, row.id);
  }
}

function validateRoadmap(roadmap, planText, schema, rootDir = path.resolve(__dirname, '..')) {
  if (schema) {
    validateWithSchema(schema, roadmap, 'ROADMAP.json');
    assertRequiredProperties(roadmap, schema.required, 'ROADMAP');
  }
  assert(roadmap.schema_version === 3, 'ROADMAP.json must use schema version 3');
  const workstreamIds = uniqueIds(roadmap.workstreams, 'ROADMAP workstreams');
  const allChildIds = new Map();
  const milestoneIds = uniqueIds(roadmap.milestones, 'ROADMAP milestones');
  const statuses = new Set(roadmap.status_values);
  const briefStates = new Set(roadmap.brief_review_values);
  const decisionStatuses = new Set(roadmap.decision_status_values);
  const decisionIds = uniqueIds(roadmap.decision_gates, 'ROADMAP decision gates');
  const decisionById = new Map(roadmap.decision_gates.map((decision) => [decision.id, decision]));
  const planRows = parsePlanWorkstreams(planText);

  for (const workstream of roadmap.workstreams) {
    for (const child of workstream.children || []) {
      assert(!workstreamIds.has(child.id), `${workstream.id}/${child.id} duplicates top-level workstream ID ${child.id}`);
      const existingParent = allChildIds.get(child.id);
      assert(!existingParent, `${workstream.id}/${child.id} duplicates child ID already used under ${existingParent}`);
      allChildIds.set(child.id, workstream.id);
    }
  }

  for (const workstream of roadmap.workstreams) {
    if (schema) assertRequiredProperties(workstream, schema.properties.workstreams.items.required, workstream.id);
    assert(statuses.has(workstream.status), `${workstream.id} has invalid status ${workstream.status}`);
    assert(briefStates.has(workstream.brief_review_state), `${workstream.id} has invalid brief review state`);
    assert(milestoneIds.has(workstream.gate), `${workstream.id} names missing gate ${workstream.gate}`);
    assert(validDay(workstream.min_days) && validDay(workstream.max_days), `${workstream.id} has invalid day fields`);
    if (workstream.min_days !== null && workstream.max_days !== null) {
      assert(workstream.min_days <= workstream.max_days, `${workstream.id} has reversed day range`);
    }
    validateChildRows(workstream, statuses, briefStates, workstreamIds, decisionIds);
    validateGeneratedChildrenMetadata(workstream);
    for (const field of ['start_after', 'completion_requires']) {
      assert(Array.isArray(workstream[field]), `${workstream.id} must have ${field}`);
      assert(new Set(workstream[field]).size === workstream[field].length, `${workstream.id} has duplicate ${field}`);
      for (const dependency of workstream[field]) {
        assert(dependency !== workstream.id, `${workstream.id} depends on itself`);
        assert(workstreamIds.has(dependency) || allChildIds.has(dependency), `${workstream.id} names missing dependency ${dependency}`);
      }
    }
    assert(Array.isArray(workstream.decision_requires), `${workstream.id} must have decision_requires`);
    assert(new Set(workstream.decision_requires).size === workstream.decision_requires.length, `${workstream.id} has duplicate decision_requires`);
    for (const decision of workstream.decision_requires) {
      assert(decisionIds.has(decision), `${workstream.id} names missing decision ${decision}`);
    }
    if (workstream.id !== 'W0' && !workstream.id.startsWith('DA-')) {
      assert(workstream.brief_path === `docs/workstreams/${workstream.id}.json`, `${workstream.id} has invalid brief path`);
    }
    if (workstream.work_type === 'external') {
      assert(workstream.id.startsWith('DA-'), `${workstream.id} external work must use a DA- ID`);
      assert(workstream.lane === 'deal_terms_external', `${workstream.id} external work has the wrong lane`);
      assert(workstream.estimate_kind === 'external', `${workstream.id} external work has the wrong estimate kind`);
      assert(['external', 'complete'].includes(workstream.status), `${workstream.id} external work has invalid lifecycle status`);
      assert(workstream.external_ref, `${workstream.id} external work lacks its producer reference`);
      assert(workstream.owner, `${workstream.id} external work lacks its external owner`);
      if (PUBLIC_EXPANSION_PLACEHOLDER_IDS.has(workstream.id)) {
        assert(equalSets(workstream.decision_requires, ['D-DEAL-TERMS-PUBLIC-EXPANSION']), `${workstream.id} public expansion dependency must require D-DEAL-TERMS-PUBLIC-EXPANSION`);
        const expansionDecision = decisionById.get('D-DEAL-TERMS-PUBLIC-EXPANSION');
        if (expansionDecision?.status === 'open') {
          assert(workstream.owner === 'Unassigned external programme, pending Ben decision', `${workstream.id} placeholder must keep the unassigned external owner`);
          assert(workstream.external_ref.includes('Deal Storylines placeholder only') && workstream.external_ref.includes('no adopted Precedent Machine milestone'), `${workstream.id} placeholder must say it has no adopted PM milestone`);
        } else {
          assert(workstream.owner === 'Precedent Machine', `${workstream.id} approved expansion owner must be Precedent Machine`);
          assert(!workstream.external_ref.includes('placeholder') && !workstream.external_ref.includes('no adopted Precedent Machine milestone'), `${workstream.id} approved expansion reference still claims placeholder state`);
        }
        if (workstream.status === 'complete') {
          assert(expansionDecision?.status === 'approved', `${workstream.id} placeholder cannot complete before D-DEAL-TERMS-PUBLIC-EXPANSION is approved`);
        }
      } else {
        assert(workstream.decision_requires.length === 0, `${workstream.id} external producer work cannot require a local Ben decision`);
      }
    } else {
      assert(!workstream.id.startsWith('DA-'), `${workstream.id} internal work cannot use a DA- ID`);
      assert(workstream.external_ref === null, `${workstream.id} internal work cannot keep an external reference`);
      if (!workstream.children?.length) assertLeafLifecycle(workstream, workstream.id);
    }
    if (workstream.estimate_kind === 'fixed') {
      assert(workstream.min_days !== null && workstream.max_days !== null, `${workstream.id} fixed estimate lacks numeric range`);
    }
    if (['external', 'measured', 'formula'].includes(workstream.estimate_kind)) {
      assert(workstream.min_days === null && workstream.max_days === null, `${workstream.id} non-fixed estimate has guessed days`);
    }
    if (workstream.estimate_kind === 'staged') {
      assert(Array.isArray(workstream.stages) && workstream.stages.length > 0, `${workstream.id} staged estimate lacks stages`);
      uniqueIds(workstream.stages, `${workstream.id} stages`);
      for (const stage of workstream.stages) {
        if ('min_days' in stage) assert(validDay(stage.min_days), `${workstream.id}/${stage.id} has invalid minimum`);
        if ('max_days' in stage) assert(validDay(stage.max_days), `${workstream.id}/${stage.id} has invalid maximum`);
        if ('min_days' in stage && 'max_days' in stage && stage.min_days !== null && stage.max_days !== null) {
          assert(stage.min_days <= stage.max_days, `${workstream.id}/${stage.id} has reversed range`);
        }
      }
      const integration = workstream.stages.find((stage) => stage.id === 'integration');
      assert(integration, `${workstream.id} lacks an integration stage`);
      assert(integration.min_days === workstream.min_days && integration.max_days === workstream.max_days, `${workstream.id} stage and workstream ranges differ`);
    }
    if (!workstream.id.startsWith('DA-')) {
      const row = planRows.get(workstream.id);
      assert(row, `${workstream.id} is missing from the PLAN workstream map`);
      assert(row.name === workstream.name, `${workstream.id} name differs between PLAN and ROADMAP`);
      assert(row.status === workstream.status, `${workstream.id} status differs between PLAN and ROADMAP`);
      assert(row.gate === workstream.gate, `${workstream.id} gate differs between PLAN and ROADMAP`);
      assert(equalSets(row.start_after, workstream.start_after), `${workstream.id} start_after differs between PLAN and ROADMAP`);
      assert(equalSets(row.completion_requires, workstream.completion_requires), `${workstream.id} completion_requires differs between PLAN and ROADMAP`);
      if (workstream.min_days !== null && workstream.max_days !== null) {
        assert(row.duration.includes(`${workstream.min_days}-${workstream.max_days}`), `${workstream.id} day range differs between PLAN and ROADMAP`);
      }
      for (const stage of workstream.stages || []) {
        if (stage.id !== 'integration' && 'min_days' in stage && 'max_days' in stage && stage.min_days !== null && stage.max_days !== null) {
          assert(row.duration.includes(`${stage.min_days}-${stage.max_days}`), `${workstream.id}/${stage.id} range differs between PLAN and ROADMAP`);
        }
      }
    }
  }

  validateEarlyPmHandoffState(rootDir, roadmap);
  const taskRows = flattenTaskRows(roadmap);
  const taskIds = uniqueIds(taskRows, 'ROADMAP tasks');
  for (const decision of roadmap.decision_gates) {
    assert(!taskIds.has(decision.id), `${decision.id} duplicates a task ID`);
    assert(decisionStatuses.has(decision.status), `${decision.id} has invalid decision status ${decision.status}`);
    assert(new Set(decision.depends_on).size === decision.depends_on.length, `${decision.id} has duplicate dependencies`);
    assert(!decision.depends_on.includes(decision.id), `${decision.id} depends on itself`);
  }
  const taskById = new Map(taskRows.map((row) => [row.id, row]));
  for (const decision of roadmap.decision_gates) {
    if (decision.status !== 'approved') continue;
    for (const dependency of decision.depends_on) {
      const ready = decisionById.has(dependency)
        ? decisionById.get(dependency).status === 'approved'
        : taskById.get(dependency)?.status === 'complete';
      assert(ready, `${decision.id} was approved before ${dependency} completed or was approved`);
    }
  }
  validateCombinedDependencyGraph(roadmap, taskRows, decisionById);
  validateTaskLifecycle(taskRows, taskById, decisionById);
  validateW0AEvidence(rootDir, roadmap);
  validateExecutableBriefReturnContracts(rootDir, roadmap);
  validateProgrammeW6AContracts(rootDir, roadmap, planText);
  validateSecIntakeProgramme(rootDir, roadmap, planText);
  const decisionApprovalSchema = readJson(path.join(rootDir, 'docs/core/APPROVAL-RECORD.schema.json'));
  validateSaleProcessTaxonomyDecision(rootDir, roadmap, decisionApprovalSchema);
  validateProofCorpus50Decision(rootDir, roadmap, decisionApprovalSchema);
  validateProofQualityPolicy(rootDir, roadmap);
  validateW1CloseState(rootDir, roadmap, decisionApprovalSchema);
  validatePublicProductPolicy(rootDir, roadmap);
  validatePublicInclusionPolicy(rootDir, roadmap);
  for (const workstream of roadmap.workstreams) validateParentRollup(workstream, taskById, decisionById);

  for (const milestone of roadmap.milestones) {
    for (const dependency of milestone.depends_on) {
      assert(workstreamIds.has(dependency), `${milestone.id} names missing dependency ${dependency}`);
    }
    if (milestone.gate_stages_from) {
      const source = roadmap.workstreams.find((workstream) => workstream.id === milestone.gate_stages_from);
      assert(source && source.estimate_kind === 'staged', `${milestone.id} has invalid stage source`);
    }
    if (milestone.adversarial_repair_from) {
      assert(workstreamIds.has(milestone.adversarial_repair_from), `${milestone.id} has invalid repair source`);
    }
    assert(Array.isArray(milestone.decision_requires), `${milestone.id} must have decision_requires`);
    for (const decision of milestone.decision_requires) {
      assert(decisionIds.has(decision), `${milestone.id} names missing decision ${decision}`);
    }
  }
  const m2 = roadmap.milestones.find((row) => row.id === 'M2');
  assert(
    m2?.estimate_formula.includes("W9's own 20% reserve")
      && m2.estimate_formula.includes('W10 once at 7-12 days')
      && m2.estimate_formula.includes('Do not add a second 20% reserve'),
    'M2 must use the W9 measured formula with its own reserve and add W10 once'
  );
  assert(
    planText.includes("including W9's own 20% reserve")
      && planText.includes('Then add W10 once at 7-12 days')
      && planText.includes('Do not add a second 20% reserve'),
    'PLAN internal-proof estimate must match the M2 W9-plus-W10 formula'
  );
  const referencedDecisions = new Set([
    ...taskRows.flatMap((row) => row.decision_requires || []),
    ...roadmap.milestones.flatMap((milestone) => milestone.decision_requires || [])
  ]);
  for (const decision of decisionIds) {
    assert(referencedDecisions.has(decision), `${decision} is not attached to a task or milestone`);
  }

  assertAcyclic(roadmap.workstreams, ['start_after', 'completion_requires'], 'ROADMAP');
  validatePlanLock(rootDir, roadmap, taskRows, taskById, decisionById);
  return { workstreamIds };
}

function validateProgrammeW6AContracts(rootDir, roadmap, planText) {
  const w6a = roadmap.workstreams.find((row) => row.id === 'W6A');
  assert(w6a, 'ROADMAP missing W6A');
  const childById = new Map((w6a.children || []).map((child) => [child.id, child]));
  const pilot = childById.get('W6A-3P');
  const selection = childById.get('W6A-3');
  const review = childById.get('W6A-4');
  const repair = childById.get('W6A-3B');
  assert(pilot && selection && repair && review, 'ROADMAP W6A child graph is missing W6A-3P, W6A-3, W6A-3B or W6A-4');
  if (pilot.status !== 'complete') return;

  assert(fs.existsSync(path.join(rootDir, 'docs/reports/w6a-manifest-pilot.json')), 'W6A-3P cannot be complete without docs/reports/w6a-manifest-pilot.json');
  const { estimates } = validateW6AManifestPilot(rootDir, 'docs/reports/w6a-manifest-pilot.json');

  assert(pilot.min_days === estimates.w6a_3p_min_days, `W6A-3P min_days must equal pilot-derived value ${estimates.w6a_3p_min_days}`);
  assert(pilot.max_days === estimates.w6a_3p_max_days, `W6A-3P max_days must equal pilot-derived value ${estimates.w6a_3p_max_days}`);
  assert(selection.min_days === estimates.w6a_3_min_days, `W6A-3 min_days must equal pilot-derived value ${estimates.w6a_3_min_days}`);
  assert(selection.max_days === estimates.w6a_3_max_days, `W6A-3 max_days must equal pilot-derived value ${estimates.w6a_3_max_days}`);
  assert(review.min_days === estimates.w6a_4_min_days, `W6A-4 min_days must equal pilot-derived value ${estimates.w6a_4_min_days}`);
  assert(review.max_days === estimates.w6a_4_max_days, `W6A-4 max_days must equal pilot-derived value ${estimates.w6a_4_max_days}`);
  assert(w6a.min_days === estimates.w6a_parent_min_days, `W6A min_days must equal pilot-derived value ${estimates.w6a_parent_min_days}`);
  assert(w6a.max_days === estimates.w6a_parent_max_days, `W6A max_days must equal pilot-derived value ${estimates.w6a_parent_max_days}`);

  assert(
    w6a.estimate_basis.includes('docs/reports/w6a-manifest-pilot.json')
      && w6a.estimate_basis.includes('max(W6A-1, W6A-2)')
      && w6a.estimate_basis.includes('W6A-3P')
      && w6a.estimate_basis.includes('W6A-3')
      && w6a.estimate_basis.includes('W6A-3A')
      && w6a.estimate_basis.includes('W6A-3B')
      && w6a.estimate_basis.includes('W6A-4')
      && w6a.estimate_basis.includes('W6A-4A')
      && w6a.estimate_basis.includes('W6A-5'),
    'W6A estimate_basis must cite the pilot receipt path and the exact longest-path formula'
  );
  assert(
    planText.includes('docs/reports/w6a-manifest-pilot.json')
      && planText.includes('W6A = max(W6A-1, W6A-2) + W6A-3P + W6A-3 + W6A-3A + W6A-4 + W6A-4A + W6A-5')
      && planText.includes('measured elapsed repair time for W6A-3B')
      && planText.includes('remaining operator range uses 45 × the pilot median and maximum operator')
      && planText.includes('remaining reviewer range uses 45 × the pilot median and maximum')
      && planText.includes('reviewer minutes'),
    'PLAN W6A section must cite the pilot receipt path and the exact measured W6A formulas'
  );
}

function validateSecIntakeProgramme(rootDir, roadmap, planText) {
  const byId = new Map(roadmap.workstreams.map((row) => [row.id, row]));
  const exactChildren = (parentId, expectedIds) => {
    const parent = byId.get(parentId);
    assert(parent, `ROADMAP missing ${parentId}`);
    const actualIds = (parent.children || []).map((child) => child.id);
    assert(equalSets(actualIds, expectedIds), `${parentId} SEC lifecycle child set is incomplete`);
    return { parent, children: new Map(parent.children.map((child) => [child.id, child])) };
  };
  const exactRange = (row, min, max) => {
    assert(row.min_days === min && row.max_days === max, `${row.id} SEC lifecycle estimate must be ${min}-${max} days`);
  };
  const exactDeps = (row, expectedStart, expectedCompletion = [], expectedDecisions = []) => {
    assert(equalSets(row.start_after || [], expectedStart), `${row.id} SEC lifecycle start_after is incomplete`);
    assert(equalSets(row.completion_requires || [], expectedCompletion), `${row.id} SEC lifecycle completion_requires is incomplete`);
    assert(equalSets(row.decision_requires || [], expectedDecisions), `${row.id} SEC lifecycle decision_requires is incomplete`);
  };

  const w6a = exactChildren('W6A', ['W6A-1', 'W6A-2', 'W6A-3P', 'W6A-3', 'W6A-3A', 'W6A-3B', 'W6A-4', 'W6A-4A', 'W6A-5']);
  exactDeps(w6a.children.get('W6A-3B'), ['W6A-3A']);
  exactDeps(w6a.children.get('W6A-4'), ['W6A-3B']);
  exactRange(w6a.children.get('W6A-4A'), 1, 2);
  exactDeps(w6a.children.get('W6A-4A'), ['W6A-4']);
  exactDeps(w6a.children.get('W6A-5'), ['W6A-4A'], [], ['D-PROOF-CORPUS-50']);

  const w6f = exactChildren('W6F', ['W6F-1', 'W6F-2', 'W6F-3', 'W6F-4', 'W6F-5', 'W6F-6']);
  exactRange(w6f.parent, 17, 29);
  exactRange(w6f.children.get('W6F-1'), 4, 7);
  exactDeps(w6f.children.get('W6F-1'), ['W10', 'W3A']);
  exactDeps(w6f.children.get('W6F-5'), ['W6F-4']);
  exactDeps(w6f.children.get('W6F-6'), ['W6F-5'], ['W6A']);

  const w6g = exactChildren('W6G', ['W6G-1', 'W6G-2', 'W6G-3', 'W6G-4', 'W6G-5', 'W6G-5A', 'W6G-6']);
  exactRange(w6g.parent, 9, 15);
  exactDeps(w6g.children.get('W6G-5A'), ['W6G-5']);
  exactDeps(w6g.children.get('W6G-6'), ['W6G-5A'], ['W6A']);

  const w6h = exactChildren('W6H', ['W6H-1', 'W6H-2', 'W6H-3', 'W6H-4', 'W6H-5']);
  exactRange(w6h.parent, 8, 13);
  exactRange(w6h.children.get('W6H-4'), 3, 5);

  const w6i = exactChildren('W6I', ['W6I-1', 'W6I-1A', 'W6I-2', 'W6I-3', 'W6I-4', 'W6I-4A', 'W6I-5', 'W6I-6', 'W6I-7', 'W6I-8']);
  exactRange(w6i.parent, 13, 21);
  exactDeps(w6i.children.get('W6I-1A'), ['W6I-1'], [], ['D-W6I-EXPECTED-DOCUMENT-RULES']);
  exactDeps(w6i.children.get('W6I-2'), ['W6I-1A']);
  exactDeps(w6i.children.get('W6I-3'), ['W6I-1A']);
  exactDeps(w6i.children.get('W6I-4A'), ['W6I-1A']);
  exactDeps(w6i.children.get('W6I-5'), ['W6I-4', 'W6I-4A', 'W6I-7']);
  exactDeps(w6i.children.get('W6I-8'), ['W6I-6'], ['W6A']);
  assert(equalSets(w6i.parent.decision_requires, ['D-W6I-EXPECTED-DOCUMENT-RULES']), 'W6I parent must require the expected-document rule decision');

  const rulesDecision = roadmap.decision_gates.find((row) => row.id === 'D-W6I-EXPECTED-DOCUMENT-RULES');
  assert(rulesDecision, 'ROADMAP lacks D-W6I-EXPECTED-DOCUMENT-RULES');
  assert(['open', 'approved', 'rejected'].includes(rulesDecision.status), 'D-W6I-EXPECTED-DOCUMENT-RULES has an invalid lifecycle state');
  assert(rulesDecision.authority === 'Ben Goodchild', 'D-W6I-EXPECTED-DOCUMENT-RULES must keep Ben authority');
  assert(rulesDecision.authority_ref === 'docs/core/DECISIONS.md#expected-document-rule-catalogue-approval', 'D-W6I-EXPECTED-DOCUMENT-RULES has the wrong authority_ref');
  assert(equalSets(rulesDecision.depends_on, ['W6I-1']), 'D-W6I-EXPECTED-DOCUMENT-RULES must depend on W6I-1');

  const w6i1aBrief = readJson(path.join(rootDir, 'docs/workstreams/W6I-1A.json'));
  assert(!(w6i1aBrief.files_owned || []).includes('docs/reports/w6i-expected-document-rules-approval.json'), 'W6I-1A must not own the direct expected-document approval record');
  assert((w6i1aBrief.files_read_only || []).includes('docs/reports/w6i-expected-document-rules-approval.json'), 'W6I-1A must read the direct expected-document approval record');
  assert((w6i1aBrief.files_owned || []).includes('docs/reports/w6i-expected-document-rules-closeout.schema.json'), 'W6I-1A must own the expected-document closeout schema');
  assert((w6i1aBrief.files_owned || []).includes('docs/reports/w6i-expected-document-rules-closeout.json'), 'W6I-1A must own the expected-document closeout');
  validateW6IExpectedDocumentDecision(rootDir, roadmap, readJson(path.join(rootDir, 'docs/core/APPROVAL-RECORD.schema.json')));
  assert(planText.includes('Schedule TO') && planText.includes('Schedule 13E-3') && planText.includes('F-4'), 'PLAN W6F omits required U.S. public M&A filing paths');
  assert(planText.includes('W6F-6') && planText.includes('exact W6A 50'), 'PLAN lacks exact-50 SEC replay closure');
  assert(planText.includes('D-W6I-EXPECTED-DOCUMENT-RULES') && planText.includes('W6I-8'), 'PLAN lacks expected-document approval or exact-50 completeness closure');
}

function validateFeatures(features, workstreamIds, schema) {
  if (schema) {
    validateWithSchema(schema, features, 'FEATURES.json');
    assertRequiredProperties(features, schema.required, 'FEATURES');
  }
  const featureIds = uniqueIds(features.features, 'FEATURES features');
  const externalIds = uniqueIds(features.external_dependencies || [], 'FEATURES external dependencies');

  for (const feature of features.features) {
    if (schema) assertRequiredProperties(feature, schema.properties.features.items.required, feature.id);
    for (const dependency of feature.depends_on_workstreams || []) {
      assert(workstreamIds.has(dependency), `${feature.id} names missing workstream ${dependency}`);
    }
    for (const dependency of feature.depends_on_features || []) {
      assert(dependency !== feature.id, `${feature.id} depends on itself`);
      assert(featureIds.has(dependency), `${feature.id} names missing feature ${dependency}`);
    }
    for (const dependency of feature.depends_on_external || []) {
      assert(externalIds.has(dependency), `${feature.id} names missing external dependency ${dependency}`);
    }
    if (feature.producer_kind === 'local_workstream') {
      assert(Array.isArray(feature.producer_ref) && feature.producer_ref.length > 0, `${feature.id} local producer lacks workstream references`);
      for (const producer of feature.producer_ref) {
        assert(workstreamIds.has(producer), `${feature.id} names missing local producer ${producer}`);
        assert(!producer.startsWith('DA-'), `${feature.id} local producer ${producer} is an external roadmap row`);
        assert(feature.depends_on_workstreams.includes(producer), `${feature.id} producer ${producer} is missing from its workstream dependencies`);
      }
    } else if (feature.producer_kind === 'external_programme') {
      assert(Array.isArray(feature.producer_ref) && feature.producer_ref.length > 0, `${feature.id} external producer lacks external references`);
      for (const producer of feature.producer_ref) {
        assert(externalIds.has(producer), `${feature.id} names missing external producer ${producer}`);
        assert((feature.depends_on_external || []).includes(producer), `${feature.id} external producer ${producer} is missing from its external dependencies`);
      }
    } else if (feature.producer_kind === 'federated') {
      assert(feature.producer_ref && !Array.isArray(feature.producer_ref), `${feature.id} federated producer lacks its split producer references`);
      assert(equalSets(feature.producer_ref.local_workstreams, feature.depends_on_workstreams), `${feature.id} federated local producer references differ from workstream dependencies`);
      assert(equalSets(feature.producer_ref.external_dependencies, feature.depends_on_external || []), `${feature.id} federated external producer references differ from external dependencies`);
      for (const producer of feature.producer_ref.local_workstreams) {
        assert(workstreamIds.has(producer), `${feature.id} names missing federated local producer ${producer}`);
        assert(!producer.startsWith('DA-'), `${feature.id} federated local producer ${producer} is an external roadmap row`);
        assert(feature.depends_on_workstreams.includes(producer), `${feature.id} federated local producer ${producer} is missing from its workstream dependencies`);
      }
      for (const producer of feature.producer_ref.external_dependencies) {
        assert(externalIds.has(producer), `${feature.id} names missing federated external producer ${producer}`);
        assert((feature.depends_on_external || []).includes(producer), `${feature.id} federated external producer ${producer} is missing from its external dependencies`);
      }
    } else if (feature.producer_kind === 'future_unassigned') {
      assert(feature.producer_ref === null, `${feature.id} future-unassigned producer must have a null reference`);
      assert(feature.delivery_status === 'future_unassigned', `${feature.id} future-unassigned producer has delivery status ${feature.delivery_status}`);
    }
  }

  assertAcyclic(features.features, ['depends_on_features'], 'FEATURES');
  return { featureIds, externalIds };
}

const PUBLIC_EXPANSION_PLACEHOLDER_IDS = new Set(['DA-R250', 'DA-RU']);

function validateProofCorpusProposal(proposal) {
  assert(proposal.status === 'proposed_not_approved', 'proof corpus proposal must remain unapproved until Ben decides');
  assert(Array.isArray(proposal.transactions) && proposal.transactions.length === 50, 'proof corpus proposal must contain exactly 50 transactions');
  uniqueIds(proposal.transactions.map((transaction) => ({ id: transaction.slug })), 'proof corpus transactions');
  const required = ['slug', 'target', 'acquirer', 'announcement_year', 'expected_process_filing_path', 'required_coverage_tags', 'source_state', 'selection_reason'];
  const expectedCoverageKeys = [
    'repo_existing',
    'pm_fixed_a0007',
    'proxy_path',
    's4_path',
    'tender_offer',
    'tender_path_to_verify',
    'pe_take_private',
    'stock_for_stock',
    'cvr',
    'contingent_consideration',
    'special_committee',
    'written_consent',
    'material_antitrust',
    'terminated_deal',
    'price_amendment',
    'price_change',
    'pending_status',
    'cross_border',
    'older_html',
    'modern_html'
  ];
  const expectedSourceStateKeys = [
    'EXISTING_DEAL_OBJECT; SEC_IDS_NOT_EXAMINED_W6A',
    'EXISTING_DEAL_OBJECT_AND_A0007_FIXED; SEC_IDS_NOT_EXAMINED_W6A',
    'A0007_FIXED_TRANSACTION; PRODUCER_ROW_DELIVERED_A0008; DS_FIELDS_PENDING_W6A',
    'A0008_ROW_PLUS_SEC_EXHIBIT_IDENTIFIES_PARTIES; TARGET_CIK_0001645873; TRANSACTION_ANCHOR_AND_ORDINAL_PENDING_W6A',
    'PROPOSED_FROM_REPO_SEC_REFERENCE; SEC_IDS_NOT_EXAMINED_W6A',
    'PROPOSED_NEEDS_W6A_VERIFICATION'
  ];
  const expectedSelectionSourceKeys = [
    'existing_repo_transactions',
    'a0007_fixed_transactions',
    'a0007_already_in_repo',
    'a0007_additional_transactions',
    'other_coverage_selections'
  ];
  const tagCounts = new Map();
  const sourceStateCounts = new Map();
  const fixedA0007Slugs = [
    'concho-conocophillips-2020',
    'landos-abbvie-2024',
    'metsera-pfizer-2025',
    'modiv-a0007-pending',
    'red-hat-ibm-2018',
    'redfin-rocket-2025',
    'skechers-3g-2025',
    'skywater-ionq-2026',
    'topbuild-qxo-2026',
    'verve-lilly-2025'
  ];
  const fixedA0007SlugSet = new Set(fixedA0007Slugs);
  const derivedA0007Slugs = [];
  let repoExistingCount = 0;
  for (const transaction of proposal.transactions) {
    assertRequiredProperties(transaction, required, `proof corpus ${transaction.slug || 'transaction'}`);
    assert(typeof transaction.target === 'string' && transaction.target, `${transaction.slug} lacks target`);
    assert(typeof transaction.acquirer === 'string' && transaction.acquirer, `${transaction.slug} lacks acquirer`);
    assert(transaction.announcement_year === null || Number.isInteger(transaction.announcement_year), `${transaction.slug} has invalid announcement year`);
    assert(Array.isArray(transaction.required_coverage_tags) && transaction.required_coverage_tags.length > 0, `${transaction.slug} lacks coverage tags`);
    for (const forbidden of ['cik', 'accession', 'sec_document_name']) {
      assert(!Object.prototype.hasOwnProperty.call(transaction, forbidden), `${transaction.slug} invents ${forbidden} before W6A verification`);
    }
    for (const tag of transaction.required_coverage_tags) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    sourceStateCounts.set(transaction.source_state, (sourceStateCounts.get(transaction.source_state) || 0) + 1);
    if (transaction.required_coverage_tags.includes('repo_existing')) repoExistingCount += 1;
    if (transaction.required_coverage_tags.includes('pm_fixed_a0007')) derivedA0007Slugs.push(transaction.slug);
  }
  const sortedDerivedA0007Slugs = [...derivedA0007Slugs].sort();
  const sortedFixedA0007Slugs = [...fixedA0007Slugs].sort();
  assert(
    sortedDerivedA0007Slugs.length === sortedFixedA0007Slugs.length &&
      sortedDerivedA0007Slugs.every((slug, index) => slug === sortedFixedA0007Slugs[index]),
    'proof corpus rows must contain exactly the fixed A-0007 slug set'
  );
  assertExactObjectKeys(proposal.summary || {}, ['total_transactions', 'selection_sources', 'a0007_fixed_transactions', 'source_state_counts', 'coverage_counts', 'unresolved_verification'], 'proof corpus summary');
  assert(proposal.summary.total_transactions === proposal.transactions.length, 'proof corpus summary count differs from transaction rows');
  assertExactDerivedCountMap(
    proposal.summary.coverage_counts,
    Object.fromEntries(expectedCoverageKeys.map((key) => [key, tagCounts.get(key) || 0])),
    'proof corpus summary coverage_counts'
  );
  assertExactDerivedCountMap(
    proposal.summary.source_state_counts,
    Object.fromEntries(expectedSourceStateKeys.map((key) => [key, sourceStateCounts.get(key) || 0])),
    'proof corpus summary source_state_counts'
  );
  const a0007AlreadyInRepo = proposal.transactions.filter((transaction) => transaction.required_coverage_tags.includes('repo_existing') && fixedA0007SlugSet.has(transaction.slug)).length;
  const derivedSelectionSources = {
    existing_repo_transactions: repoExistingCount,
    a0007_fixed_transactions: fixedA0007Slugs.length,
    a0007_already_in_repo: a0007AlreadyInRepo,
    a0007_additional_transactions: fixedA0007Slugs.length - a0007AlreadyInRepo,
    other_coverage_selections: proposal.transactions.length - repoExistingCount - (fixedA0007Slugs.length - a0007AlreadyInRepo)
  };
  assertExactDerivedCountMap(
    proposal.summary.selection_sources,
    Object.fromEntries(expectedSelectionSourceKeys.map((key) => [key, derivedSelectionSources[key]])),
    'proof corpus summary selection_sources'
  );
  assert(proposal.summary.a0007_fixed_transactions?.count === fixedA0007Slugs.length, 'proof corpus A-0007 count is stale');
  assert(Array.isArray(proposal.summary.a0007_fixed_transactions?.slugs), 'proof corpus A-0007 slugs must be an array');
  const summaryA0007Slugs = [...proposal.summary.a0007_fixed_transactions.slugs].sort();
  assert(
    summaryA0007Slugs.length === sortedFixedA0007Slugs.length &&
      summaryA0007Slugs.every((slug, index) => slug === sortedFixedA0007Slugs[index]),
    'proof corpus A-0007 slug list is stale'
  );
  assert(tagCounts.get('repo_existing') === 12, 'proof corpus must retain all 12 existing repository deals');
  assert(tagCounts.get('pm_fixed_a0007') === 10, 'proof corpus must retain all 10 A-0007 producer transactions');
}

const approvalGateConfigs = [
  {
    workstreamId: 'W1-4',
    decisionId: 'D-W1-SCOPE-INTERFACE',
    stage: 'W1_SCOPE',
    approvalPath: 'docs/reports/w1-approval-gate.json',
    candidatePath: 'docs/reports/w1-worked-examples.json',
    candidateIdFromManifest: candidateIdFromW1ScopeManifest
  },
  {
    workstreamId: 'W8-4B',
    decisionId: 'D-W8-FIVE-DEAL-APPROVAL',
    stage: 'W8_FIVE_DEAL',
    approvalPath: 'docs/reports/five-deal-gate-approval.json',
    candidatePath: 'docs/reports/five-deal-gate-approval-candidate.json',
    candidateIdFromManifest: candidateIdFromW8FiveDealManifest
  },
  {
    workstreamId: 'W10-5',
    decisionId: 'D-W10-INTERNAL-PROOF-APPROVAL',
    stage: 'W10_FIXED_50_RELEASE',
    approvalPath: 'docs/reports/internal-proof-release-approval.json',
    candidatePath: 'docs/reports/internal-proof-release-approval-candidate.json',
    candidateIdFromManifest: candidateIdFromW10FinalApprovalCandidate
  },
  {
    workstreamId: 'W6I-1A',
    stage: 'W6I_EXPECTED_DOCUMENT_RULES',
    approvalPath: 'docs/reports/w6i-expected-document-rules-approval.json',
    candidatePath: 'docs/reports/w6i-expected-document-rules-candidate.json',
    candidateIdFromManifest: candidateIdFromCanonicalManifest
  },
  {
    workstreamId: 'W12-1',
    stage: 'DEAL_TERMS_PUBLIC_EXPANSION',
    approvalPath: 'docs/reports/deal-terms-public-expansion-approval.json',
    candidatePath: 'docs/reports/deal-terms-public-expansion-candidate.json',
    candidateIdFromManifest: candidateIdFromCanonicalManifest,
    approvalRequiredForWorkstreamCompletion: false
  },
  {
    workstreamId: 'W3B-8',
    stage: 'SALE_PROCESS_TAXONOMY',
    approvalPath: 'docs/reports/sale-process-taxonomy-approval.json',
    candidatePath: 'docs/reports/sale-process-taxonomy-candidate.json',
    candidateIdFromManifest: candidateIdFromCanonicalManifest
  },
  {
    workstreamId: 'W6A-5',
    stage: 'PROOF_CORPUS_50',
    approvalPath: 'docs/reports/proof-corpus-50-approval.json',
    candidatePath: 'docs/reports/proof-corpus-50-candidate.json',
    candidateIdFromManifest: candidateIdFromCanonicalManifest
  }
];

function sha256Digest(bytes) {
  return `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
}

function gitBlobOid(bytes) {
  return crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex');
}

function runGit(args, options = {}) {
  return childProcess.execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options
  }).trim();
}

function candidateIdFromCanonicalManifest(rootDir, candidate, label = 'candidate manifest') {
  assert(candidate && typeof candidate === 'object' && !Array.isArray(candidate), `${label} must be an object`);
  const payload = { ...candidate };
  delete payload.candidate_id;
  return sha256Digest(Buffer.from(JSON.stringify(payload)));
}

function normalizeProofFeatureStatuses(features, label = 'FEATURES.json') {
  assert(features && typeof features === 'object' && !Array.isArray(features), `${label} must be an object`);
  assert(Array.isArray(features.features), `${label} features must be an array`);
  return features.features
    .filter((feature) => feature.horizon === 'proof')
    .map((feature) => {
      assert(typeof feature.id === 'string' && feature.id.length > 0, `${label} proof feature lacks id`);
      assert(typeof feature.status === 'string' && feature.status.length > 0, `${label} proof feature ${feature.id} lacks status`);
      return { id: feature.id, status: feature.status };
    })
    .sort((left, right) => left.id.localeCompare(right.id));
}

function assertProofFeaturesLockable(features, label = 'FEATURES.json') {
  for (const feature of normalizeProofFeatureStatuses(features, label)) {
    assert(['approved', 'retired'].includes(feature.status), `${label} proof feature ${feature.id} must be approved or retired`);
  }
}

function candidateIdFromPrototypeArtifacts(rootDir, candidate, label = 'candidate manifest') {
  assert(candidate && typeof candidate === 'object' && !Array.isArray(candidate), `${label} must be an object`);
  assert(Array.isArray(candidate.prototype_artifacts) && candidate.prototype_artifacts.length > 0, `${label} prototype_artifacts must be a non-empty array`);
  const normalized = candidate.prototype_artifacts.map((artifact, index) => {
    readReferencedArtifact(rootDir, artifact, `${label} prototype artifact ${index + 1}`);
    return { path: artifact.path, digest: artifact.digest };
  });
  return sha256Digest(Buffer.from(JSON.stringify(normalized)));
}

function assertExactDigest(value, label) {
  assert(/^sha256:[0-9a-f]{64}$/.test(value || ''), `${label} lacks an exact digest`);
}

function normalizeIdentityRows(value, label) {
  assert(Array.isArray(value) && value.length > 0, `${label} must be a non-empty array`);
  const seen = new Set();
  const normalized = value.map((row, index) => {
    assertExactFields(row, ['id', 'digest'], `${label} ${index + 1}`);
    assert(typeof row.id === 'string' && row.id.length > 0, `${label} ${index + 1} lacks id`);
    assert(!seen.has(row.id), `${label} contains duplicate ID ${row.id}`);
    seen.add(row.id);
    assertExactDigest(row.digest, `${label} ${index + 1}`);
    return { id: row.id, digest: row.digest };
  });
  return normalized.sort((left, right) => left.id.localeCompare(right.id));
}

function normalizeRequiredCaseIds(candidate, label) {
  return candidateApprovalCases(candidate, label)
    .filter((row) => row.required)
    .map((row) => row.id)
    .sort();
}

function validateW1ProofFeaturesArtifact(rootDir, candidate, label = 'candidate manifest') {
  const artifact = readReferencedJsonArtifact(rootDir, candidate.proof_features_artifact, `${label} proof_features_artifact`);
  assert(artifact.path === 'docs/core/FEATURES.json', `${label} proof_features_artifact path must be docs/core/FEATURES.json`);
  return {
    path: candidate.proof_features_artifact.path,
    digest: candidate.proof_features_artifact.digest,
    proof_feature_statuses: normalizeProofFeatureStatuses(artifact.value, `${label} proof_features_artifact`)
  };
}

function candidateIdFromW1ScopeManifest(rootDir, candidate, label = 'candidate manifest') {
  assert(candidate && typeof candidate === 'object' && !Array.isArray(candidate), `${label} must be an object`);
  assert(Array.isArray(candidate.prototype_artifacts) && candidate.prototype_artifacts.length > 0, `${label} prototype_artifacts must be a non-empty array`);
  const prototypeArtifacts = candidate.prototype_artifacts.map((artifact, index) => {
    readReferencedArtifact(rootDir, artifact, `${label} prototype artifact ${index + 1}`);
    return { path: artifact.path, digest: artifact.digest };
  });
  const proofFeaturesArtifact = validateW1ProofFeaturesArtifact(rootDir, candidate, label);
  return sha256Digest(Buffer.from(JSON.stringify({
    prototype_artifacts: prototypeArtifacts,
    proof_features_artifact: {
      path: proofFeaturesArtifact.path,
      digest: proofFeaturesArtifact.digest
    },
    proof_feature_statuses: proofFeaturesArtifact.proof_feature_statuses
  })));
}

function readReferencedArtifact(rootDir, reference, label) {
  assertExactFields(reference || {}, ['path', 'digest'], label);
  assertSafeRelativePath(reference.path, `${label} path`);
  assertExactDigest(reference.digest, `${label} digest`);
  const candidate = path.resolve(fs.realpathSync(rootDir), ...reference.path.split('/'));
  assert(fs.existsSync(candidate), `${label} file ${reference.path} is missing`);
  const file = assertRegularFileInsideRoot(rootDir, reference.path, `${label} file`);
  const bytes = fs.readFileSync(file);
  assert(sha256Digest(bytes) === reference.digest, `${label} digest is stale`);
  return { bytes, path: reference.path };
}

function readReferencedJsonArtifact(rootDir, reference, label) {
  const artifact = readReferencedArtifact(rootDir, reference, label);
  return { ...artifact, value: JSON.parse(artifact.bytes.toString('utf8')) };
}

function assertNonStubObject(value, label) {
  assert(value && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`);
  const keys = Object.keys(value);
  assert(keys.length > 1 || keys[0] !== 'state', `${label} must not be a stub state-only object`);
  assert(value.stub !== true, `${label} must not declare itself as a stub`);
}

function assertDateTime(value, label) {
  assert(typeof value === 'string' && !Number.isNaN(Date.parse(value)), `${label} must be an ISO date-time`);
}

function assertTextContains(text, fragment, label) {
  assert(typeof text === 'string' && text.includes(fragment), `${label} must contain ${fragment}`);
}

function assertString(value, label) {
  assert(typeof value === 'string' && value.length > 0, `${label} must be a non-empty string`);
}

function validatePmHandoffReceipt(rootDir, milestoneId, rule, label = `${milestoneId} PM handoff receipt`) {
  const receiptPath = `docs/reports/pm-handoff-receipts/${milestoneId}.json`;
  const absolutePath = path.join(rootDir, receiptPath);
  assert(fs.existsSync(absolutePath), `${milestoneId} complete row lacks ${receiptPath}`);
  const receiptFile = assertRegularFileInsideRoot(rootDir, receiptPath, `${label} file`);
  const receipt = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
  assertExactObjectKeys(receipt, ['schema_version', 'receipt_type', 'milestone_id', 'classification', 'protocol', 'pins', 'message', 'live_capture', 'offline_replay'], label);
  assert(receipt.schema_version === 2, `${label} has unsupported schema version`);
  assert(receipt.receipt_type === 'PM_HANDOFF_RECEIPT/V2', `${label} has wrong receipt_type`);
  assert(receipt.milestone_id === milestoneId, `${label} names milestone ${receipt.milestone_id}`);
  assert(receipt.classification === rule.classification, `${label} classification must be ${rule.classification}`);
  assertExactObjectKeys(receipt.live_capture, ['branch', 'remote_ref', 'fetched_tip_commit_sha', 'commit_object_id', 'command_evidence', 'verifier_output'], `${label} live_capture`);
  assert(receipt.live_capture.branch === 'coord/deal-terms', `${label} branch must be coord/deal-terms`);
  assert(receipt.live_capture.remote_ref === 'origin/coord/deal-terms', `${label} remote_ref must be origin/coord/deal-terms`);
  assert(hasExactBaseCommit(receipt.live_capture.fetched_tip_commit_sha), `${label} lacks an exact fetched_tip_commit_sha`);
  assert(receipt.live_capture.commit_object_id === receipt.live_capture.fetched_tip_commit_sha, `${label} commit_object_id must match fetched_tip_commit_sha`);
  assert(Array.isArray(receipt.live_capture.command_evidence) && receipt.live_capture.command_evidence.length >= 6, `${label} live_capture must include the fetch, rev-parse, ls-tree and cat-file command evidence`);
  for (const [field, sourcePath] of [
    ['protocol', 'docs/codex-program/handoffs/deal-terms/PROTOCOL.md'],
    ['pins', 'docs/codex-program/handoffs/deal-terms/PINS.md']
  ]) {
    const reference = receipt[field];
    assertExactObjectKeys(reference, ['blob_oid', 'byte_count', 'path', 'sha256', 'source_path', 'tree_path'], `${label} ${field}`);
    assert(reference.source_path === sourcePath, `${label} ${field} source_path must be ${sourcePath}`);
    assert(reference.tree_path === sourcePath, `${label} ${field} tree_path must be ${sourcePath}`);
    const artifact = readReferencedArtifact(rootDir, { path: reference.path, digest: `sha256:${reference.sha256}` }, `${label} ${field}`);
    assert(reference.byte_count === artifact.bytes.length, `${label} ${field} byte_count does not match file bytes`);
    assert(reference.blob_oid === gitBlobOid(artifact.bytes), `${label} ${field} blob_oid does not match file bytes`);
  }
  assertExactObjectKeys(receipt.message, ['blob_oid', 'byte_count', 'id', 'path', 'sha256', 'source_path', 'tree_path'], `${label} message`);
  assert(receipt.message.id === rule.message_id, `${label} must bind ${rule.message_id}`);
  assert(
    typeof receipt.message.source_path === 'string'
      && receipt.message.source_path.startsWith(`docs/codex-program/handoffs/deal-terms/outbox/${rule.message_id}`)
      && receipt.message.source_path.endsWith('.md'),
    `${label} message source_path must stay under the deal-terms outbox for ${rule.message_id}`
  );
  assert(receipt.message.tree_path === receipt.message.source_path, `${label} message tree_path must match source_path`);
  const messageArtifact = readReferencedArtifact(rootDir, { path: receipt.message.path, digest: `sha256:${receipt.message.sha256}` }, `${label} message`);
  assert(receipt.message.byte_count === messageArtifact.bytes.length, `${label} message byte_count does not match file bytes`);
  assert(receipt.message.blob_oid === gitBlobOid(messageArtifact.bytes), `${label} message blob_oid does not match file bytes`);
  const liveCommands = new Map();
  for (const [index, row] of receipt.live_capture.command_evidence.entries()) {
    assertExactObjectKeys(row, ['command', 'exit_code', 'stdout', 'stderr'], `${label} live_capture command ${index}`);
    assertString(row.command, `${label} live_capture command ${index} command`);
    assert(row.exit_code === 0, `${label} live_capture command ${index} must exit 0`);
    const stdout = readReferencedArtifact(rootDir, row.stdout, `${label} live_capture command ${index} stdout`);
    const stderr = readReferencedArtifact(rootDir, row.stderr, `${label} live_capture command ${index} stderr`);
    liveCommands.set(row.command, {
      stdout: stdout.bytes.toString('utf8'),
      stderr: stderr.bytes.toString('utf8')
    });
  }
  const liveOutput = readReferencedJsonArtifact(rootDir, receipt.live_capture.verifier_output, `${label} live_capture verifier_output`);
  assertExactObjectKeys(liveOutput.value, ['remote_ref', 'fetched_tip_commit_sha', 'protocol', 'pins', 'message'], `${label} live_capture verifier_output payload`);
  assert(liveOutput.value.remote_ref === receipt.live_capture.remote_ref, `${label} live_capture verifier_output remote_ref is stale`);
  assert(liveOutput.value.fetched_tip_commit_sha === receipt.live_capture.fetched_tip_commit_sha, `${label} live_capture verifier_output fetched_tip_commit_sha is stale`);
  const liveFetch = [...liveCommands.entries()].find(([command]) => command.startsWith('git fetch '));
  const liveRevParse = [...liveCommands.entries()].find(([command]) => command.startsWith('git rev-parse ') && command.endsWith(receipt.live_capture.remote_ref));
  const liveLsTree = [...liveCommands.entries()].find(([command]) => command.startsWith(`git ls-tree -r ${receipt.live_capture.fetched_tip_commit_sha} -- `));
  const liveCatFiles = [...liveCommands.entries()].filter(([command]) => command.startsWith('git cat-file blob '));
  assert(liveFetch, `${label} live_capture is missing git fetch evidence`);
  assert(liveRevParse, `${label} live_capture is missing git rev-parse evidence`);
  assert(liveLsTree, `${label} live_capture is missing git ls-tree evidence`);
  assert(liveCatFiles.length === 3, `${label} live_capture must include exactly three git cat-file blob commands`);
  assertTextContains(liveRevParse[1].stdout, receipt.live_capture.fetched_tip_commit_sha, `${label} live rev-parse stdout`);
  assertTextContains(liveLsTree[1].stdout, receipt.protocol.tree_path, `${label} live ls-tree stdout`);
  assertTextContains(liveLsTree[1].stdout, receipt.pins.tree_path, `${label} live ls-tree stdout`);
  assertTextContains(liveLsTree[1].stdout, receipt.message.tree_path, `${label} live ls-tree stdout`);
  const expectedLiveFields = [
    ['protocol', receipt.protocol],
    ['pins', receipt.pins],
    ['message', receipt.message]
  ];
  for (const [field, reference] of expectedLiveFields) {
    assertExactObjectKeys(liveOutput.value[field], field === 'message' ? ['id', 'tree_path', 'blob_oid', 'byte_count', 'sha256'] : ['tree_path', 'blob_oid', 'byte_count', 'sha256'], `${label} live_capture verifier_output ${field}`);
    if (field === 'message') assert(liveOutput.value.message.id === receipt.message.id, `${label} live_capture verifier_output message ID is stale`);
    assert(liveOutput.value[field].tree_path === reference.tree_path, `${label} live_capture verifier_output ${field} tree_path is stale`);
    assert(liveOutput.value[field].blob_oid === reference.blob_oid, `${label} ${field} blob_oid does not match the recorded commit tree`);
    assert(liveOutput.value[field].byte_count === reference.byte_count, `${label} live_capture verifier_output ${field} byte_count is stale`);
    assert(liveOutput.value[field].sha256 === reference.sha256, `${label} live_capture verifier_output ${field} sha256 is stale`);
  }
  for (const reference of [receipt.protocol, receipt.pins, receipt.message]) {
    const matchingCatFile = liveCatFiles.find(([command]) => command === `git cat-file blob ${reference.blob_oid}`);
    assert(matchingCatFile, `${label} live_capture lacks git cat-file evidence for ${reference.tree_path}`);
  }
  assertExactObjectKeys(receipt.offline_replay, ['verified_at', 'observed_remote_tip_commit_sha', 'verifier_output'], `${label} offline_replay`);
  assertDateTime(receipt.offline_replay.verified_at, `${label} offline_replay verified_at`);
  assert(hasExactBaseCommit(receipt.offline_replay.observed_remote_tip_commit_sha), `${label} offline_replay lacks observed_remote_tip_commit_sha`);
  assert(receipt.offline_replay.observed_remote_tip_commit_sha !== receipt.live_capture.fetched_tip_commit_sha, `${label} offline_replay must be recorded after the remote tip advances`);
  const replayOutput = readReferencedJsonArtifact(rootDir, receipt.offline_replay.verifier_output, `${label} offline_replay verifier_output`);
  assertExactObjectKeys(replayOutput.value, ['observed_remote_tip_commit_sha', 'protocol', 'pins', 'message'], `${label} offline_replay verifier_output payload`);
  assert(replayOutput.value.observed_remote_tip_commit_sha === receipt.offline_replay.observed_remote_tip_commit_sha, `${label} offline_replay verifier_output observed_remote_tip_commit_sha is stale`);
  for (const [field, reference] of expectedLiveFields) {
    assertExactObjectKeys(replayOutput.value[field], field === 'message' ? ['id', 'byte_count', 'sha256'] : ['byte_count', 'sha256'], `${label} offline_replay verifier_output ${field}`);
    if (field === 'message') assert(replayOutput.value.message.id === receipt.message.id, `${label} offline_replay verifier_output message ID is stale`);
    assert(replayOutput.value[field].byte_count === reference.byte_count, `${label} offline_replay verifier_output ${field} byte_count is stale`);
    assert(replayOutput.value[field].sha256 === reference.sha256, `${label} offline_replay verifier_output ${field} sha256 is stale`);
  }
}

function validateEarlyPmHandoffState(rootDir, roadmap) {
  const byId = new Map(roadmap.workstreams.map((row) => [row.id, row]));
  const w0p = byId.get('W0P');
  assert(w0p, 'ROADMAP lacks W0P PM handoff receipt verification');
  for (const [milestoneId, rule] of Object.entries(PM_HANDOFF_ROW_RULES)) {
    const row = byId.get(milestoneId);
    assert(row, `ROADMAP lacks ${milestoneId}`);
    assert(row.external_ref === rule.external_ref, `${milestoneId} must cite ${rule.external_ref}`);
    if (row.status === 'complete') validatePmHandoffReceipt(rootDir, milestoneId, rule);
  }
  if (w0p.status !== 'complete') return;
  assert(byId.get('DA-C3')?.status === 'complete', 'W0P cannot complete before DA-C3 is complete');
  assert(byId.get('DA-A0008')?.status === 'complete', 'W0P cannot complete before DA-A0008 is complete');
  validatePmHandoffReceipt(rootDir, 'DA-C3', PM_HANDOFF_ROW_RULES['DA-C3'], 'W0P DA-C3 receipt');
  validatePmHandoffReceipt(rootDir, 'DA-A0008', PM_HANDOFF_ROW_RULES['DA-A0008'], 'W0P DA-A0008 receipt');
}

function assertFiveDealSet(value, label) {
  const dealIds = [...assertStringList(value, label)];
  assert(dealIds.length === 5, `${label} must contain exactly five deal IDs`);
  return dealIds.sort();
}

function assertReferencedFiveDealSet(candidateDealIds, value, label) {
  const referenced = assertFiveDealSet(value, label);
  assert(equalSets(referenced, candidateDealIds), `${label} differs from candidate deal_ids`);
}

function validateW8FiveDealCandidate(rootDir, candidate, label = 'candidate manifest') {
  assert(candidate && typeof candidate === 'object' && !Array.isArray(candidate), `${label} must be an object`);
  const candidateDealIds = assertFiveDealSet(candidate.deal_ids, `${label} deal_ids`);

  const workflowsArtifact = readReferencedJsonArtifact(rootDir, candidate.workflows_artifact, `${label} workflows_artifact`);
  assertExactFields(workflowsArtifact.value || {}, ['deal_ids', 'workflow_cases'], `${label} workflows_artifact`);
  assertReferencedFiveDealSet(candidateDealIds, workflowsArtifact.value.deal_ids, `${label} workflows_artifact deal_ids`);
  assert(Array.isArray(workflowsArtifact.value.workflow_cases), `${label} workflows_artifact workflow_cases must be an array`);
  for (const row of workflowsArtifact.value.workflow_cases) {
    assert(row && typeof row === 'object' && !Array.isArray(row), `${label} workflows_artifact workflow case must be an object`);
    if (Object.prototype.hasOwnProperty.call(row, 'deal_id')) {
      assert(typeof row.deal_id === 'string' && row.deal_id.length > 0, `${label} workflows_artifact workflow case deal_id is invalid`);
      assert(candidateDealIds.includes(row.deal_id), `${label} workflows_artifact workflow case deal_id ${row.deal_id} differs from candidate deal_ids`);
    }
  }

  const readinessArtifact = readReferencedJsonArtifact(rootDir, candidate.readiness_matrix_artifact, `${label} readiness_matrix_artifact`);
  assertExactFields(readinessArtifact.value || {}, ['deal_ids', 'modules'], `${label} readiness_matrix_artifact`);
  assertReferencedFiveDealSet(candidateDealIds, readinessArtifact.value.deal_ids, `${label} readiness_matrix_artifact deal_ids`);
  assert(Array.isArray(readinessArtifact.value.modules), `${label} readiness_matrix_artifact modules must be an array`);
  const readinessPairs = new Set();
  const requiredModuleIds = new Set();
  for (const row of readinessArtifact.value.modules) {
    assertExactFields(row || {}, ['deal_id', 'module_id', 'readiness_state'], `${label} readiness_matrix_artifact module row`);
    assert(candidateDealIds.includes(row.deal_id), `${label} readiness_matrix_artifact module row deal_id ${row.deal_id} differs from candidate deal_ids`);
    assert(typeof row.module_id === 'string' && row.module_id.length > 0, `${label} readiness_matrix_artifact module row lacks module_id`);
    assert(row.readiness_state === 'ready', `${label} readiness_matrix_artifact ${row.deal_id}/${row.module_id} is not ready`);
    const pair = `${row.deal_id}::${row.module_id}`;
    assert(!readinessPairs.has(pair), `${label} readiness_matrix_artifact duplicates ${row.deal_id}/${row.module_id}`);
    readinessPairs.add(pair);
    requiredModuleIds.add(row.module_id);
  }
  assert(requiredModuleIds.size > 0, `${label} readiness_matrix_artifact must contain at least one required module`);
  for (const dealId of candidateDealIds) {
    for (const moduleId of requiredModuleIds) {
      assert(readinessPairs.has(`${dealId}::${moduleId}`), `${label} readiness_matrix_artifact lacks ready row for ${dealId}/${moduleId}`);
    }
  }

  const measurementsArtifact = readReferencedJsonArtifact(rootDir, candidate.measurements_artifact, `${label} measurements_artifact`);
  assertExactFields(measurementsArtifact.value || {}, ['deal_ids', 'measured_values'], `${label} measurements_artifact`);
  assertReferencedFiveDealSet(candidateDealIds, measurementsArtifact.value.deal_ids, `${label} measurements_artifact deal_ids`);

  const forecastArtifact = readReferencedJsonArtifact(rootDir, candidate.forecast_artifact, `${label} forecast_artifact`);
  assertExactFields(forecastArtifact.value || {}, ['deal_ids', 'forecast_inputs'], `${label} forecast_artifact`);
  assertReferencedFiveDealSet(candidateDealIds, forecastArtifact.value.deal_ids, `${label} forecast_artifact deal_ids`);

  readReferencedArtifact(rootDir, candidate.adversarial_review_artifact, `${label} adversarial_review_artifact`);

  const closeoutArtifact = readReferencedJsonArtifact(rootDir, candidate.closeout_artifact, `${label} closeout_artifact`);
  assertExactFields(closeoutArtifact.value || {}, ['deal_ids', 'closeout_state', 'open_findings'], `${label} closeout_artifact`);
  assertReferencedFiveDealSet(candidateDealIds, closeoutArtifact.value.deal_ids, `${label} closeout_artifact deal_ids`);
  assert(closeoutArtifact.value.closeout_state === 'pass', `${label} closeout_artifact closeout_state must be pass`);
  assertExactFields(closeoutArtifact.value.open_findings || {}, ['critical', 'high', 'medium', 'low'], `${label} closeout_artifact open_findings`);
  for (const field of ['critical', 'high', 'medium', 'low']) {
    assert(Number.isInteger(closeoutArtifact.value.open_findings[field]) && closeoutArtifact.value.open_findings[field] >= 0, `${label} closeout_artifact ${field} finding count is invalid`);
  }
  assert(closeoutArtifact.value.open_findings.critical === 0, `${label} closeout_artifact critical findings must be zero`);
  assert(closeoutArtifact.value.open_findings.high === 0, `${label} closeout_artifact high findings must be zero`);

  assert(Array.isArray(candidate.run_receipt_artifacts), `${label} run_receipt_artifacts must be an array`);
  const runReceiptArtifacts = candidate.run_receipt_artifacts.map((reference, index) => {
    const artifact = readReferencedJsonArtifact(rootDir, reference, `${label} run_receipt_artifact ${index + 1}`);
    if (Array.isArray(artifact.value?.deal_ids)) {
      assertReferencedFiveDealSet(candidateDealIds, artifact.value.deal_ids, `${label} run_receipt_artifact ${index + 1} deal_ids`);
    }
    return { path: reference.path, digest: reference.digest };
  });

  assert(candidate.closeout_state === 'pass', `${label} closeout_state must be pass`);
  return {
    deal_ids: candidateDealIds,
    workflows_artifact: {
      path: candidate.workflows_artifact.path,
      digest: candidate.workflows_artifact.digest
    },
    readiness_matrix_artifact: {
      path: candidate.readiness_matrix_artifact.path,
      digest: candidate.readiness_matrix_artifact.digest
    },
    measurements_artifact: {
      path: candidate.measurements_artifact.path,
      digest: candidate.measurements_artifact.digest
    },
    forecast_artifact: {
      path: candidate.forecast_artifact.path,
      digest: candidate.forecast_artifact.digest
    },
    adversarial_review_artifact: {
      path: candidate.adversarial_review_artifact.path,
      digest: candidate.adversarial_review_artifact.digest
    },
    closeout_artifact: {
      path: candidate.closeout_artifact.path,
      digest: candidate.closeout_artifact.digest
    },
    run_receipt_artifacts: runReceiptArtifacts,
    code_release_identities: normalizeIdentityRows(candidate.code_release_identities, `${label} code_release_identities`),
    data_release_identities: normalizeIdentityRows(candidate.data_release_identities, `${label} data_release_identities`),
    module_release_identities: normalizeIdentityRows(candidate.module_release_identities, `${label} module_release_identities`),
    required_workflow_case_ids: normalizeRequiredCaseIds(candidate, `${label}`),
    closeout_state: candidate.closeout_state
  };
}

function candidateIdFromW8FiveDealManifest(rootDir, candidate, label = 'candidate manifest') {
  const normalized = validateW8FiveDealCandidate(rootDir, candidate, label);
  return sha256Digest(Buffer.from(JSON.stringify(normalized)));
}

function normalizeDealIdsFromRows(rows, idField, label) {
  assert(Array.isArray(rows), `${label} must be an array`);
  const seen = new Set();
  for (const row of rows) {
    assert(row && typeof row === 'object' && !Array.isArray(row), `${label} row must be an object`);
    assert(typeof row[idField] === 'string' && row[idField].length > 0, `${label} row lacks ${idField}`);
    assert(!seen.has(row[idField]), `${label} contains duplicate deal ID ${row[idField]}`);
    seen.add(row[idField]);
  }
  return [...seen].sort();
}

function validateW10Fixed50Candidate(rootDir, candidate, label = 'candidate manifest') {
  assert(candidate && typeof candidate === 'object' && !Array.isArray(candidate), `${label} must be an object`);
  const dealIds = [...assertStringList(candidate.deal_ids, `${label} deal_ids`)];
  assert(dealIds.length === 50, `${label} deal_ids must contain exactly 50 deal IDs`);
  const candidateDealIds = [...dealIds].sort();

  const selectionArtifact = readReferencedJsonArtifact(rootDir, candidate.w6a_selection_artifact, `${label} w6a_selection_artifact`);
  assertExactFields(selectionArtifact.value || {}, ['deal_ids'], `${label} w6a_selection_artifact`);
  const selectionDealIds = [...assertStringList(selectionArtifact.value.deal_ids, `${label} w6a_selection_artifact deal_ids`)].sort();
  assert(equalSets(selectionDealIds, candidateDealIds), `${label} W6A selection artefact deal IDs differ from candidate deal_ids`);

  const w9LedgerArtifact = readReferencedJsonArtifact(rootDir, candidate.w9_reconciled_ledger_artifact, `${label} w9_reconciled_ledger_artifact`);
  assertExactFields(w9LedgerArtifact.value || {}, ['deals'], `${label} w9_reconciled_ledger_artifact`);
  const ledgerDealIds = normalizeDealIdsFromRows(w9LedgerArtifact.value.deals, 'deal_id', `${label} w9_reconciled_ledger_artifact deals`);
  assert(equalSets(ledgerDealIds, candidateDealIds), `${label} W9 reconciled ledger artefact deal IDs differ from candidate deal_ids`);

  const readinessArtifact = readReferencedJsonArtifact(rootDir, candidate.module_readiness_artifact, `${label} module_readiness_artifact`);
  assertExactFields(readinessArtifact.value || {}, ['required_module_ids', 'readiness'], `${label} module_readiness_artifact`);
  const requiredModuleIds = [...assertStringList(readinessArtifact.value.required_module_ids, `${label} module_readiness_artifact required_module_ids`)].sort();
  assert(requiredModuleIds.length > 0, `${label} module_readiness_artifact required_module_ids must not be empty`);
  assert(Array.isArray(readinessArtifact.value.readiness), `${label} module_readiness_artifact readiness must be an array`);
  const readinessPairs = new Set();
  const readinessDealIds = new Set();
  for (const row of readinessArtifact.value.readiness) {
    assertExactFields(row || {}, ['deal_id', 'module_id', 'state'], `${label} module_readiness_artifact readiness row`);
    assert(typeof row.deal_id === 'string' && row.deal_id.length > 0, `${label} module_readiness_artifact readiness row lacks deal_id`);
    assert(candidateDealIds.includes(row.deal_id), `${label} module_readiness_artifact names deal ${row.deal_id} outside candidate deal_ids`);
    assert(typeof row.module_id === 'string' && row.module_id.length > 0, `${label} module_readiness_artifact readiness row lacks module_id`);
    assert(requiredModuleIds.includes(row.module_id), `${label} module_readiness_artifact names module ${row.module_id} outside required_module_ids`);
    assert(row.state === 'ready', `${label} module_readiness_artifact ${row.deal_id}/${row.module_id} is not ready`);
    const pair = `${row.deal_id}::${row.module_id}`;
    assert(!readinessPairs.has(pair), `${label} module_readiness_artifact duplicates ${row.deal_id}/${row.module_id}`);
    readinessPairs.add(pair);
    readinessDealIds.add(row.deal_id);
  }
  assert(equalSets([...readinessDealIds].sort(), candidateDealIds), `${label} module_readiness_artifact deal IDs differ from candidate deal_ids`);
  for (const dealId of candidateDealIds) {
    for (const moduleId of requiredModuleIds) {
      assert(readinessPairs.has(`${dealId}::${moduleId}`), `${label} module_readiness_artifact lacks ready row for ${dealId}/${moduleId}`);
    }
  }

  return {
    deal_ids: candidateDealIds,
    w6a_selection_artifact: {
      path: candidate.w6a_selection_artifact.path,
      digest: candidate.w6a_selection_artifact.digest
    },
    w9_reconciled_ledger_artifact: {
      path: candidate.w9_reconciled_ledger_artifact.path,
      digest: candidate.w9_reconciled_ledger_artifact.digest
    },
    module_readiness_artifact: {
      path: candidate.module_readiness_artifact.path,
      digest: candidate.module_readiness_artifact.digest
    },
    w9_release_identities: normalizeIdentityRows(candidate.w9_release_identities, `${label} w9_release_identities`),
    code_release_identities: normalizeIdentityRows(candidate.code_release_identities, `${label} code_release_identities`),
    data_release_identities: normalizeIdentityRows(candidate.data_release_identities, `${label} data_release_identities`),
    module_release_identities: normalizeIdentityRows(candidate.module_release_identities, `${label} module_release_identities`),
    deal_terms_package_identities: normalizeIdentityRows(candidate.deal_terms_package_identities, `${label} deal_terms_package_identities`),
    required_surface_case_ids: normalizeRequiredCaseIds(candidate, `${label}`)
  };
}

function candidateIdFromW10Fixed50Manifest(rootDir, candidate, label = 'candidate manifest') {
  const normalized = validateW10Fixed50Candidate(rootDir, candidate, label);
  return sha256Digest(Buffer.from(JSON.stringify(normalized)));
}

const W10_APPROVAL_CASE_IDS = [
  'overview',
  'documents',
  'deal-terms',
  'sale-process',
  'opinions-projections',
  'management-interests',
  'search',
  'comparison',
  'evidence',
  'corrections',
  'status',
  'admin',
  'security',
  'whole-corpus-integrity'
];

const W10_SMOKE_CASE_IDS = ['search', 'comparison', 'deal-review', 'evidence', 'corrections', 'status', 'admin'];

function readW10Schema(name) {
  return readJson(path.resolve(__dirname, '..', 'docs/reports', name));
}

function readPublicReportSchema(name) {
  return readJson(path.resolve(__dirname, '..', 'docs/reports', name));
}

function artifactReference(reference) {
  return { path: reference.path, digest: reference.digest };
}

function canonicalDigestWithoutField(value, field) {
  const payload = { ...value };
  delete payload[field];
  return sha256Digest(Buffer.from(JSON.stringify(payload)));
}

function assertExactStringSet(actual, expected, label) {
  const actualSet = [...assertStringList(actual, label)].sort();
  const expectedSet = [...expected].sort();
  assert(equalSets(actualSet, expectedSet), `${label} differs from the required exact set`);
  return actualSet;
}

function assertExact50(value, label) {
  const ids = [...assertStringList(value, label)].sort();
  assert(ids.length === 50, `${label} must contain exactly 50 deal IDs`);
  return ids;
}

function selectionMemberIds(value, label) {
  const rows = Array.isArray(value?.candidate_member_ids) ? value.candidate_member_ids : value?.transactions;
  assert(Array.isArray(rows), `${label} must contain candidate_member_ids or transactions`);
  return [...assertStringList(rows.map((row, index) => {
    if (typeof row === 'string') return row;
    assert(row && typeof row === 'object' && !Array.isArray(row), `${label} member ${index + 1} is invalid`);
    const id = row.member_id || row.transaction_id || row.slug;
    assert(typeof id === 'string' && id.length > 0, `${label} member ${index + 1} lacks a stable ID`);
    return id;
  }), `${label} members`)].sort();
}

function validateW10ApprovalCaseCatalogue(rootDir, label = 'W10 approval-case catalogue', requireApproved = false) {
  const relativePath = 'docs/reports/w10-approval-case-catalogue.v1.json';
  const absolutePath = assertRegularFileInsideRoot(rootDir, relativePath, `${label} file`);
  const bytes = fs.readFileSync(absolutePath);
  const value = JSON.parse(bytes.toString('utf8'));
  validateWithSchema(readW10Schema('w10-approval-case-catalogue.schema.json'), value, label);
  const featuresArtifact = readReferencedJsonArtifact(rootDir, value.proof_features_source, `${label} proof_features_source`);
  assert(value.proof_features_source.path === 'docs/core/FEATURES.json', `${label} FEATURES path is not canonical`);
  const proofFeatures = normalizeProofFeatureStatuses(featuresArtifact.value, `${label} FEATURES`);
  const requiredFeatureIds = proofFeatures.filter((row) => row.status !== 'retired').map((row) => row.id);
  if (requireApproved) {
    const proposed = proofFeatures.filter((row) => row.status === 'proposed');
    assert(proposed.length === 0, `${label} cannot enter W10 execution while proof feature ${proposed[0]?.id} is proposed`);
  }
  const caseIds = assertExactStringSet(value.cases.map((row) => row.approval_case_id), W10_APPROVAL_CASE_IDS, `${label} case IDs`);
  assert(value.cases.every((row) => row.required === true), `${label} contains an optional approval case`);
  const wholeCorpus = value.cases.find((row) => row.approval_case_id === 'whole-corpus-integrity');
  assertExactStringSet(wholeCorpus.feature_ids, requiredFeatureIds, `${label} whole-corpus feature IDs`);
  const coveredFeatureIds = [...new Set(value.cases.flatMap((row) => row.feature_ids))].sort();
  assertExactStringSet(coveredFeatureIds, requiredFeatureIds, `${label} covered feature IDs`);
  return {
    reference: { path: relativePath, digest: sha256Digest(bytes) },
    case_ids: caseIds,
    feature_ids: [...requiredFeatureIds].sort()
  };
}

function validateW10FeatureReadiness(rootDir, reference, dealIds, catalogue, label = 'W10 feature readiness') {
  assert(reference?.path === 'docs/reports/internal-proof-feature-readiness.json', `${label} path is not canonical`);
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  validateWithSchema(readW10Schema('w10-feature-readiness.schema.json'), artifact.value, label);
  assertSameArtifactReference(artifact.value.features_source, readJson(path.join(rootDir, 'docs/reports/w10-approval-case-catalogue.v1.json')).proof_features_source, `${label} FEATURES reference`);
  assertSameArtifactReference(artifact.value.approval_case_catalogue, catalogue.reference, `${label} approval-case catalogue`);
  assert(artifact.value.w9_completion_evidence.path === 'docs/reports/w9-completion-evidence.json', `${label} W9 completion path is not canonical`);
  readReferencedArtifact(rootDir, artifact.value.w9_completion_evidence, `${label} W9 completion evidence`);
  const exactDeals = assertExact50(artifact.value.deal_ids, `${label} deal_ids`);
  assert(equalSets(exactDeals, dealIds), `${label} deal IDs differ from the frozen W9 50`);
  const featureIds = assertExactStringSet(artifact.value.required_proof_feature_ids, catalogue.feature_ids, `${label} required proof feature IDs`);
  const pairs = new Set();
  for (const row of artifact.value.readiness) {
    assert(exactDeals.includes(row.deal_id), `${label} names deal ${row.deal_id} outside the frozen 50`);
    assert(featureIds.includes(row.feature_id), `${label} names feature ${row.feature_id} outside the approved proof set`);
    assert(row.state === 'ready', `${label} ${row.deal_id}/${row.feature_id} is not ready`);
    const pair = `${row.deal_id}::${row.feature_id}`;
    assert(!pairs.has(pair), `${label} duplicates ${pair}`);
    readReferencedArtifact(rootDir, row.evidence, `${label} ${pair} evidence`);
    pairs.add(pair);
  }
  for (const dealId of exactDeals) {
    for (const featureId of featureIds) {
      assert(pairs.has(`${dealId}::${featureId}`), `${label} lacks ready pair ${dealId}/${featureId}`);
    }
  }
  assert(pairs.size === exactDeals.length * featureIds.length, `${label} has unexpected readiness pairs`);
  return { reference: artifactReference(reference), deal_ids: exactDeals, feature_ids: featureIds, ready_pairs: pairs.size };
}

function validateGateReceiptBinding(rootDir, binding, label) {
  const artifact = readReferencedJsonArtifact(rootDir, { path: binding.path, digest: `sha256:${binding.sha256}` }, label);
  assert(artifact.bytes.length === binding.bytes, `${label} byte count is stale`);
  const schemas = [artifact.value?.schema, artifact.value?.schema_version, artifact.value?.$schema]
    .filter((value) => value !== undefined)
    .map(String);
  assert(schemas.includes(binding.schema), `${label} schema differs from the bound record`);
  const recordId = artifact.value?.record_id || artifact.value?.receipt_id || artifact.value?.decision_id || artifact.value?.id;
  assert(recordId === binding.record_id, `${label} record ID differs from the bound record`);
  return artifact;
}

function validatePrecedentMachineGateReceipt(rootDir, reference, expectedMilestoneId, label) {
  assert(reference.path.startsWith(`docs/reports/external-delivery-receipts/${expectedMilestoneId}/`), `${label} path is outside the ${expectedMilestoneId} receipt namespace`);
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  validateWithSchema(readW10Schema('w10-precedent-machine-gate-receipt.schema.json'), artifact.value, label);
  assert(artifact.value.milestone_id === expectedMilestoneId, `${label} names milestone ${artifact.value.milestone_id}`);
  assert(artifact.value.outcome === 'PASSED', `${label} outcome is ${artifact.value.outcome}, not PASSED`);
  const governing = validateGateReceiptBinding(rootDir, artifact.value.governing_binding, `${label} governing binding`);
  assert(artifact.value.evidence_digest === artifact.value.governing_binding.sha256, `${label} evidence_digest differs from the governing record SHA-256`);
  assert(governing.value.milestone_id === artifact.value.milestone_id, `${label} milestone differs from the governing record`);
  assert(governing.value.outcome === artifact.value.outcome, `${label} outcome differs from the governing record`);
  assert(governing.value.producer_commit?.sha === artifact.value.producer_commit.sha && governing.value.producer_commit?.branch === artifact.value.producer_commit.branch, `${label} producer commit differs from the governing record`);
  if (artifact.value.superseded_milestone_receipt !== null) {
    validateGateReceiptBinding(rootDir, artifact.value.superseded_milestone_receipt, `${label} superseded receipt`);
  }
  if (['DA-LG', 'DA-PA'].includes(expectedMilestoneId)) {
    assert(typeof artifact.value.ben_approval_id === 'string' && artifact.value.ben_approval_id.length > 0, `${label} lacks ben_approval_id`);
    assert(governing.value.ben_approval_id === artifact.value.ben_approval_id, `${label} ben_approval_id differs from the governing record`);
  } else {
    assert(!Object.prototype.hasOwnProperty.call(artifact.value, 'ben_approval_id'), `${label} must not carry ben_approval_id`);
  }
  return { reference: artifactReference(reference), value: artifact.value };
}

function validateDaI50MilestoneEvidence(rootDir, reference, label = 'DA-I50 milestone evidence') {
  return validatePrecedentMachineGateReceipt(rootDir, reference, 'DA-I50', label);
}

function validateDaR50PackageReceipt(rootDir, reference, dealIds, roadmap, daI50Reference, label = 'DA-R50 package receipt') {
  const normalized = validatePinnedExternalReleases(
    rootDir,
    [{ dependency_id: 'DA-R50', receipt: reference }],
    { id: 'W10', completion_requires: ['DA-R50'] },
    roadmap,
    label
  );
  assert(equalSets(normalized[0].package_deal_ids, dealIds), `${label} package deal IDs differ from the frozen W9 50`);
  const receipt = readReferencedJsonArtifact(rootDir, reference, label).value;
  const coordination = receipt.coordination_evidence || {};
  assert(/^[0-9a-f]{40}$/.test(coordination.producer_commit_sha || ''), `${label} lacks a producer commit SHA`);
  assert(typeof coordination.producer_branch === 'string' && coordination.producer_branch.length > 0, `${label} lacks a producer branch`);
  const packageBinding = receipt.package_binding || {};
  for (const field of ['release_manifest_id', 'release_state', 'corpus_id']) {
    assert(typeof packageBinding[field] === 'string' && packageBinding[field].length > 0, `${label} package lacks ${field}`);
  }
  assert(Number.isInteger(packageBinding.release_sequence) && packageBinding.release_sequence > 0, `${label} package lacks a positive release_sequence`);
  assert(packageBinding.supersedes_receipt_id === null || /^sha256:[0-9a-f]{64}$/.test(packageBinding.supersedes_receipt_id || ''), `${label} package has invalid supersedes_receipt_id`);
  assert(packageBinding.release_state === receipt.producer_release_state?.state, `${label} package release_state differs from producer release state`);
  const packageArtifact = readReferencedJsonArtifact(rootDir, { path: packageBinding.package_path, digest: `sha256:${packageBinding.package_sha256}` }, `${label} package manifest`);
  assert(packageArtifact.value.release_manifest_id === packageBinding.release_manifest_id, `${label} release_manifest_id differs from the package manifest`);
  assert(String(packageArtifact.value.schema_version) === packageBinding.package_schema_version, `${label} schema differs from the package manifest`);
  assert(packageArtifact.value.release_state === packageBinding.release_state, `${label} release_state differs from the package manifest`);
  assert(packageArtifact.value.corpus_id === packageBinding.corpus_id, `${label} corpus_id differs from the package manifest`);
  assert(packageArtifact.value.transaction_count === packageBinding.canonical_deal_count, `${label} transaction count differs from the package manifest`);
  assert(equalSets(assertExact50(packageArtifact.value.deal_ids, `${label} package manifest deal_ids`), dealIds), `${label} package manifest deal IDs differ from the frozen W9 50`);
  assert(packageArtifact.value.producer_commit_sha === coordination.producer_commit_sha, `${label} producer commit differs from the package manifest`);
  assert(packageArtifact.value.release_sequence === packageBinding.release_sequence, `${label} release sequence differs from the package manifest`);
  assert(packageArtifact.value.supersedes_receipt_id === packageBinding.supersedes_receipt_id, `${label} supersedes receipt differs from the package manifest`);
  assert(Array.isArray(packageBinding.listed_files) && packageBinding.listed_files.length > 0, `${label} package has no listed files`);
  const listedPaths = new Set();
  for (const [index, file] of packageBinding.listed_files.entries()) {
    assertExactFields(file || {}, ['path', 'sha256'], `${label} listed file ${index + 1}`);
    assert(!listedPaths.has(file.path), `${label} duplicates listed file ${file.path}`);
    listedPaths.add(file.path);
    readReferencedArtifact(rootDir, { path: file.path, digest: `sha256:${file.sha256}` }, `${label} listed file ${file.path}`);
  }
  assert(listedPaths.has(packageBinding.package_path), `${label} listed files omit the package path`);
  const expectedGateRoles = {
    'DA-C50': 'shared_50_admission',
    'DA-I50': 'internal_cutover',
    'DA-LG': 'shared_50_legal_gate_rerun'
  };
  assert(Array.isArray(packageBinding.permitting_gate_bindings), `${label} package lacks permitting_gate_bindings`);
  assertExactStringSet(packageBinding.permitting_gate_bindings.map((row) => row.milestone_id), Object.keys(expectedGateRoles), `${label} permitting gate IDs`);
  for (const gate of packageBinding.permitting_gate_bindings) {
    assertExactFields(gate, ['milestone_id', 'role', 'receipt'], `${label} permitting gate ${gate.milestone_id}`);
    assert(gate.role === expectedGateRoles[gate.milestone_id], `${label} permitting gate ${gate.milestone_id} has wrong role`);
    if (gate.milestone_id === 'DA-I50') assertSameArtifactReference(gate.receipt, daI50Reference, `${label} DA-I50 permitting receipt`);
    validatePrecedentMachineGateReceipt(rootDir, gate.receipt, gate.milestone_id, `${label} permitting gate ${gate.milestone_id}`);
  }
  return {
    ...normalized[0],
    corpus_id: packageBinding.corpus_id,
    release_manifest_id: packageBinding.release_manifest_id,
    release_sequence: packageBinding.release_sequence,
    producer_commit_sha: coordination.producer_commit_sha
  };
}

function assertGitCommitExists(rootDir, commit, label) {
  try {
    childProcess.execFileSync('git', ['-C', rootDir, 'cat-file', '-e', `${commit}^{commit}`], { stdio: 'ignore' });
  } catch {
    throw new Error(`${label} code_commit does not resolve to a repository commit`);
  }
}

function validateW10FrozenBuild(rootDir, candidate, roadmap, label = 'W10 frozen build') {
  validateWithSchema(readW10Schema('w10-frozen-build.schema.json'), candidate, label);
  const w9 = roadmap?.workstreams?.find((row) => row.id === 'W9');
  assert(w9?.status === 'complete', `${label} requires W9 status complete`);
  validateGeneratedChildrenCompletion(rootDir, roadmap);
  const catalogue = validateW10ApprovalCaseCatalogue(rootDir, `${label} catalogue`, true);
  assertSameArtifactReference(candidate.approval_case_catalogue, catalogue.reference, `${label} catalogue reference`);
  const features = readReferencedJsonArtifact(rootDir, candidate.features_source, `${label} FEATURES`);
  assert(candidate.features_source.path === 'docs/core/FEATURES.json', `${label} FEATURES path is not canonical`);
  assertExactStringSet(
    normalizeProofFeatureStatuses(features.value, `${label} FEATURES`).filter((row) => row.status === 'approved').map((row) => row.id),
    catalogue.feature_ids,
    `${label} approved proof features`
  );
  const universe = validateGeneratedUniverse(rootDir, candidate.w9_frozen_universe, w9, roadmap, `${label} W9 frozen universe`);
  const dealIds = [...universe.included].sort();
  assert(dealIds.length === 50, `${label} W9 frozen universe does not contain exactly 50 included members`);
  assert(equalSets(assertExact50(candidate.deal_ids, `${label} deal_ids`), dealIds), `${label} deal IDs differ from W9`);
  const selection = readReferencedJsonArtifact(rootDir, candidate.w6a_selection, `${label} W6A selection`);
  assert(candidate.w6a_selection.path === 'db/crosswalk/proof-corpus-selection.json', `${label} W6A selection path is not canonical`);
  assertSameArtifactReference(candidate.w6a_selection, readReferencedJsonArtifact(rootDir, candidate.w9_frozen_universe, `${label} W9 universe binding`).value.source, `${label} W6A/W9 source binding`);
  assert(equalSets(selectionMemberIds(selection.value, `${label} W6A selection`), dealIds), `${label} W6A selection differs from W9 included members`);
  const plan = readReferencedJsonArtifact(rootDir, candidate.w9_tranche_plan, `${label} W9 tranche plan`);
  assert(candidate.w9_tranche_plan.path === 'docs/reports/w9-tranche-plan.json', `${label} W9 tranche plan path is not canonical`);
  assertSameArtifactReference(plan.value.universe, candidate.w9_frozen_universe, `${label} W9 plan universe`);
  const completion = readReferencedJsonArtifact(rootDir, candidate.w9_completion_evidence, `${label} W9 completion evidence`);
  assert(candidate.w9_completion_evidence.path === 'docs/reports/w9-completion-evidence.json', `${label} W9 completion path is not canonical`);
  assertSameArtifactReference(completion.value.universe, candidate.w9_frozen_universe, `${label} W9 completion universe`);
  assert(completion.value.plan_path === candidate.w9_tranche_plan.path && completion.value.plan_digest === candidate.w9_tranche_plan.digest, `${label} W9 completion plan binding differs`);
  const processing = readReferencedJsonArtifact(rootDir, candidate.w9_processing_ledger, `${label} W9 processing ledger`);
  assert(candidate.w9_processing_ledger.path === 'docs/reports/fixed-50-processing-ledger.json', `${label} W9 processing ledger path is not canonical`);
  assert(equalSets(normalizeDealIdsFromRows(processing.value.deals, 'deal_id', `${label} W9 processing deals`), dealIds), `${label} W9 processing ledger differs from frozen members`);
  const review = readReferencedJsonArtifact(rootDir, candidate.w9_review_ledger, `${label} W9 review ledger`);
  assert(candidate.w9_review_ledger.path === 'docs/reports/fixed-50-review-ledger.json', `${label} W9 review ledger path is not canonical`);
  assert(Array.isArray(review.value.deals), `${label} W9 review ledger must contain deals`);
  for (const row of review.value.deals) assert(dealIds.includes(row.deal_id), `${label} W9 review ledger names out-of-universe deal ${row.deal_id}`);
  const readiness = validateW10FeatureReadiness(rootDir, candidate.feature_readiness, dealIds, catalogue, `${label} feature readiness`);
  assertGitCommitExists(rootDir, candidate.code_commit, label);
  const artifactIds = new Set();
  const artifactKinds = new Set();
  const releaseArtifacts = candidate.release_artifacts.map((row) => {
    assert(!artifactIds.has(row.id), `${label} duplicates release artefact ID ${row.id}`);
    artifactIds.add(row.id);
    artifactKinds.add(row.kind);
    readReferencedArtifact(rootDir, { path: row.path, digest: row.digest }, `${label} release artefact ${row.id}`);
    return { id: row.id, kind: row.kind, path: row.path, digest: row.digest };
  }).sort((left, right) => left.id.localeCompare(right.id));
  assertExactStringSet([...artifactKinds], ['code', 'data', 'module'], `${label} release artefact kinds`);
  validateDaI50MilestoneEvidence(rootDir, candidate.external_receipts['DA-I50'], `${label} DA-I50 evidence`);
  const daR50 = validateDaR50PackageReceipt(rootDir, candidate.external_receipts['DA-R50'], dealIds, roadmap, candidate.external_receipts['DA-I50'], `${label} DA-R50 receipt`);
  return {
    deal_ids: dealIds,
    feature_ids: readiness.feature_ids,
    code_commit: candidate.code_commit,
    release_artifacts: releaseArtifacts,
    references: {
      features_source: artifactReference(candidate.features_source),
      approval_case_catalogue: artifactReference(candidate.approval_case_catalogue),
      w6a_selection: artifactReference(candidate.w6a_selection),
      w9_frozen_universe: artifactReference(candidate.w9_frozen_universe),
      w9_tranche_plan: artifactReference(candidate.w9_tranche_plan),
      w9_processing_ledger: artifactReference(candidate.w9_processing_ledger),
      w9_review_ledger: artifactReference(candidate.w9_review_ledger),
      w9_completion_evidence: artifactReference(candidate.w9_completion_evidence),
      feature_readiness: artifactReference(candidate.feature_readiness),
      da_i50: artifactReference(candidate.external_receipts['DA-I50']),
      da_r50: artifactReference(candidate.external_receipts['DA-R50'])
    },
    da_r50_package_deal_ids: daR50.package_deal_ids,
    da_r50_corpus_id: daR50.corpus_id,
    da_r50_release_manifest_id: daR50.release_manifest_id,
    da_r50_release_sequence: daR50.release_sequence,
    da_r50_producer_commit_sha: daR50.producer_commit_sha
  };
}

function candidateIdFromW10FrozenBuild(rootDir, candidate, roadmap, label = 'W10 frozen build') {
  return sha256Digest(Buffer.from(JSON.stringify(validateW10FrozenBuild(rootDir, candidate, roadmap, label))));
}

function validateW10SmokeResults(rootDir, reference, frozen, label = 'W10 smoke results') {
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  validateWithSchema(readW10Schema('w10-smoke-results.schema.json'), artifact.value, label);
  assert(artifact.value.candidate_id === frozen.candidate_id, `${label} candidate ID differs from the frozen build`);
  assertSameArtifactReference(artifact.value.frozen_build, frozen.reference, `${label} frozen build`);
  assert(artifact.value.code_commit === frozen.value.code_commit, `${label} code commit differs from the frozen build`);
  assert(equalSets(assertExact50(artifact.value.deal_ids, `${label} deal_ids`), frozen.value.deal_ids), `${label} deal IDs differ from the frozen build`);
  assertExactStringSet(artifact.value.cases.map((row) => row.smoke_case_id), W10_SMOKE_CASE_IDS, `${label} case IDs`);
  for (const row of artifact.value.cases) {
    assert(row.status === 'pass', `${label} case ${row.smoke_case_id} did not pass`);
    assert(equalSets(assertExact50(row.covered_deal_ids, `${label} ${row.smoke_case_id} covered deals`), frozen.value.deal_ids), `${label} ${row.smoke_case_id} does not cover the frozen 50`);
    readReferencedArtifact(rootDir, row.deterministic_evidence, `${label} ${row.smoke_case_id} deterministic evidence`);
    readReferencedArtifact(rootDir, row.live_evidence, `${label} ${row.smoke_case_id} live evidence`);
  }
  assert(artifact.value.result === 'pass', `${label} result is not pass`);
  return { reference: artifactReference(reference), value: artifact.value };
}

function validateW10AdversarialResult(rootDir, reference, frozen, smoke, label = 'W10 adversarial result') {
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  validateWithSchema(readW10Schema('w10-adversarial-result.schema.json'), artifact.value, label);
  assert(artifact.value.candidate_id === frozen.candidate_id, `${label} candidate ID differs from the frozen build`);
  assertSameArtifactReference(artifact.value.frozen_build, frozen.reference, `${label} frozen build`);
  assertSameArtifactReference(artifact.value.smoke_results, smoke.reference, `${label} smoke results`);
  const ids = new Set();
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const finding of artifact.value.findings) {
    assert(!ids.has(finding.finding_id), `${label} duplicates finding ${finding.finding_id}`);
    ids.add(finding.finding_id);
    if (finding.state === 'open') counts[finding.severity] += 1;
    if (['critical', 'high'].includes(finding.severity)) assert(finding.state !== 'accepted_risk', `${label} ${finding.finding_id} cannot accept ${finding.severity} risk`);
    if (finding.state === 'repaired') readReferencedArtifact(rootDir, finding.evidence, `${label} ${finding.finding_id} repair evidence`);
    if (finding.state === 'accepted_risk') assert(typeof finding.accepted_risk_reason === 'string' && finding.accepted_risk_reason.length > 0, `${label} ${finding.finding_id} lacks accepted-risk reason`);
  }
  for (const severity of Object.keys(counts)) assert(artifact.value.open_findings[severity] === counts[severity], `${label} ${severity} open count is stale`);
  assert(artifact.value.result === 'pass', `${label} result is not pass`);
  assert(counts.critical === 0 && counts.high === 0, `${label} has open critical or high findings`);
  return { reference: artifactReference(reference), value: artifact.value, open_findings: counts };
}

function validateW10ScheduleReserve(rootDir, reference, frozen, label = 'W10 schedule reserve') {
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  validateWithSchema(readW10Schema('w10-schedule-reserve.schema.json'), artifact.value, label);
  assert(artifact.value.candidate_id === frozen.candidate_id, `${label} candidate ID differs from the frozen build`);
  for (const [index, basis] of artifact.value.basis_artifacts.entries()) readReferencedArtifact(rootDir, basis, `${label} basis ${index + 1}`);
  return { reference: artifactReference(reference), value: artifact.value };
}

function validateW10WorkflowResults(rootDir, reference, frozen, catalogue, label = 'W10 workflow results') {
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  validateWithSchema(readW10Schema('w10-workflow-results.schema.json'), artifact.value, label);
  assert(artifact.value.can_satisfy_approval === false, `${label} can satisfy approval`);
  assert(artifact.value.candidate_id === frozen.candidate_id, `${label} candidate ID differs from the frozen build`);
  assertSameArtifactReference(artifact.value.frozen_build, frozen.reference, `${label} frozen build`);
  assertSameArtifactReference(artifact.value.approval_case_catalogue, catalogue.reference, `${label} approval-case catalogue`);
  assert(equalSets(assertExact50(artifact.value.deal_ids, `${label} deal_ids`), frozen.value.deal_ids), `${label} deal IDs differ from the frozen build`);
  assertExactStringSet(artifact.value.cases.map((row) => row.approval_case_id), catalogue.case_ids, `${label} case IDs`);
  for (const row of artifact.value.cases) {
    assert(row.operational_result === 'pass', `${label} case ${row.approval_case_id} is ${row.operational_result}`);
    assert(equalSets(assertExact50(row.covered_deal_ids, `${label} ${row.approval_case_id} covered deals`), frozen.value.deal_ids), `${label} ${row.approval_case_id} does not cover the frozen 50`);
    readReferencedArtifact(rootDir, row.evidence, `${label} ${row.approval_case_id} evidence`);
  }
  return { reference: artifactReference(reference), value: artifact.value };
}

function validateW10RuntimeDemoReceipt(rootDir, reference, frozen, catalogue, label = 'W10 runtime demo receipt') {
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  validateWithSchema(readW10Schema('w10-runtime-demo-receipt.schema.json'), artifact.value, label);
  assert(artifact.value.candidate_id === frozen.candidate_id, `${label} candidate ID differs from the frozen build`);
  assertSameArtifactReference(artifact.value.frozen_build, frozen.reference, `${label} frozen build`);
  assert(artifact.value.code_commit === frozen.value.code_commit, `${label} served code commit differs from the frozen build`);
  assert(equalSets(assertExact50(artifact.value.deal_ids, `${label} deal_ids`), frozen.value.deal_ids), `${label} deal IDs differ from the frozen build`);
  const served = artifact.value.served_release_artifacts.map((row) => ({ id: row.id, digest: row.digest })).sort((left, right) => left.id.localeCompare(right.id));
  const expected = frozen.value.release_artifacts.map((row) => ({ id: row.id, digest: row.digest })).sort((left, right) => left.id.localeCompare(right.id));
  assert(JSON.stringify(served) === JSON.stringify(expected), `${label} served release identities differ from the frozen build`);
  assertExactStringSet(artifact.value.case_checks.map((row) => row.approval_case_id), catalogue.case_ids, `${label} case IDs`);
  for (const row of artifact.value.case_checks) readReferencedArtifact(rootDir, row.evidence, `${label} ${row.approval_case_id} evidence`);
  assert(artifact.value.result === 'pass', `${label} result is not pass`);
  return { reference: artifactReference(reference), value: artifact.value };
}

function validateW8FiveDealCloseoutArtifact(rootDir, reference, label = 'W8 five-deal closeout') {
  assert(reference?.path === W11Q_CANONICAL_EVIDENCE_PATHS.W8, `${label} path is not canonical`);
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  assertNonStubObject(artifact.value, label);
  assertExactFields(artifact.value, ['deal_ids', 'closeout_state', 'open_findings'], label);
  assertFiveDealSet(artifact.value.deal_ids, `${label} deal_ids`);
  assert(artifact.value.closeout_state === 'pass', `${label} closeout_state must be pass`);
  assertExactFields(artifact.value.open_findings, ['critical', 'high', 'medium', 'low'], `${label} open_findings`);
  for (const severity of ['critical', 'high', 'medium', 'low']) {
    assert(Number.isInteger(artifact.value.open_findings[severity]) && artifact.value.open_findings[severity] >= 0, `${label} ${severity} finding count is invalid`);
  }
  assert(artifact.value.open_findings.critical === 0, `${label} critical findings must be zero`);
  assert(artifact.value.open_findings.high === 0, `${label} high findings must be zero`);
  return { reference: artifactReference(reference), value: artifact.value };
}

function validateW9Fixed50CloseoutArtifact(rootDir, reference, roadmap, label = 'W9 fixed-50 closeout') {
  assert(reference?.path === W11Q_CANONICAL_EVIDENCE_PATHS.W9, `${label} path is not canonical`);
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  assertNonStubObject(artifact.value, label);
  assertExactFields(artifact.value, ['schema_version', 'kind', 'sample', 'measurements', 'forecast', 'processing_ledger', 'review_ledger', 'deal_ids', 'state'], label);
  assert(artifact.value.schema_version === 1 && artifact.value.kind === 'w9_fixed_50_closeout', `${label} has the wrong contract identity`);
  const sample = readReferencedJsonArtifact(rootDir, artifact.value.sample, `${label} sample`);
  const measurements = readReferencedJsonArtifact(rootDir, artifact.value.measurements, `${label} measurements`);
  const forecast = readReferencedJsonArtifact(rootDir, artifact.value.forecast, `${label} forecast`);
  const processing = readReferencedJsonArtifact(rootDir, artifact.value.processing_ledger, `${label} processing ledger`);
  const review = readReferencedJsonArtifact(rootDir, artifact.value.review_ledger, `${label} review ledger`);
  assertEqualW9Evidence(rootDir, artifact.value, sample.value, measurements.value, forecast.value, processing.value, review.value, roadmap, label);
  return { reference: artifactReference(reference), value: artifact.value };
}

function assertEqualW9Evidence(rootDir, closeout, sample, measurements, forecast, processing, review, roadmap, label) {
  assertExactFields(sample, ['schema_version', 'kind', 'deal_ids', 'processing_ledger', 'review_ledger'], `${label} sample`);
  assert(sample.schema_version === 1 && sample.kind === 'w9_fixed_50_quality_sample', `${label} sample has the wrong contract identity`);
  const sampleIds = assertExact50(sample.deal_ids, `${label} sample deal_ids`);
  assertSameArtifactReference(sample.processing_ledger, closeout.processing_ledger, `${label} sample processing_ledger`);
  assertSameArtifactReference(sample.review_ledger, closeout.review_ledger, `${label} sample review_ledger`);
  const processingIds = normalizeDealIdsFromRows(processing.deals, 'deal_id', `${label} processing ledger deals`);
  const reviewIds = normalizeDealIdsFromRows(review.deals, 'deal_id', `${label} review ledger deals`);
  const closeoutIds = assertExact50(closeout.deal_ids, `${label} deal_ids`);
  assert(equalSets(sampleIds, processingIds), `${label} sample differs from the processing ledger`);
  assert(equalSets(sampleIds, reviewIds), `${label} sample differs from the review ledger`);
  assert(equalSets(sampleIds, closeoutIds), `${label} closeout differs from the fixed-50 sample`);
  assertExactFields(measurements, ['schema_version', 'kind', 'sample', 'processing_ledger', 'review_ledger', 'deal_ids', 'processed_deals', 'review_queue_items', 'repair_queue_items', 'processing_days'], `${label} measurements`);
  assert(measurements.schema_version === 1 && measurements.kind === 'w9_fixed_50_measurements', `${label} measurements have the wrong contract identity`);
  assertSameArtifactReference(measurements.sample, closeout.sample, `${label} measurements sample`);
  assertSameArtifactReference(measurements.processing_ledger, closeout.processing_ledger, `${label} measurements processing_ledger`);
  assertSameArtifactReference(measurements.review_ledger, closeout.review_ledger, `${label} measurements review_ledger`);
  assert(equalSets(assertExact50(measurements.deal_ids, `${label} measurements deal_ids`), sampleIds), `${label} measurements deal_ids differ from the sample`);
  assert(measurements.processed_deals === sampleIds.length, `${label} processed_deals is stale`);
  for (const field of ['review_queue_items', 'repair_queue_items', 'processing_days']) {
    assert(typeof measurements[field] === 'number' && measurements[field] >= 0, `${label} measurements ${field} must be a non-negative number`);
  }
  assertExactFields(forecast, ['schema_version', 'kind', 'measurements', 'processing_days', 'review_days', 'repair_days', 'pipeline_tail_days'], `${label} forecast`);
  assert(forecast.schema_version === 1 && forecast.kind === 'w9_fixed_50_release_forecast', `${label} forecast has the wrong contract identity`);
  assertSameArtifactReference(forecast.measurements, closeout.measurements, `${label} forecast measurements`);
  for (const field of ['processing_days', 'review_days', 'repair_days', 'pipeline_tail_days']) {
    assert(typeof forecast[field] === 'number' && forecast[field] >= 0, `${label} forecast ${field} must be a non-negative number`);
  }
  assert(closeout.state === 'ready_for_w10', `${label} must be ready_for_w10`);
}

function validateW10ReleaseCloseoutArtifact(rootDir, reference, roadmap, label = 'W10 release closeout') {
  assert(reference?.path === W11Q_CANONICAL_EVIDENCE_PATHS.W10, `${label} path is not canonical`);
  const frozenReference = { path: 'docs/reports/internal-proof-release-candidate.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/internal-proof-release-candidate.json', `${label} frozen build file`))) };
  const frozen = { reference: frozenReference, value: readJson(path.join(rootDir, frozenReference.path)) };
  const normalizedFrozen = { reference: frozenReference, candidate_id: frozen.value.candidate_id, value: frozen.value };
  validateW10FrozenBuild(rootDir, frozen.value, roadmap, `${label} frozen build`);
  const catalogue = validateW10ApprovalCaseCatalogue(rootDir, `${label} catalogue`, true);
  const readiness = validateW10FeatureReadiness(rootDir, frozen.value.feature_readiness, frozen.value.deal_ids, catalogue, `${label} feature readiness`);
  const smoke = validateW10SmokeResults(rootDir, { path: 'docs/reports/internal-proof-smoke-results.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/internal-proof-smoke-results.json', `${label} smoke file`))) }, normalizedFrozen, `${label} smoke results`);
  const adversarial = validateW10AdversarialResult(rootDir, { path: 'docs/reports/internal-proof-release-adversarial-result.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/internal-proof-release-adversarial-result.json', `${label} adversarial file`))) }, normalizedFrozen, smoke, `${label} adversarial result`);
  const workflows = validateW10WorkflowResults(rootDir, { path: 'docs/reports/internal-proof-ben-workflows.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/internal-proof-ben-workflows.json', `${label} workflow file`))) }, normalizedFrozen, catalogue, `${label} workflow results`);
  const runtime = validateW10RuntimeDemoReceipt(rootDir, { path: 'docs/reports/internal-proof-runtime-demo-receipt.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/internal-proof-runtime-demo-receipt.json', `${label} runtime file`))) }, normalizedFrozen, catalogue, `${label} runtime demo receipt`);
  const reserve = validateW10ScheduleReserve(rootDir, { path: 'docs/reports/internal-proof-schedule-reserve.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/internal-proof-schedule-reserve.json', `${label} reserve file`))) }, normalizedFrozen, `${label} schedule reserve`);
  const artifact = validateW10ReleaseCloseout(rootDir, reference, normalizedFrozen, readiness, adversarial, workflows, runtime, reserve, label);
  return artifact;
}

function countOpenFindingsFromRows(rows) {
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const row of rows) {
    if (row.state !== 'repaired') counts[row.severity] += 1;
  }
  return counts;
}

function validateW11SecurityOpsProofArtifact(rootDir, reference, label = 'W11 hostile security and operations proof') {
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  validateWithSchema(readPublicReportSchema('w11-security-ops-proof.schema.json'), artifact.value, label);
  assert(artifact.value.review_id && typeof artifact.value.review_id === 'string', `${label} lacks review_id`);
  assertDateTime(artifact.value.reviewed_at, `${label} reviewed_at`);
  const expectedCounts = countOpenFindingsFromRows(artifact.value.findings);
  for (const severity of ['critical', 'high', 'medium', 'low']) {
    assert(artifact.value.open_findings[severity] === expectedCounts[severity], `${label} ${severity} finding count is stale`);
  }
  return { reference: artifactReference(reference), value: artifact.value };
}

function validateW10ReleaseCloseout(rootDir, reference, frozen, readiness, adversarial, workflows, runtime, reserve, label = 'W10 release closeout') {
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  validateWithSchema(readW10Schema('w10-release-closeout.schema.json'), artifact.value, label);
  assert(artifact.value.can_satisfy_approval === false, `${label} can satisfy approval`);
  assert(artifact.value.candidate_id === frozen.candidate_id, `${label} candidate ID differs from the frozen build`);
  assert(equalSets(assertExact50(artifact.value.deal_ids, `${label} deal_ids`), frozen.value.deal_ids), `${label} deal IDs differ from the frozen build`);
  assertExactStringSet(artifact.value.required_proof_feature_ids, readiness.feature_ids, `${label} required proof features`);
  const expectedPairs = frozen.value.deal_ids.length * readiness.feature_ids.length;
  assert(artifact.value.readiness_summary.expected_pairs === expectedPairs, `${label} expected readiness-pair count is stale`);
  assert(artifact.value.readiness_summary.ready_pairs === readiness.ready_pairs, `${label} ready-pair count is stale`);
  assert(artifact.value.readiness_summary.blocking_pairs === expectedPairs - readiness.ready_pairs, `${label} blocking-pair count is stale`);
  for (const severity of ['critical', 'high', 'medium', 'low']) assert(artifact.value.open_findings[severity] === adversarial.open_findings[severity], `${label} ${severity} finding count is stale`);
  const workflowCounts = { pass: 0, defect: 0, narrow_legal_question: 0, pending: 0 };
  for (const row of workflows.value.cases) workflowCounts[row.operational_result] += 1;
  assert(artifact.value.workflow_summary.required === catalogueCaseCount(), `${label} required workflow count is stale`);
  assert(artifact.value.workflow_summary.passed === workflowCounts.pass, `${label} passed workflow count is stale`);
  for (const field of ['defect', 'narrow_legal_question', 'pending']) assert(artifact.value.workflow_summary[field] === workflowCounts[field], `${label} ${field} workflow count is stale`);
  assert(artifact.value.runtime_result === runtime.value.result, `${label} runtime result is stale`);
  assertSameArtifactReference(artifact.value.reserve, reserve.reference, `${label} reserve reference`);
  assert(artifact.value.state === 'ready_for_ben_approval', `${label} is not ready for Ben approval`);
  return { reference: artifactReference(reference), value: artifact.value };
}

function catalogueCaseCount() {
  return W10_APPROVAL_CASE_IDS.length;
}

function validateW10FinalApprovalCandidate(rootDir, candidate, roadmap, label = 'W10 final approval candidate') {
  validateWithSchema(readW10Schema('w10-final-approval-candidate.schema.json'), candidate, label);
  const catalogue = validateW10ApprovalCaseCatalogue(rootDir, `${label} catalogue`, true);
  const frozenReference = candidate.frozen_build;
  const frozenArtifact = readReferencedJsonArtifact(rootDir, frozenReference, `${label} frozen build`);
  const frozenValue = validateW10FrozenBuild(rootDir, frozenArtifact.value, roadmap, `${label} frozen build`);
  const frozenId = sha256Digest(Buffer.from(JSON.stringify(frozenValue)));
  assert(frozenArtifact.value.candidate_id === frozenId, `${label} frozen build candidate ID is stale`);
  assert(candidate.frozen_build_id === frozenId, `${label} frozen_build_id differs from the frozen build`);
  const frozen = { reference: artifactReference(frozenReference), candidate_id: frozenId, value: { ...frozenArtifact.value, release_artifacts: frozenValue.release_artifacts } };
  assert(equalSets(assertExact50(candidate.deal_ids, `${label} deal_ids`), frozenValue.deal_ids), `${label} deal IDs differ from the frozen build`);
  assertExactStringSet(candidate.approval_cases.map((row) => row.approval_case_id), catalogue.case_ids, `${label} approval case IDs`);
  assert(candidate.approval_cases.every((row) => row.approval_required === true), `${label} contains an optional approval case`);
  assertSameArtifactReference(candidate.approval_case_catalogue, catalogue.reference, `${label} approval-case catalogue`);
  assertSameArtifactReference(candidate.w9_completion_evidence, frozenArtifact.value.w9_completion_evidence, `${label} W9 completion evidence`);
  assertSameArtifactReference(candidate.external_receipts['DA-I50'], frozenArtifact.value.external_receipts['DA-I50'], `${label} DA-I50 evidence`);
  assertSameArtifactReference(candidate.external_receipts['DA-R50'], frozenArtifact.value.external_receipts['DA-R50'], `${label} DA-R50 receipt`);
  const readiness = validateW10FeatureReadiness(rootDir, frozenArtifact.value.feature_readiness, frozenValue.deal_ids, catalogue, `${label} feature readiness`);
  const smoke = validateW10SmokeResults(rootDir, candidate.smoke_results, frozen, `${label} smoke results`);
  const adversarial = validateW10AdversarialResult(rootDir, candidate.adversarial_result, frozen, smoke, `${label} adversarial result`);
  const workflows = validateW10WorkflowResults(rootDir, candidate.workflow_results, frozen, catalogue, `${label} workflow results`);
  const runtime = validateW10RuntimeDemoReceipt(rootDir, candidate.runtime_demo_receipt, frozen, catalogue, `${label} runtime demo`);
  const reserve = validateW10ScheduleReserve(rootDir, candidate.schedule_reserve, frozen, `${label} schedule reserve`);
  validateW10ReleaseCloseout(rootDir, candidate.release_closeout, frozen, readiness, adversarial, workflows, runtime, reserve, `${label} closeout`);
  return {
    frozen_build_id: frozenId,
    deal_ids: [...frozenValue.deal_ids].sort(),
    approval_case_ids: [...catalogue.case_ids].sort(),
    frozen_build: artifactReference(candidate.frozen_build),
    approval_case_catalogue: artifactReference(candidate.approval_case_catalogue),
    w9_completion_evidence: artifactReference(candidate.w9_completion_evidence),
    external_receipts: {
      'DA-I50': artifactReference(candidate.external_receipts['DA-I50']),
      'DA-R50': artifactReference(candidate.external_receipts['DA-R50'])
    },
    smoke_results: artifactReference(candidate.smoke_results),
    adversarial_result: artifactReference(candidate.adversarial_result),
    schedule_reserve: artifactReference(candidate.schedule_reserve),
    workflow_results: artifactReference(candidate.workflow_results),
    runtime_demo_receipt: artifactReference(candidate.runtime_demo_receipt),
    release_closeout: artifactReference(candidate.release_closeout)
  };
}

function candidateIdFromW10FinalApprovalCandidate(rootDir, candidate, label = 'W10 final approval candidate', roadmap = readJson(path.join(rootDir, 'docs/core/ROADMAP.json'))) {
  return sha256Digest(Buffer.from(JSON.stringify(validateW10FinalApprovalCandidate(rootDir, candidate, roadmap, label))));
}

const W10_ARTIFACT_PATHS = {
  frozen: 'docs/reports/internal-proof-release-candidate.json',
  readiness: 'docs/reports/internal-proof-feature-readiness.json',
  smoke: 'docs/reports/internal-proof-smoke-results.json',
  adversarial: 'docs/reports/internal-proof-release-adversarial-result.json',
  reserve: 'docs/reports/internal-proof-schedule-reserve.json',
  workflows: 'docs/reports/internal-proof-ben-workflows.json',
  runtime: 'docs/reports/internal-proof-runtime-demo-receipt.json',
  closeout: 'docs/reports/internal-proof-release-closeout.json',
  final: 'docs/reports/internal-proof-release-approval-candidate.json'
};

function canonicalW10Artifact(rootDir, key, required, label) {
  const relativePath = W10_ARTIFACT_PATHS[key];
  const absolutePath = path.join(rootDir, relativePath);
  if (!fs.existsSync(absolutePath)) {
    assert(!required, `${label} requires ${relativePath}`);
    return null;
  }
  const safePath = assertRegularFileInsideRoot(rootDir, relativePath, `${label} file`);
  const bytes = fs.readFileSync(safePath);
  return {
    reference: { path: relativePath, digest: sha256Digest(bytes) },
    value: JSON.parse(bytes.toString('utf8'))
  };
}

function validateProgrammeW10Contracts(rootDir, roadmap) {
  const workstreamById = new Map(flattenTaskRows(roadmap).map((row) => [row.id, row]));
  const parent = workstreamById.get('W10');
  const children = ['W10-1', 'W10-2', 'W10-3', 'W10-4'].map((id) => {
    const child = parent?.children?.find((row) => row.id === id);
    assert(child, `W10 contract validation lacks ${id}`);
    return child;
  });
  assert(parent, 'W10 contract validation lacks W10');
  const artifactsExist = Object.keys(W10_ARTIFACT_PATHS).some((key) => fs.existsSync(path.join(rootDir, W10_ARTIFACT_PATHS[key])));
  const executionStarted = [parent, ...children].some((row) => row.status !== 'not_started') || artifactsExist;
  const catalogue = validateW10ApprovalCaseCatalogue(rootDir, 'W10 approval-case catalogue', executionStarted);

  const [freezeChild, smokeChild, reviewChild, closeoutChild] = children;
  const frozenArtifact = canonicalW10Artifact(rootDir, 'frozen', freezeChild.status === 'complete' || artifactsExist, 'W10-1');
  if (!frozenArtifact) return;
  const frozenValue = validateW10FrozenBuild(rootDir, frozenArtifact.value, roadmap, 'W10 frozen build');
  const frozenId = sha256Digest(Buffer.from(JSON.stringify(frozenValue)));
  assert(frozenArtifact.value.candidate_id === frozenId, `W10 frozen build candidate ID is stale: expected ${frozenId}`);
  const frozen = {
    reference: frozenArtifact.reference,
    candidate_id: frozenId,
    value: { ...frozenArtifact.value, deal_ids: frozenValue.deal_ids, release_artifacts: frozenValue.release_artifacts }
  };
  const readiness = validateW10FeatureReadiness(rootDir, frozenArtifact.value.feature_readiness, frozenValue.deal_ids, catalogue, 'W10 feature readiness');

  const smokeArtifact = canonicalW10Artifact(rootDir, 'smoke', smokeChild.status === 'complete', 'W10-2');
  const smoke = smokeArtifact ? validateW10SmokeResults(rootDir, smokeArtifact.reference, frozen, 'W10 smoke results') : null;

  const adversarialRequired = reviewChild.status === 'complete' || fs.existsSync(path.join(rootDir, W10_ARTIFACT_PATHS.adversarial));
  const adversarialArtifact = canonicalW10Artifact(rootDir, 'adversarial', adversarialRequired, 'W10-3');
  if (adversarialArtifact) assert(smoke, 'W10 adversarial result requires W10 smoke results');
  const adversarial = adversarialArtifact ? validateW10AdversarialResult(rootDir, adversarialArtifact.reference, frozen, smoke, 'W10 adversarial result') : null;
  const reserveArtifact = canonicalW10Artifact(rootDir, 'reserve', reviewChild.status === 'complete', 'W10-3');
  const reserve = reserveArtifact ? validateW10ScheduleReserve(rootDir, reserveArtifact.reference, frozen, 'W10 schedule reserve') : null;

  const workflowsArtifact = canonicalW10Artifact(rootDir, 'workflows', closeoutChild.status === 'complete', 'W10-4');
  const workflows = workflowsArtifact ? validateW10WorkflowResults(rootDir, workflowsArtifact.reference, frozen, catalogue, 'W10 workflow results') : null;
  const runtimeArtifact = canonicalW10Artifact(rootDir, 'runtime', closeoutChild.status === 'complete', 'W10-4');
  const runtime = runtimeArtifact ? validateW10RuntimeDemoReceipt(rootDir, runtimeArtifact.reference, frozen, catalogue, 'W10 runtime demo receipt') : null;

  const closeoutPresent = fs.existsSync(path.join(rootDir, W10_ARTIFACT_PATHS.closeout));
  const closeoutArtifact = canonicalW10Artifact(rootDir, 'closeout', closeoutChild.status === 'complete', 'W10-4');
  if (closeoutPresent || closeoutChild.status === 'complete') {
    assert(adversarial && reserve && workflows && runtime, 'W10 release closeout requires adversarial, reserve, workflow and runtime evidence');
    validateW10ReleaseCloseout(rootDir, closeoutArtifact.reference, frozen, readiness, adversarial, workflows, runtime, reserve, 'W10 release closeout');
  }

  const finalArtifact = canonicalW10Artifact(rootDir, 'final', closeoutChild.status === 'complete', 'W10-4');
  if (finalArtifact) {
    const normalized = validateW10FinalApprovalCandidate(rootDir, finalArtifact.value, roadmap, 'W10 final approval candidate');
    const candidateId = sha256Digest(Buffer.from(JSON.stringify(normalized)));
    assert(finalArtifact.value.candidate_id === candidateId, `W10 final approval candidate ID is stale: expected ${candidateId}`);
  }
}

function approvalGateConfigForStage(stage) {
  const config = approvalGateConfigs.find((row) => row.stage === stage);
  assert(config, `missing approval gate config for stage ${stage}`);
  return config;
}

function assertExactFields(value, fields, label) {
  assert(value && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`);
  const actual = Object.keys(value).sort();
  const expected = [...fields].sort();
  assert(equalSets(actual, expected), `${label} fields differ: expected ${expected.join(', ')}`);
}

function assertStringList(value, label) {
  assert(Array.isArray(value), `${label} must be an array`);
  const seen = new Set();
  for (const item of value) {
    assert(typeof item === 'string' && item.length > 0, `${label} contains an invalid ID`);
    assert(!seen.has(item), `${label} contains duplicate ID ${item}`);
    seen.add(item);
  }
  return seen;
}

function assertSameArtifactReference(actual, expected, label) {
  assert(
    actual?.path === expected?.path && actual?.digest === expected?.digest,
    `${label} differs from the frozen reference`
  );
}

function validatePinnedExternalReleases(rootDir, pins, workstream, roadmap, label, requiredDependencyIds = null) {
  assert(Array.isArray(pins), `${label} must be an array`);
  const externalDependencies = (requiredDependencyIds || workstream.completion_requires)
    .filter((id) => roadmap.workstreams.find((row) => row.id === id)?.work_type === 'external')
    .sort();
  if (externalDependencies.length > 0) assert(pins.length > 0, `${label} must be a non-empty array`);
  const seen = new Set();
  const normalized = pins.map((pin, index) => {
    const pinLabel = `${label} ${index + 1}`;
    assertExactFields(pin, ['dependency_id', 'receipt'], pinLabel);
    assert(!seen.has(pin.dependency_id), `${label} contains duplicate dependency ${pin.dependency_id}`);
    seen.add(pin.dependency_id);
    assert(externalDependencies.includes(pin.dependency_id), `${pinLabel} dependency ${pin.dependency_id} is not an external completion requirement of ${workstream.id}`);
    const dependency = roadmap.workstreams.find((row) => row.id === pin.dependency_id);
    assert(dependency.status === 'complete', `${pinLabel} dependency ${pin.dependency_id} is not complete`);
    const receiptPrefix = `docs/reports/external-delivery-receipts/${pin.dependency_id}/`;
    assert(pin.receipt?.path?.startsWith(receiptPrefix) && pin.receipt.path.endsWith('.json'), `${pinLabel} receipt path must be a JSON file below ${receiptPrefix}`);
    const receipt = readReferencedJsonArtifact(rootDir, pin.receipt, `${pinLabel} receipt`);
    const value = receipt.value || {};
    assert(value.schema_version === 1, `${pinLabel} receipt has unsupported schema version`);
    assert(value.receipt_type === 'DEAL_TERMS_EXTERNAL_DELIVERY_RECEIPT/V1', `${pinLabel} receipt has wrong receipt_type`);
    assert(/^sha256:[0-9a-f]{64}$/.test(value.receipt_id || ''), `${pinLabel} receipt lacks a content-addressed receipt_id`);
    const receiptIdentityPayload = { ...value };
    delete receiptIdentityPayload.receipt_id;
    assert(value.receipt_id === sha256Digest(Buffer.from(JSON.stringify(receiptIdentityPayload))), `${pinLabel} receipt_id is stale`);
    assert(typeof value.recorded_at === 'string' && !Number.isNaN(Date.parse(value.recorded_at)), `${pinLabel} receipt has invalid recorded_at`);
    assert(value.recorded_by === 'deal-storylines', `${pinLabel} receipt was not recorded by deal-storylines`);
    assert(value.external_programme?.name === dependency.owner, `${pinLabel} receipt external programme differs from ${dependency.owner}`);
    assert(value.external_programme?.channel === 'git_coordination_only', `${pinLabel} receipt did not use the git coordination channel`);
    assert(value.delivery_claim?.milestone_id === pin.dependency_id, `${pinLabel} receipt names milestone ${value.delivery_claim?.milestone_id}`);
    assert(value.delivery_claim?.claim_state === 'delivered', `${pinLabel} receipt delivery claim is not delivered`);
    assert(/^A-[0-9]{4}$/.test(value.delivery_claim?.claimed_by_message_id || ''), `${pinLabel} receipt lacks a numbered producer delivery message`);

    const coordination = value.coordination_evidence || {};
    for (const [pathField, digestField] of [['protocol_path', 'protocol_sha256'], ['pins_path', 'pins_sha256']]) {
      assert(/^[0-9a-f]{64}$/.test(coordination[digestField] || ''), `${pinLabel} receipt coordination ${digestField} is invalid`);
      readReferencedArtifact(rootDir, { path: coordination[pathField], digest: `sha256:${coordination[digestField]}` }, `${pinLabel} receipt coordination ${pathField}`);
    }
    assert(Array.isArray(coordination.a_messages) && coordination.a_messages.length > 0, `${pinLabel} receipt lacks numbered coordination evidence`);
    let deliveryMessageBound = false;
    for (const message of coordination.a_messages) {
      assert(/^A-[0-9]{4}$/.test(message?.id || ''), `${pinLabel} receipt has invalid coordination message ID`);
      assert(/^[0-9a-f]{64}$/.test(message.sha256 || ''), `${pinLabel} receipt coordination message ${message.id} has invalid digest`);
      readReferencedArtifact(rootDir, { path: message.path, digest: `sha256:${message.sha256}` }, `${pinLabel} receipt coordination message ${message.id}`);
      if (message.id === value.delivery_claim.claimed_by_message_id) deliveryMessageBound = true;
    }
    assert(deliveryMessageBound, `${pinLabel} receipt does not bind its claimed producer delivery message`);

    const packageBinding = value.package_binding || {};
    assert(/^[0-9a-f]{64}$/.test(packageBinding.package_sha256 || ''), `${pinLabel} receipt package digest is invalid`);
    const packageArtifact = readReferencedArtifact(rootDir, { path: packageBinding.package_path, digest: `sha256:${packageBinding.package_sha256}` }, `${pinLabel} receipt package`);
    assert(packageBinding.package_bytes === packageArtifact.bytes.length, `${pinLabel} receipt package byte count is stale`);
    assert(typeof packageBinding.package_schema_version === 'string' && packageBinding.package_schema_version.length > 0, `${pinLabel} receipt lacks package_schema_version`);
    const packageDealIds = [...assertStringList(packageBinding.deal_ids, `${pinLabel} receipt package deal_ids`)].sort();
    assert(packageBinding.canonical_deal_count === packageDealIds.length, `${pinLabel} receipt package deal count is stale`);
    assert(Array.isArray(packageBinding.module_set) && packageBinding.module_set.includes('deal_terms'), `${pinLabel} receipt package lacks the Deal Terms module`);
    let requestBinding = null;
    if (['DA-R250', 'DA-RU'].includes(pin.dependency_id)) {
      assertExactFields(value.request_binding, ['path', 'digest'], `${pinLabel} receipt request_binding`);
      const requestArtifact = readReferencedJsonArtifact(rootDir, value.request_binding, `${pinLabel} receipt request_binding`);
      assert(requestArtifact.value.dependency_id === pin.dependency_id, `${pinLabel} receipt request binding names ${requestArtifact.value.dependency_id}`);
      requestBinding = { path: value.request_binding.path, digest: value.request_binding.digest };
    }

    const verifier = value.verifier_binding || {};
    assert(/^[0-9a-f]{64}$/.test(verifier.verifier_sha256 || ''), `${pinLabel} receipt verifier digest is invalid`);
    readReferencedArtifact(rootDir, { path: verifier.verifier_path, digest: `sha256:${verifier.verifier_sha256}` }, `${pinLabel} receipt verifier`);
    assert(verifier.allowed_inputs_only === true, `${pinLabel} receipt verifier is not package-only`);
    const verification = value.consumer_verification || {};
    assert(verification.verification_state === 'passed' && verification.exit_code === 0, `${pinLabel} receipt consumer verification did not pass`);
    for (const field of ['package_valid', 'schema_supported', 'digest_match', 'release_lineage_valid', 'corpus_identity_match', 'deal_count_match', 'required_fields_present']) {
      assert(verification.result_summary?.[field] === true, `${pinLabel} receipt consumer verification failed ${field}`);
    }
    const expectedProducerState = ['DA-RP', 'DA-RU'].includes(pin.dependency_id) ? 'public_authority_ready' : 'internal_cutover_ready';
    assert(value.producer_release_state?.state === expectedProducerState, `${pinLabel} receipt has wrong producer release state`);
    if (['DA-RP', 'DA-RU'].includes(pin.dependency_id)) assert(value.producer_release_state.public_authority_active === true, `${pinLabel} receipt lacks active public authority`);
    if (pin.dependency_id === 'DA-R50') assert(value.producer_release_state.internal_cutover_complete === true, `${pinLabel} receipt lacks internal cutover completion`);
    assert(value.milestone_closure?.local_milestone_id === pin.dependency_id && value.milestone_closure?.closure_state === 'closed', `${pinLabel} receipt does not close ${pin.dependency_id}`);
    assert(value.failure_state === null, `${pinLabel} receipt carries a failure state`);
    return {
      dependency_id: pin.dependency_id,
      receipt: { path: pin.receipt.path, digest: pin.receipt.digest },
      request_binding: requestBinding,
      package_deal_ids: packageDealIds
    };
  }).sort((left, right) => left.dependency_id.localeCompare(right.dependency_id));
  assert(equalSets([...seen], externalDependencies), `${label} does not bind every external completion requirement`);
  return normalized;
}

function assertSamePinnedReleases(actual, expected, label) {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${label} differs from the frozen external releases`);
}

function validateGeneratedUniverse(rootDir, reference, workstream, roadmap, label) {
  const expectedPath = `docs/reports/${workstream.id.toLowerCase()}-frozen-universe.json`;
  assert(reference?.path === expectedPath, `${label} path must be ${expectedPath}`);
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  const universe = artifact.value;
  assertExactFields(universe || {}, ['schema_version', 'parent_id', 'universe_version', 'inclusion_rule_version', 'source', 'governing_decision_ids', 'members'], label);
  assert(universe.schema_version === 1, `${label} has unsupported schema version`);
  assert(universe.parent_id === workstream.id, `${label} names parent ${universe.parent_id}`);
  assert(typeof universe.universe_version === 'string' && universe.universe_version.length > 0, `${label} lacks universe_version`);
  assert(typeof universe.inclusion_rule_version === 'string' && universe.inclusion_rule_version.length > 0, `${label} lacks inclusion_rule_version`);
  const expectedSourcePath = workstream.id === 'W9'
    ? 'db/crosswalk/proof-corpus-selection.json'
    : 'db/crosswalk/public-corpus-selection.json';
  assert(universe.source?.path === expectedSourcePath, `${label} source path must be ${expectedSourcePath}`);
  const sourceArtifact = readReferencedJsonArtifact(rootDir, universe.source, `${label} source`);
  const sourceRows = Array.isArray(sourceArtifact.value?.candidate_member_ids)
    ? sourceArtifact.value.candidate_member_ids
    : sourceArtifact.value?.transactions;
  assert(Array.isArray(sourceRows), `${label} source must contain candidate_member_ids or transactions`);
  const sourceMemberIds = sourceRows.map((row, index) => {
    if (typeof row === 'string') return row;
    assert(row && typeof row === 'object' && !Array.isArray(row), `${label} source member ${index + 1} is invalid`);
    const memberId = row.member_id || row.transaction_id || row.slug;
    assert(typeof memberId === 'string' && memberId.length > 0, `${label} source member ${index + 1} lacks a stable member ID`);
    return memberId;
  });
  assertStringList(sourceMemberIds, `${label} source members`);
  const governingDecisions = [...assertStringList(universe.governing_decision_ids, `${label} governing_decision_ids`)].sort();
  const requiredDecisions = [...new Set([
    ...(workstream.decision_requires || []),
    ...workstream.children.flatMap((child) => child.decision_requires || [])
  ])].sort();
  assert(equalSets(governingDecisions, requiredDecisions), `${label} does not bind the generated work governance decisions`);
  for (const decisionId of governingDecisions) {
    const decision = roadmap.decision_gates.find((row) => row.id === decisionId);
    assert(decision?.status === 'approved', `${label} governing decision ${decisionId} is not approved`);
  }
  assert(Array.isArray(universe.members) && universe.members.length > 0, `${label} members must be a non-empty array`);
  const members = new Map();
  const included = new Set();
  const excluded = new Set();
  for (const member of universe.members) {
    assertExactFields(member, ['member_id', 'disposition', 'reason_code', 'evidence'], `${label} member`);
    assert(typeof member.member_id === 'string' && member.member_id.length > 0, `${label} member lacks member_id`);
    assert(!members.has(member.member_id), `${label} contains duplicate member ${member.member_id}`);
    assert(['included', 'excluded'].includes(member.disposition), `${label} member ${member.member_id} has invalid disposition ${member.disposition}`);
    assert(typeof member.reason_code === 'string' && member.reason_code.length > 0, `${label} member ${member.member_id} lacks reason_code`);
    readReferencedArtifact(rootDir, member.evidence, `${label} member ${member.member_id} evidence`);
    members.set(member.member_id, member.disposition);
    (member.disposition === 'included' ? included : excluded).add(member.member_id);
  }
  assert(equalSets(sourceMemberIds, [...members.keys()]), `${label} omits or adds members relative to its governed source`);
  assert(included.size > 0, `${label} has no included members`);
  if (workstream.id === 'W9') assert(included.size === 50, `${label} must contain exactly 50 included members`);
  if (workstream.id === 'W13') assert(included.size >= 250, `${label} must contain at least the 250 members proved at public scale before expansion`);
  return {
    reference: { path: reference.path, digest: reference.digest },
    included,
    excluded
  };
}

function validateGeneratedChildrenCompletion(rootDir, roadmap) {
  for (const workstream of roadmap.workstreams) {
    const generated = workstream.generated_children;
    if (!generated || workstream.status !== 'complete') continue;
    const idPattern = validateGeneratedChildrenMetadata(workstream);
    const reducer = workstream.children.find((child) => child.id === generated.completion_reducer_child_id);
    const planner = workstream.children[0];
    const planExternalDependencies = planner.completion_requires || [];
    const completionExternalDependencies = [...new Set([
      ...(reducer.completion_requires || []),
      ...(workstream.completion_requires || [])
    ])];
    for (const child of workstream.children) {
      assert(child.status === 'complete', `${workstream.id} cannot complete while static child ${child.id} is ${child.status}`);
    }
    assert(reducer.status === 'complete', `${workstream.id} generated child reducer ${reducer.id} is not complete`);

    let planFile = path.join(rootDir, generated.plan_path);
    let evidenceFile = path.join(rootDir, generated.completion_evidence_path);
    assert(fs.existsSync(planFile), `${workstream.id} complete generated parent lacks ${generated.plan_path}`);
    assert(fs.existsSync(evidenceFile), `${workstream.id} complete generated parent lacks ${generated.completion_evidence_path}`);
    planFile = assertRegularFileInsideRoot(rootDir, generated.plan_path, `${workstream.id} generated child plan`);
    evidenceFile = assertRegularFileInsideRoot(rootDir, generated.completion_evidence_path, `${workstream.id} completion evidence`);

    const planBytes = fs.readFileSync(planFile);
    const plan = JSON.parse(planBytes.toString('utf8'));
    assertExactFields(plan, ['schema_version', 'parent_id', 'universe', 'pinned_external_releases', 'tranches'], `${workstream.id} generated child plan`);
    assert(plan.schema_version === 2, `${workstream.id} generated child plan has unsupported schema version`);
    assert(plan.parent_id === workstream.id, `${workstream.id} generated child plan names parent ${plan.parent_id}`);
    const universe = validateGeneratedUniverse(rootDir, plan.universe, workstream, roadmap, `${workstream.id} frozen universe`);
    const pinnedExternalReleases = validatePinnedExternalReleases(rootDir, plan.pinned_external_releases, workstream, roadmap, `${workstream.id} generated child plan pinned external releases`, planExternalDependencies);
    for (const release of pinnedExternalReleases) {
      assert(equalSets(release.package_deal_ids, [...universe.included]), `${workstream.id} ${release.dependency_id} package deal IDs differ from the included frozen universe`);
    }
    assert(Array.isArray(plan.tranches) && plan.tranches.length > 0, `${workstream.id} generated child plan has no tranches`);

    const plannedTranches = new Map();
    const plannedCoverage = new Set();
    for (const tranche of plan.tranches) {
      assertExactFields(tranche, ['tranche_id', 'included_member_ids'], `${workstream.id} planned tranche`);
      assert(typeof tranche.tranche_id === 'string' && idPattern.test(tranche.tranche_id), `${workstream.id} planned tranche ID ${tranche.tranche_id} does not match ${generated.id_pattern}`);
      assert(/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tranche.tranche_id), `${workstream.id} planned tranche ID ${tranche.tranche_id} is not a safe file ID`);
      assert(!plannedTranches.has(tranche.tranche_id), `${workstream.id} generated child plan has duplicate tranche ${tranche.tranche_id}`);
      const members = assertStringList(tranche.included_member_ids, `${workstream.id}/${tranche.tranche_id} planned members`);
      assert(members.size > 0, `${workstream.id}/${tranche.tranche_id} has no planned members`);
      for (const member of members) {
        assert(universe.included.has(member), `${workstream.id}/${tranche.tranche_id} plans member ${member} outside the included frozen universe`);
        assert(!plannedCoverage.has(member), `${workstream.id} included member ${member} is planned more than once`);
        plannedCoverage.add(member);
      }
      plannedTranches.set(tranche.tranche_id, members);
    }
    assert(equalSets([...universe.included], [...plannedCoverage]), `${workstream.id} tranche plan does not partition every included member exactly once`);

    const evidence = readJson(evidenceFile);
    assertExactFields(evidence, ['schema_version', 'parent_id', 'universe', 'plan_path', 'plan_digest', 'pinned_external_releases', 'tranche_results'], `${workstream.id} completion evidence`);
    assert(evidence.schema_version === 2, `${workstream.id} completion evidence has unsupported schema version`);
    assert(evidence.parent_id === workstream.id, `${workstream.id} completion evidence names parent ${evidence.parent_id}`);
    assert(evidence.plan_path === generated.plan_path, `${workstream.id} completion evidence names the wrong plan path`);
    const actualPlanDigest = sha256Digest(planBytes);
    assert(evidence.plan_digest === actualPlanDigest, `${workstream.id} completion evidence has stale plan digest: expected ${actualPlanDigest}`);
    assertSameArtifactReference(evidence.universe, universe.reference, `${workstream.id} completion evidence universe`);
    const evidenceReleases = validatePinnedExternalReleases(rootDir, evidence.pinned_external_releases, workstream, roadmap, `${workstream.id} completion evidence pinned external releases`, completionExternalDependencies);
    for (const release of evidenceReleases) {
      assert(equalSets(release.package_deal_ids, [...universe.included]), `${workstream.id} ${release.dependency_id} package deal IDs differ from the included frozen universe`);
    }
    if (workstream.id === 'W13') {
      const requestPath = 'docs/reports/w13-deal-terms-package-request.json';
      const requestFile = assertRegularFileInsideRoot(rootDir, requestPath, 'W13 exact public-universe request');
      const requestReference = { path: requestPath, digest: sha256Digest(fs.readFileSync(requestFile)) };
      const daRuRelease = evidenceReleases.find((row) => row.dependency_id === 'DA-RU');
      assert(daRuRelease, 'W13 completion lacks the DA-RU release');
      assertSameArtifactReference(daRuRelease.request_binding, requestReference, 'W13 DA-RU receipt request binding');
    }
    if (equalSets(planExternalDependencies, completionExternalDependencies)) {
      assertSamePinnedReleases(evidenceReleases, pinnedExternalReleases, `${workstream.id} completion evidence pinned external releases`);
    }
    assert(Array.isArray(evidence.tranche_results), `${workstream.id} completion evidence lacks tranche_results`);

    const resultRefs = new Map();
    for (const resultRef of evidence.tranche_results) {
      assertExactFields(resultRef, ['tranche_id', 'result_path', 'result_digest'], `${workstream.id} tranche result reference`);
      assert(plannedTranches.has(resultRef.tranche_id), `${workstream.id} completion evidence names unplanned tranche ${resultRef.tranche_id}`);
      assert(!resultRefs.has(resultRef.tranche_id), `${workstream.id} completion evidence has duplicate tranche ${resultRef.tranche_id}`);
      const expectedPath = `${generated.result_root}/${resultRef.tranche_id}.json`;
      assert(resultRef.result_path === expectedPath, `${workstream.id}/${resultRef.tranche_id} result path must be ${expectedPath}`);
      assert(/^sha256:[0-9a-f]{64}$/.test(resultRef.result_digest || ''), `${workstream.id}/${resultRef.tranche_id} lacks an exact result digest`);
      resultRefs.set(resultRef.tranche_id, resultRef);
    }
    for (const trancheId of plannedTranches.keys()) {
      assert(resultRefs.has(trancheId), `${workstream.id} completion evidence is missing tranche ${trancheId}`);
    }

    const terminalOutcomes = new Set(generated.terminal_outcomes);
    const allowedOutcomes = new Set([...generated.terminal_outcomes, ...generated.non_terminal_outcomes]);
    const resultCoverage = new Set();
    for (const [trancheId, resultRef] of resultRefs) {
      let resultFile = path.join(rootDir, resultRef.result_path);
      assert(fs.existsSync(resultFile), `${workstream.id}/${trancheId} lacks result file ${resultRef.result_path}`);
      resultFile = assertRegularFileInsideRoot(rootDir, resultRef.result_path, `${workstream.id}/${trancheId} result file`);
      const resultBytes = fs.readFileSync(resultFile);
      assert(sha256Digest(resultBytes) === resultRef.result_digest, `${workstream.id}/${trancheId} result digest is stale`);
      const result = JSON.parse(resultBytes.toString('utf8'));
      assertExactFields(result, ['schema_version', 'parent_id', 'tranche_id', 'plan_digest', 'universe_digest', 'pinned_external_releases', 'members'], `${workstream.id}/${trancheId} result`);
      assert(result.schema_version === 2, `${workstream.id}/${trancheId} result has unsupported schema version`);
      assert(result.parent_id === workstream.id && result.tranche_id === trancheId, `${workstream.id}/${trancheId} result identity differs from its reference`);
      assert(result.plan_digest === actualPlanDigest, `${workstream.id}/${trancheId} result has stale plan digest`);
      assert(result.universe_digest === universe.reference.digest, `${workstream.id}/${trancheId} result has stale universe digest`);
      const resultReleases = validatePinnedExternalReleases(rootDir, result.pinned_external_releases, workstream, roadmap, `${workstream.id}/${trancheId} pinned external releases`, planExternalDependencies);
      assertSamePinnedReleases(resultReleases, pinnedExternalReleases, `${workstream.id}/${trancheId} pinned external releases`);
      assert(Array.isArray(result.members), `${workstream.id}/${trancheId} result members must be an array`);
      const resultMembers = new Set();
      for (const member of result.members) {
        assertExactFields(member, ['member_id', 'state', 'evidence'], `${workstream.id}/${trancheId} result member`);
        assert(typeof member.member_id === 'string' && member.member_id.length > 0, `${workstream.id}/${trancheId} result member lacks member_id`);
        assert(!resultMembers.has(member.member_id), `${workstream.id}/${trancheId} result contains duplicate member ${member.member_id}`);
        assert(universe.included.has(member.member_id), `${workstream.id}/${trancheId} result member ${member.member_id} is outside the included frozen universe`);
        assert(allowedOutcomes.has(member.state), `${workstream.id}/${trancheId}/${member.member_id} has unknown state ${member.state}`);
        assert(terminalOutcomes.has(member.state), `${workstream.id}/${trancheId}/${member.member_id} has blocking state ${member.state}`);
        if (workstream.id === 'W13') validateW13ResultEvidence(rootDir, member, `${workstream.id}/${trancheId}/${member.member_id} result evidence`);
        else readReferencedArtifact(rootDir, member.evidence, `${workstream.id}/${trancheId}/${member.member_id} result evidence`);
        resultMembers.add(member.member_id);
        assert(!resultCoverage.has(member.member_id), `${workstream.id} included member ${member.member_id} appears in more than one result`);
        resultCoverage.add(member.member_id);
      }
      assert(equalSets([...resultMembers], [...plannedTranches.get(trancheId)]), `${workstream.id}/${trancheId} result members differ from its frozen tranche`);
    }
    assert(resultRefs.size === plannedTranches.size, `${workstream.id} completion evidence does not contain every planned tranche exactly once`);
    assert(equalSets([...universe.included], [...resultCoverage]), `${workstream.id} result coverage does not cover every included member exactly once`);
    if (workstream.id === 'W9') validateW9GeneratedCloseoutArtifacts(rootDir, roadmap, universe, actualPlanDigest);
  }
}

const PUBLIC_SCALE_PATHS = {
  w12Sample: 'docs/reports/w12-frozen-sample.json',
  w12Request: 'docs/reports/w12-deal-terms-package-request.json',
  w12Binding: 'docs/reports/w12-deal-terms-package-binding.json',
  w12Measurements: 'docs/reports/w12-run-measurements.json',
  w12Failures: 'docs/reports/w12-run-failures.json',
  w12BoundedServing: 'docs/reports/w12-bounded-serving.json',
  w12Closeout: 'docs/reports/w12-adversarial-closeout.json',
  w12Forecast: 'docs/reports/w12-forecast-inputs.json',
  w13Request: 'docs/reports/w13-deal-terms-package-request.json',
  publicCandidate: 'docs/reports/public-release-candidate.json',
  publicRollback: 'docs/reports/public-release-rollback.json',
  publicGate: 'docs/reports/public-release-gate.json',
  publicAdversarial: 'docs/reports/public-release-adversarial-result.json',
  publicApprovalCandidate: 'docs/reports/public-release-approval-candidate.json',
  publicApproval: 'docs/reports/public-release-approval.json',
  publicCloseout: 'docs/reports/public-release-closeout.json',
  publicVerification: 'docs/reports/public-release-verification.json'
};

function optionalPublicScaleArtifact(rootDir, artifactPath, required, label) {
  const absolutePath = path.join(rootDir, artifactPath);
  if (!fs.existsSync(absolutePath)) {
    assert(!required, `${label} requires ${artifactPath}`);
    return null;
  }
  const file = assertRegularFileInsideRoot(rootDir, artifactPath, label);
  const bytes = fs.readFileSync(file);
  return {
    path: artifactPath,
    digest: sha256Digest(bytes),
    bytes,
    value: JSON.parse(bytes.toString('utf8'))
  };
}

function validateW13ResultEvidence(rootDir, member, label) {
  const artifact = readReferencedJsonArtifact(rootDir, member.evidence, label);
  assertExactFields(artifact.value, ['member_id', 'state', 'module_states', 'review_state'], label);
  assert(artifact.value.member_id === member.member_id, `${label} member_id differs from the result row`);
  assert(artifact.value.state === member.state, `${label} state differs from the result row`);
  assertExactObjectKeys(artifact.value.module_states, W12_REQUIRED_MODULE_IDS, `${label} module_states`);
  for (const [moduleId, state] of Object.entries(artifact.value.module_states)) {
    assert(['accepted', 'not_required'].includes(state), `${label} module ${moduleId} has invalid state ${state}`);
  }
  assert(typeof artifact.value.review_state === 'string' && artifact.value.review_state.length > 0, `${label} lacks review_state`);
  return artifact;
}

function validateW9GeneratedCloseoutArtifacts(rootDir, roadmap, universe, actualPlanDigest) {
  const dealIds = [...universe.included].sort();
  const processingReference = { path: 'docs/reports/fixed-50-processing-ledger.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/fixed-50-processing-ledger.json', 'W9 processing ledger file'))) };
  const reviewReference = { path: 'docs/reports/fixed-50-review-ledger.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/fixed-50-review-ledger.json', 'W9 review ledger file'))) };
  const sampleReference = { path: 'docs/reports/fixed-50-quality-sample.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/fixed-50-quality-sample.json', 'W9 quality sample file'))) };
  const measurementsReference = { path: 'docs/reports/fixed-50-measurements.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/fixed-50-measurements.json', 'W9 measurements file'))) };
  const forecastReference = { path: 'docs/reports/fixed-50-release-forecast.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/fixed-50-release-forecast.json', 'W9 forecast file'))) };
  const closeoutReference = { path: 'docs/reports/fixed-50-closeout.json', digest: sha256Digest(fs.readFileSync(assertRegularFileInsideRoot(rootDir, 'docs/reports/fixed-50-closeout.json', 'W9 closeout file'))) };
  const sample = readReferencedJsonArtifact(rootDir, sampleReference, 'W9 quality sample');
  const measurements = readReferencedJsonArtifact(rootDir, measurementsReference, 'W9 measurements');
  const forecast = readReferencedJsonArtifact(rootDir, forecastReference, 'W9 forecast');
  const processing = readReferencedJsonArtifact(rootDir, processingReference, 'W9 processing ledger');
  const review = readReferencedJsonArtifact(rootDir, reviewReference, 'W9 review ledger');
  const closeout = readReferencedJsonArtifact(rootDir, closeoutReference, 'W9 closeout');
  assertEqualW9Evidence(rootDir, closeout.value, sample.value, measurements.value, forecast.value, processing.value, review.value, roadmap, 'W9 closeout');
  assertSameArtifactReference(measurements.value.sample, sampleReference, 'W9 measurements sample');
  assertSameArtifactReference(forecast.value.measurements, measurementsReference, 'W9 forecast measurements');
  assertSameArtifactReference(closeout.value.sample, sampleReference, 'W9 closeout sample');
  assertSameArtifactReference(closeout.value.measurements, measurementsReference, 'W9 closeout measurements');
  assertSameArtifactReference(closeout.value.forecast, forecastReference, 'W9 closeout forecast');
  assertSameArtifactReference(closeout.value.processing_ledger, processingReference, 'W9 closeout processing_ledger');
  assertSameArtifactReference(closeout.value.review_ledger, reviewReference, 'W9 closeout review_ledger');
  assert(equalSets(dealIds, assertExact50(closeout.value.deal_ids, 'W9 closeout deal_ids')), 'W9 closeout deal_ids differ from the frozen universe');
}

function validateW11OperationsFreezeArtifact(rootDir, reference, label = 'W11 operations freeze') {
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  validateWithSchema(readPublicReportSchema('w11-operations-freeze.schema.json'), artifact.value, label);
  assert(artifact.value.package_id === canonicalDigestWithoutField(artifact.value, 'package_id'), `${label} package_id is stale`);
  assertDateTime(artifact.value.created_at, `${label} created_at`);
  assert(artifact.value.bounded_state === 'frozen_not_publishable', `${label} must stay frozen_not_publishable before W14`);
  const hostileProof = validateW11SecurityOpsProofArtifact(rootDir, artifact.value.hostile_proof, `${label} hostile_proof`);
  assertSameArtifactReference(artifact.value.hostile_proof, hostileProof.reference, `${label} hostile_proof`);
  readReferencedArtifact(rootDir, artifact.value.rollback_runbook, `${label} rollback_runbook`);
  readReferencedArtifact(rootDir, artifact.value.smoke_evidence, `${label} smoke_evidence`);
  assertExactObjectKeys(artifact.value.package_identity, ['code', 'data', 'deal_terms_package', 'module'], `${label} package_identity`);
  for (const field of ['code', 'module', 'data', 'deal_terms_package']) {
    assert(artifact.value.package_identity[field]?.id && artifact.value.package_identity[field]?.digest, `${label} package_identity.${field} must bind exact id and digest`);
  }
  for (const severity of ['critical', 'high', 'medium', 'low']) {
    assert(artifact.value.open_findings[severity] === hostileProof.value.open_findings[severity], `${label} ${severity} open_findings differ from hostile proof`);
  }
  assert(['ready_for_w11q', 'blocked'].includes(artifact.value.freeze_status), `${label} freeze_status is invalid`);
  return artifact;
}

function validateW12Findings(rootDir, findings, label, requireClosedBlocking = false) {
  assert(Array.isArray(findings), `${label} must contain findings`);
  const findingIds = new Set();
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const [index, finding] of findings.entries()) {
    assertExactFields(finding, ['finding_id', 'module_id', 'severity', 'state', 'summary', 'bounded_effect', 'owner', 'review_date', 'evidence', 'accepted_risk_reason'], `${label} finding ${index}`);
    assert(typeof finding.finding_id === 'string' && finding.finding_id.length > 0 && !findingIds.has(finding.finding_id), `${label} finding ${index} has an invalid or duplicate finding_id`);
    findingIds.add(finding.finding_id);
    assert(W12_REQUIRED_MODULE_IDS.includes(finding.module_id), `${label} finding ${finding.finding_id} has invalid module_id ${finding.module_id}`);
    assert(['critical', 'high', 'medium', 'low'].includes(finding.severity), `${label} finding ${finding.finding_id} has invalid severity`);
    assert(['open', 'repaired', 'accepted_risk'].includes(finding.state), `${label} finding ${finding.finding_id} has invalid state`);
    assert(typeof finding.summary === 'string' && finding.summary.length > 0, `${label} finding ${finding.finding_id} lacks summary`);
    assert(typeof finding.bounded_effect === 'string' && finding.bounded_effect.length > 0, `${label} finding ${finding.finding_id} lacks bounded_effect`);
    assert(typeof finding.owner === 'string' && finding.owner.length > 0, `${label} finding ${finding.finding_id} lacks owner`);
    assert(/^\d{4}-\d{2}-\d{2}$/.test(finding.review_date || ''), `${label} finding ${finding.finding_id} lacks review_date`);
    if (finding.evidence !== null) readReferencedArtifact(rootDir, finding.evidence, `${label} finding ${finding.finding_id} evidence`);
    if (['critical', 'high'].includes(finding.severity)) assert(finding.state !== 'accepted_risk', `${label} finding ${finding.finding_id} cannot be accepted_risk at ${finding.severity} severity`);
    if (finding.state === 'repaired') {
      assert(finding.evidence, `${label} finding ${finding.finding_id} repaired state requires evidence`);
      assert(finding.accepted_risk_reason === null, `${label} finding ${finding.finding_id} repaired state cannot keep accepted_risk_reason`);
    }
    if (finding.state === 'accepted_risk') {
      assert(['medium', 'low'].includes(finding.severity), `${label} finding ${finding.finding_id} accepted_risk must be medium or low`);
      assert(typeof finding.accepted_risk_reason === 'string' && finding.accepted_risk_reason.length > 0, `${label} finding ${finding.finding_id} lacks accepted_risk_reason`);
    }
    if (finding.state === 'open') {
      assert(finding.accepted_risk_reason === null, `${label} finding ${finding.finding_id} open state cannot keep accepted_risk_reason`);
    }
    if (finding.state !== 'repaired') counts[finding.severity] += 1;
    if (requireClosedBlocking && ['critical', 'high'].includes(finding.severity)) {
      assert(finding.state === 'repaired', `${label} finding ${finding.finding_id} cannot remain open at ${finding.severity} severity`);
    }
  }
  return counts;
}

function validateW12PublicScaleContracts(rootDir, roadmap) {
  const parent = roadmap.workstreams.find((row) => row.id === 'W12');
  assert(parent?.children?.length === 4, 'W12 must have four child tasks');
  const freezeChild = parent.children.find((row) => row.id === 'W12-1');
  const bindingChild = parent.children.find((row) => row.id === 'W12-2');
  const runChild = parent.children.find((row) => row.id === 'W12-3');
  const closeoutChild = parent.children.find((row) => row.id === 'W12-4');
  const sampleArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.w12Sample, freezeChild.status === 'complete', 'W12-1');
  const requestArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.w12Request, freezeChild.status === 'complete', 'W12-1');
  let memberIds = null;
  if (sampleArtifact) {
    const sample = sampleArtifact.value;
    validateWithSchema(readPublicReportSchema('w12-frozen-sample.schema.json'), sample, 'W12 frozen sample');
    assert(sample.sample_id === canonicalDigestWithoutField(sample, 'sample_id'), 'W12 frozen sample sample_id is stale');
    memberIds = [...assertStringList(sample.member_ids, 'W12 frozen sample member_ids')].sort();
    assert(memberIds.length === 250, `W12 frozen sample must contain exactly 250 members, found ${memberIds.length}`);
    const gate = validateW11QPublicQualityDecision(rootDir, roadmap);
    assert(gate.candidate && gate.closeout, 'W12 frozen sample requires the validated W11Q technical candidate and closeout');
    assert(gate.closeout.value.state === 'ready_for_w12' && gate.closeout.value.validation_errors.length === 0, 'W12 frozen sample public-quality closeout is not ready for W12');
  }
  if (requestArtifact) {
    assert(sampleArtifact, 'W12 package request requires the frozen sample');
    const request = requestArtifact.value;
    assertExactFields(request, ['schema_version', 'dependency_id', 'identity_state', 'frozen_sample', 'member_ids'], 'W12 package request');
    assert(request.schema_version === 1, 'W12 package request has unsupported schema version');
    assert(request.dependency_id === 'DA-R250', `W12 package request must name DA-R250, not ${request.dependency_id}`);
    assert(request.identity_state === 'placeholder_pending_ben_decision', 'W12 package request must preserve its frozen pre-approval identity state');
    assertSameArtifactReference(request.frozen_sample, { path: sampleArtifact.path, digest: sampleArtifact.digest }, 'W12 package request frozen sample');
    assert(equalSets([...assertStringList(request.member_ids, 'W12 package request member_ids')], memberIds), 'W12 package request members differ from the frozen 250');
  }

  const bindingArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.w12Binding, bindingChild.status === 'complete', 'W12-2');
  if (!bindingArtifact) {
    assert(runChild.status !== 'complete' && closeoutChild.status !== 'complete' && parent.status !== 'complete', 'W12 completion requires the exact package binding');
    return { sampleArtifact, requestArtifact, bindingArtifact: null, measurementsArtifact: null, failuresArtifact: null, boundedServingArtifact: null, closeoutArtifact: null, forecastArtifact: null };
  }
  assert(sampleArtifact && requestArtifact, 'W12 package binding requires the frozen sample and package request');
  const binding = bindingArtifact.value;
  validateWithSchema(readPublicReportSchema('w12-deal-terms-package-binding.schema.json'), binding, 'W12 package binding');
  assert(binding.binding_id === canonicalDigestWithoutField(binding, 'binding_id'), 'W12 package binding binding_id is stale');
  assertDateTime(binding.created_at, 'W12 package binding created_at');
  assertSameArtifactReference(binding.sample, { path: sampleArtifact.path, digest: sampleArtifact.digest }, 'W12 package binding sample');
  assertSameArtifactReference(binding.package_request, { path: requestArtifact.path, digest: requestArtifact.digest }, 'W12 package binding request');
  const releases = validatePinnedExternalReleases(
    rootDir,
    [{ dependency_id: 'DA-R250', receipt: binding.package_receipt }],
    { id: 'W12-2', completion_requires: ['DA-R250'] },
    roadmap,
    'W12 package binding external release',
    ['DA-R250']
  );
  assertSameArtifactReference(binding.package_receipt, releases[0].receipt, 'W12 package binding package_receipt');
  const bindingMembers = [...assertStringList(binding.package_member_ids, 'W12 package binding package_member_ids')].sort();
  assert(equalSets(bindingMembers, memberIds), 'W12 package binding members differ from the frozen 250');
  assert(equalSets(releases[0].package_deal_ids, memberIds), 'W12 DA-R250 package members differ from the frozen 250');
  assertSameArtifactReference(releases[0].request_binding, { path: requestArtifact.path, digest: requestArtifact.digest }, 'W12 DA-R250 receipt request binding');
  assert(binding.binding_status === 'bound', 'W12 package binding status must be bound');

  const requireRunArtifacts = runChild.status === 'complete' || closeoutChild.status === 'complete' || parent.status === 'complete';
  const measurementsArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.w12Measurements, requireRunArtifacts, 'W12-3');
  const failuresArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.w12Failures, requireRunArtifacts, 'W12-3');
  let runId = null;
  if (measurementsArtifact) {
    const measurements = measurementsArtifact.value;
    validateWithSchema(readPublicReportSchema('w12-run-measurements.schema.json'), measurements, 'W12 run measurements');
    assert(measurements.run_id === canonicalDigestWithoutField(measurements, 'run_id'), 'W12 run measurements run_id is stale');
    runId = measurements.run_id;
    assertDateTime(measurements.measured_at, 'W12 run measurements measured_at');
    assertSameArtifactReference(measurements.frozen_sample, { path: sampleArtifact.path, digest: sampleArtifact.digest }, 'W12 run measurements frozen sample');
    assertSameArtifactReference(measurements.package_binding, { path: bindingArtifact.path, digest: bindingArtifact.digest }, 'W12 run measurements package binding');
    assertSameArtifactReference(measurements.package_receipt, binding.package_receipt, 'W12 run measurements package receipt');
    assert(equalSets([...assertStringList(measurements.member_ids, 'W12 run measurements member_ids')], memberIds), 'W12 run measurements members differ from the frozen 250');
    assert(Array.isArray(measurements.module_measurements) && measurements.module_measurements.length === W12_REQUIRED_MODULE_IDS.length, 'W12 run measurements lack the exact module measurements');
    assert(measurements.summary.failure_count >= 0, 'W12 run measurements failure_count must be non-negative');
  }
  if (failuresArtifact) {
    assert(measurementsArtifact, 'W12 run failures require W12 run measurements');
    const failures = failuresArtifact.value;
    validateWithSchema(readPublicReportSchema('w12-run-failures.schema.json'), failures, 'W12 run failures');
    assert(failures.run_id === runId, 'W12 run failures run_id differs from W12 run measurements');
    assertSameArtifactReference(failures.measurements, { path: measurementsArtifact.path, digest: measurementsArtifact.digest }, 'W12 run failures measurements');
    assertSameArtifactReference(failures.package_binding, { path: bindingArtifact.path, digest: bindingArtifact.digest }, 'W12 run failures package binding');
    assertSameArtifactReference(failures.package_receipt, binding.package_receipt, 'W12 run failures package receipt');
    const expectedCounts = validateW12Findings(rootDir, failures.findings, 'W12 run failures');
    assertExactObjectKeys(failures.open_findings, ['critical', 'high', 'medium', 'low'], 'W12 run failures open_findings');
    assert(JSON.stringify(failures.open_findings) === JSON.stringify(expectedCounts), 'W12 run failures open_findings are stale');
    assert(measurementsArtifact.value.summary.failure_count === failures.findings.length, 'W12 run measurements failure_count is stale');
  }

  const requireCloseoutArtifacts = closeoutChild.status === 'complete' || parent.status === 'complete';
  const boundedServingArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.w12BoundedServing, requireCloseoutArtifacts, 'W12-4');
  const closeoutArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.w12Closeout, requireCloseoutArtifacts, 'W12-4');
  const forecastArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.w12Forecast, requireCloseoutArtifacts, 'W12-4');
  if (boundedServingArtifact) {
    assert(measurementsArtifact, 'W12 bounded-serving report requires W12 run measurements');
    const boundedServing = boundedServingArtifact.value;
    validateWithSchema(readPublicReportSchema('w12-bounded-serving.schema.json'), boundedServing, 'W12 bounded-serving');
    assert(boundedServing.run_id === runId, 'W12 bounded-serving run_id differs from W12 run measurements');
    assertSameArtifactReference(boundedServing.measurements, { path: measurementsArtifact.path, digest: measurementsArtifact.digest }, 'W12 bounded-serving measurements');
    assertSameArtifactReference(boundedServing.package_binding, { path: bindingArtifact.path, digest: bindingArtifact.digest }, 'W12 bounded-serving package binding');
    assert(equalSets([...assertStringList(boundedServing.served_member_ids, 'W12 bounded-serving served_member_ids')], memberIds), 'W12 bounded-serving served members differ from the frozen 250');
    assert(boundedServing.whole_corpus_in_memory === false, 'W12 bounded-serving must reject whole-corpus in-memory serving');
    assert(boundedServing.status === 'verified', 'W12 bounded-serving status must be verified');
    readReferencedArtifact(rootDir, boundedServing.evidence, 'W12 bounded-serving evidence');
  }
  if (closeoutArtifact) {
    assert(measurementsArtifact && failuresArtifact && boundedServingArtifact, 'W12 adversarial closeout requires measurements, failures and bounded-serving evidence');
    const closeout = closeoutArtifact.value;
    validateWithSchema(readPublicReportSchema('w12-adversarial-closeout.schema.json'), closeout, 'W12 adversarial closeout');
    assert(closeout.run_id === runId, 'W12 adversarial closeout run_id differs from W12 run measurements');
    assertSameArtifactReference(closeout.measurements, { path: measurementsArtifact.path, digest: measurementsArtifact.digest }, 'W12 adversarial closeout measurements');
    assertSameArtifactReference(closeout.failures, { path: failuresArtifact.path, digest: failuresArtifact.digest }, 'W12 adversarial closeout failures');
    assertSameArtifactReference(closeout.bounded_serving, { path: boundedServingArtifact.path, digest: boundedServingArtifact.digest }, 'W12 adversarial closeout bounded_serving');
    assertSameArtifactReference(closeout.package_binding, { path: bindingArtifact.path, digest: bindingArtifact.digest }, 'W12 adversarial closeout package binding');
    assertExactFields(closeout.open_findings, ['critical', 'high', 'medium', 'low'], 'W12 adversarial closeout open_findings');
    const expectedCounts = validateW12Findings(rootDir, failuresArtifact.value.findings, 'W12 adversarial closeout source failures', true);
    assert(JSON.stringify(closeout.open_findings) === JSON.stringify(expectedCounts), 'W12 adversarial closeout open_findings are stale');
    assert(expectedCounts.critical === 0 && expectedCounts.high === 0, 'W12 adversarial closeout has open critical or high findings');
    if (closeout.state === 'ready_for_w13') {
      assert(closeout.validation_errors.length === 0, 'W12 adversarial closeout cannot claim ready_for_w13 with validation errors');
    }
    if (closeoutChild.status === 'complete' || parent.status === 'complete') {
      assert(closeout.state === 'ready_for_w13' && closeout.validation_errors.length === 0, 'W12 completion requires a current ready_for_w13 adversarial closeout');
    }
  }
  if (forecastArtifact) {
    assert(measurementsArtifact && failuresArtifact && boundedServingArtifact, 'W12 forecast package requires measurements, failures and bounded-serving evidence');
    const forecast = forecastArtifact.value;
    validateWithSchema(readPublicReportSchema('w12-forecast-inputs.schema.json'), forecast, 'W12 forecast inputs');
    assert(forecast.run_id === runId, 'W12 forecast inputs run_id differs from W12 run measurements');
    assertSameArtifactReference(forecast.measurements, { path: measurementsArtifact.path, digest: measurementsArtifact.digest }, 'W12 forecast inputs measurements');
    assertSameArtifactReference(forecast.failures, { path: failuresArtifact.path, digest: failuresArtifact.digest }, 'W12 forecast inputs failures');
    assertSameArtifactReference(forecast.bounded_serving, { path: boundedServingArtifact.path, digest: boundedServingArtifact.digest }, 'W12 forecast inputs bounded_serving');
    assertSameArtifactReference(forecast.package_binding, { path: bindingArtifact.path, digest: bindingArtifact.digest }, 'W12 forecast inputs package binding');
    const expectedCounts = countOpenFindingsFromRows(failuresArtifact.value.findings);
    const expectedForecast = {
      processing_days: measurementsArtifact.value.summary.processing_seconds / 86400,
      review_days: measurementsArtifact.value.summary.review_queue_items / 250,
      repair_days: (expectedCounts.critical + expectedCounts.high + expectedCounts.medium + expectedCounts.low) / 250,
      pipeline_tail_days: Math.max(
        measurementsArtifact.value.summary.review_queue_items / 250,
        (expectedCounts.critical + expectedCounts.high + expectedCounts.medium + expectedCounts.low) / 250
      )
    };
    for (const [field, expectedValue] of Object.entries(expectedForecast)) {
      assert(forecast[field] === expectedValue, `W12 forecast inputs ${field} is stale`);
    }
  }

  return { sampleArtifact, requestArtifact, bindingArtifact, measurementsArtifact, failuresArtifact, boundedServingArtifact, closeoutArtifact, forecastArtifact };
}

function validateW13PackageRequest(rootDir, roadmap) {
  const parent = roadmap.workstreams.find((row) => row.id === 'W13');
  const planner = parent.children.find((row) => row.id === 'W13-1');
  const requestArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.w13Request, planner.status === 'complete', 'W13-1');
  if (!requestArtifact) return;
  const request = requestArtifact.value;
  assertExactFields(request, ['schema_version', 'dependency_id', 'identity_state', 'frozen_universe', 'included_member_ids'], 'W13 package request');
  assert(request.schema_version === 1, 'W13 package request has unsupported schema version');
  assert(request.dependency_id === 'DA-RU', `W13 package request must name DA-RU, not ${request.dependency_id}`);
  const expectedIdentity = roadmap.decision_gates.find((row) => row.id === 'D-DEAL-TERMS-PUBLIC-EXPANSION').status === 'approved' ? 'approved_external_mapping' : 'placeholder_pending_ben_decision';
  assert(request.identity_state === expectedIdentity, `W13 package request identity state must be ${expectedIdentity}`);
  const universe = validateGeneratedUniverse(rootDir, request.frozen_universe, parent, roadmap, 'W13 package request frozen universe');
  assert(equalSets([...assertStringList(request.included_member_ids, 'W13 package request included_member_ids')], [...universe.included]), 'W13 package request members differ from the frozen included universe');
}

function canonicalPublicCandidateId(candidate) {
  return canonicalDigestWithoutField(candidate, 'candidate_id');
}

function validatePublicReleaseContracts(rootDir, roadmap) {
  const parent = roadmap.workstreams.find((row) => row.id === 'W14');
  assert(parent?.children?.length === 4, 'W14 must have four child tasks');
  const candidateChild = parent.children.find((row) => row.id === 'W14-1');
  const gateChild = parent.children.find((row) => row.id === 'W14-2');
  const closeoutChild = parent.children.find((row) => row.id === 'W14-3');
  const cutoverChild = parent.children.find((row) => row.id === 'W14-4');
  const requireCandidateArtifacts = candidateChild.status === 'complete' || gateChild.status === 'complete' || closeoutChild.status === 'complete' || cutoverChild.status === 'complete' || parent.status === 'complete';
  const candidateArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.publicCandidate, requireCandidateArtifacts, 'W14-1');
  const rollbackArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.publicRollback, requireCandidateArtifacts, 'W14-1');
  let candidate = null;
  let publicMembers = null;
  if (candidateArtifact) {
    candidate = candidateArtifact.value;
    validateWithSchema(readPublicReportSchema('public-release-candidate.schema.json'), candidate, 'W14 public release candidate');
    assertDateTime(candidate.created_at, 'W14 public release candidate created_at');
    assert(candidate.candidate_id === canonicalPublicCandidateId(candidate), 'W14 public release candidate ID is stale');
    const w11Freeze = validateW11OperationsFreezeArtifact(rootDir, candidate.w11_operations_freeze, 'W14 candidate W11 input');
    const w12State = validateW12PublicScaleContracts(rootDir, roadmap);
    assert(w12State.closeoutArtifact, 'W14 public release candidate requires the validated W12 closeout');
    assertSameArtifactReference(candidate.w12_closeout, { path: w12State.closeoutArtifact.path, digest: w12State.closeoutArtifact.digest }, 'W14 candidate W12 input');
    assertNonStubObject(w12State.closeoutArtifact.value, 'W14 candidate W12 closeout');
    assert(w12State.closeoutArtifact.value.state === 'ready_for_w13' && w12State.closeoutArtifact.value.validation_errors.length === 0, 'W14 public release candidate requires a validated ready_for_w13 W12 closeout');
    assert(w11Freeze.value.freeze_status === 'ready_for_w11q', 'W14 public release candidate W11 input must remain ready_for_w11q');
    const completionArtifact = readReferencedJsonArtifact(rootDir, candidate.w13_completion_evidence, 'W14 candidate W13 completion');
    const universe = validateGeneratedUniverse(rootDir, completionArtifact.value.universe, roadmap.workstreams.find((row) => row.id === 'W13'), roadmap, 'W14 candidate W13 universe');
    publicMembers = [...universe.included].sort();
    const release = validatePinnedExternalReleases(rootDir, [{ dependency_id: 'DA-RU', receipt: candidate.da_ru_receipt }], { id: 'W14-1', completion_requires: ['DA-RU'] }, roadmap, 'W14 candidate DA-RU release', ['DA-RU']);
    assert(equalSets(release[0].package_deal_ids, publicMembers), 'W14 candidate DA-RU package members differ from the W13 included universe');
    assert(candidate.candidate_status === 'frozen', 'W14 public release candidate status must be frozen');
  }
  if (rollbackArtifact) {
    assert(candidateArtifact, 'W14 rollback requires the public release candidate');
    const rollback = rollbackArtifact.value;
    validateWithSchema(readPublicReportSchema('public-release-rollback.schema.json'), rollback, 'W14 rollback');
    assert(rollback.candidate_id === candidate.candidate_id, 'W14 rollback candidate ID differs from the public candidate');
    assertSameArtifactReference(rollback.candidate, { path: candidateArtifact.path, digest: candidateArtifact.digest }, 'W14 rollback candidate');
    readReferencedArtifact(rootDir, rollback.rollback_point, 'W14 rollback rollback_point');
    assert(rollback.rollback_status === 'ready', 'W14 rollback status must be ready');
  }

  const gateArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.publicGate, gateChild.status === 'complete' || closeoutChild.status === 'complete' || cutoverChild.status === 'complete' || parent.status === 'complete', 'W14-2');
  const adversarialArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.publicAdversarial, gateChild.status === 'complete' || closeoutChild.status === 'complete' || cutoverChild.status === 'complete' || parent.status === 'complete', 'W14-2');
  let adversarial = null;
  if (adversarialArtifact) {
    adversarial = adversarialArtifact.value;
    validateWithSchema(readPublicReportSchema('public-release-adversarial-result.schema.json'), adversarial, 'W14 public adversarial result');
    assert(adversarial.candidate_id === candidate.candidate_id, 'W14 public adversarial result candidate ID differs from the public candidate');
    assertSameArtifactReference(adversarial.candidate, { path: candidateArtifact.path, digest: candidateArtifact.digest }, 'W14 public adversarial result candidate');
    assertSameArtifactReference(adversarial.rollback, { path: rollbackArtifact.path, digest: rollbackArtifact.digest }, 'W14 public adversarial result rollback');
    const expectedCounts = countOpenFindingsFromRows(adversarial.findings);
    assert(JSON.stringify(adversarial.open_findings) === JSON.stringify(expectedCounts), 'W14 public adversarial result open_findings are stale');
  }
  if (gateArtifact) {
    assert(candidateArtifact && rollbackArtifact && adversarialArtifact, 'W14 gate requires candidate, rollback and adversarial records');
    const gate = gateArtifact.value;
    validateWithSchema(readPublicReportSchema('public-release-gate.schema.json'), gate, 'W14 public gate');
    assert(gate.candidate_id === candidate.candidate_id, 'W14 public gate candidate ID differs from the public candidate');
    assertSameArtifactReference(gate.candidate, { path: candidateArtifact.path, digest: candidateArtifact.digest }, 'W14 gate candidate');
    assertSameArtifactReference(gate.rollback, { path: rollbackArtifact.path, digest: rollbackArtifact.digest }, 'W14 gate rollback');
    assertSameArtifactReference(gate.w11_operations_freeze, candidate.w11_operations_freeze, 'W14 gate W11 input');
    assertSameArtifactReference(gate.w12_closeout, candidate.w12_closeout, 'W14 gate W12 input');
    assertSameArtifactReference(gate.w13_completion_evidence, candidate.w13_completion_evidence, 'W14 gate W13 input');
    assertSameArtifactReference(gate.adversarial_result, { path: adversarialArtifact.path, digest: adversarialArtifact.digest }, 'W14 gate adversarial result');
    assert(JSON.stringify(gate.open_findings) === JSON.stringify(adversarial.open_findings), 'W14 public gate open_findings are stale');
  }

  const closeoutArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.publicCloseout, closeoutChild.status === 'complete' || cutoverChild.status === 'complete' || parent.status === 'complete', 'W14-3');
  if (closeoutArtifact) {
    assert(candidateArtifact && rollbackArtifact && gateArtifact && adversarialArtifact, 'W14 closeout requires candidate, rollback, gate and adversarial records');
    const closeout = closeoutArtifact.value;
    validateWithSchema(readPublicReportSchema('public-release-closeout.schema.json'), closeout, 'W14 public closeout');
    assert(closeout.candidate_id === candidate.candidate_id, 'W14 public closeout candidate ID differs from the public candidate');
    assertSameArtifactReference(closeout.candidate, { path: candidateArtifact.path, digest: candidateArtifact.digest }, 'W14 closeout candidate');
    assertSameArtifactReference(closeout.rollback, { path: rollbackArtifact.path, digest: rollbackArtifact.digest }, 'W14 closeout rollback');
    assertSameArtifactReference(closeout.gate, { path: gateArtifact.path, digest: gateArtifact.digest }, 'W14 closeout gate');
    assertSameArtifactReference(closeout.adversarial_result, { path: adversarialArtifact.path, digest: adversarialArtifact.digest }, 'W14 closeout adversarial result');
    const expectedCounts = countOpenFindingsFromRows(adversarial.findings);
    assert(JSON.stringify(closeout.reconciled_open_findings) === JSON.stringify(expectedCounts), 'W14 public closeout finding counts are stale');
    assert(JSON.stringify(closeout.reconciled_open_findings) === JSON.stringify(gateArtifact.value.open_findings), 'W14 public closeout must reconcile gate findings exactly');
    assert(expectedCounts.critical === 0 && expectedCounts.high === 0, 'W14 public closeout has open critical or high findings');
    assert(closeout.state === 'ready_for_public_release', 'W14 public closeout is not ready for public release');
  }

  const approvalCandidateArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.publicApprovalCandidate, closeoutChild.status === 'complete' || cutoverChild.status === 'complete' || parent.status === 'complete', 'W14-3');
  let approvalCandidate = null;
  if (approvalCandidateArtifact) {
    assert(candidateArtifact && rollbackArtifact && gateArtifact && adversarialArtifact && closeoutArtifact, 'W14 final approval candidate requires candidate, rollback, gate, adversarial and closeout records');
    approvalCandidate = approvalCandidateArtifact.value;
    validateWithSchema(readPublicReportSchema('public-release-approval-candidate.schema.json'), approvalCandidate, 'W14 final approval candidate');
    assertDateTime(approvalCandidate.created_at, 'W14 final approval candidate created_at');
    assert(approvalCandidate.candidate_id === canonicalDigestWithoutField(approvalCandidate, 'candidate_id'), 'W14 final approval candidate ID is stale');
    assertSameArtifactReference(approvalCandidate.candidate, { path: candidateArtifact.path, digest: candidateArtifact.digest }, 'W14 final approval candidate release candidate');
    assertSameArtifactReference(approvalCandidate.rollback, { path: rollbackArtifact.path, digest: rollbackArtifact.digest }, 'W14 final approval candidate rollback');
    assertSameArtifactReference(approvalCandidate.gate, { path: gateArtifact.path, digest: gateArtifact.digest }, 'W14 final approval candidate gate');
    assertSameArtifactReference(approvalCandidate.adversarial_result, { path: adversarialArtifact.path, digest: adversarialArtifact.digest }, 'W14 final approval candidate adversarial result');
    assertSameArtifactReference(approvalCandidate.closeout, { path: closeoutArtifact.path, digest: closeoutArtifact.digest }, 'W14 final approval candidate closeout');
  }

  const releaseDecision = roadmap.decision_gates.find((row) => row.id === 'D-PUBLIC-RELEASE');
  const approvalArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.publicApproval, cutoverChild.status === 'complete' || ['approved', 'rejected'].includes(releaseDecision?.status), 'W14-4');
  if (approvalArtifact) {
    assert(approvalCandidateArtifact, 'W14 public approval requires the final approval candidate');
    const approval = approvalArtifact.value;
    assertExactFields(approval, ['schema_version', 'kind', 'can_be_satisfied_by_machine', 'decision_id', 'candidate_id', 'candidate_manifest_digest', 'reviewer_id', 'disposition', 'decided_at'], 'W14 public approval');
    assert(approval.schema_version === 1 && approval.kind === 'ben_public_release_approval', 'W14 public approval is not a direct Ben approval record');
    assert(approval.can_be_satisfied_by_machine === false, 'W14 public approval can be satisfied by a machine');
    assert(approval.decision_id === 'D-PUBLIC-RELEASE' && approval.reviewer_id === 'ben-goodchild', 'W14 public approval has the wrong authority identity');
    assert(approval.candidate_id === approvalCandidate.candidate_id, 'W14 public approval candidate ID differs from the final approval candidate');
    assert(approval.candidate_manifest_digest === approvalCandidateArtifact.digest, 'W14 public approval candidate manifest digest is stale');
    assert(['ben_approved', 'ben_rejected', 'ben_needs_revision', 'ben_pending'].includes(approval.disposition), 'W14 public approval has invalid disposition');
    if (approval.disposition === 'ben_approved') assert(typeof approval.decided_at === 'string' && !Number.isNaN(Date.parse(approval.decided_at)), 'W14 public approval lacks decided_at');
    if (releaseDecision.status === 'approved') {
      assert(releaseDecision.evidence_ref === PUBLIC_SCALE_PATHS.publicApproval, 'D-PUBLIC-RELEASE evidence_ref must name the public approval record');
      assert(approval.disposition === 'ben_approved', 'D-PUBLIC-RELEASE is approved without a direct ben_approved record');
      assert(releaseDecision.decided_on === approval.decided_at.slice(0, 10), 'D-PUBLIC-RELEASE decided_on differs from the direct approval date');
    }
    if (releaseDecision.status === 'rejected') {
      assert(releaseDecision.evidence_ref === PUBLIC_SCALE_PATHS.publicApproval, 'D-PUBLIC-RELEASE evidence_ref must name the public approval record');
      assert(approval.disposition === 'ben_rejected', 'D-PUBLIC-RELEASE is rejected without a direct ben_rejected record');
      assert(releaseDecision.decided_on === approval.decided_at.slice(0, 10), 'D-PUBLIC-RELEASE decided_on differs from the direct approval date');
    }
    if (approval.disposition === 'ben_approved') assert(releaseDecision.status === 'approved', 'public release approval is ben_approved while D-PUBLIC-RELEASE remains open');
    if (approval.disposition === 'ben_rejected') assert(releaseDecision.status === 'rejected', 'public release approval is ben_rejected while D-PUBLIC-RELEASE remains open');
  }

  const verificationArtifact = optionalPublicScaleArtifact(rootDir, PUBLIC_SCALE_PATHS.publicVerification, cutoverChild.status === 'complete', 'W14-4');
  if (verificationArtifact) {
    assert(approvalCandidateArtifact && approvalArtifact && candidateArtifact && rollbackArtifact, 'W14 live verification requires final candidate, direct approval, release candidate and rollback records');
    const verification = verificationArtifact.value;
    validateWithSchema(readPublicReportSchema('public-release-verification.schema.json'), verification, 'W14 public verification');
    assert(verification.candidate_id === approvalCandidate.candidate_id, 'W14 public verification names the wrong approval candidate');
    assertSameArtifactReference(verification.approval_candidate, { path: approvalCandidateArtifact.path, digest: approvalCandidateArtifact.digest }, 'W14 public verification approval candidate');
    assertSameArtifactReference(verification.approval, { path: approvalArtifact.path, digest: approvalArtifact.digest }, 'W14 public verification approval');
    assertSameArtifactReference(verification.released_candidate, { path: candidateArtifact.path, digest: candidateArtifact.digest }, 'W14 public verification released candidate');
    assertSameArtifactReference(verification.rollback, { path: rollbackArtifact.path, digest: rollbackArtifact.digest }, 'W14 public verification rollback');
    assert(verification.verification_status === 'verified', 'W14 live release did not verify');
    assert(typeof verification.verified_at === 'string' && !Number.isNaN(Date.parse(verification.verified_at)), 'W14 public verification has invalid verified_at');
    assert(approvalArtifact.value.disposition === 'ben_approved', 'W14 public verification lacks direct Ben approval');
  }
}

function validateDealTermsPublicExpansionDecision(rootDir, roadmap, approvalSchema) {
  const byId = new Map(roadmap.workstreams.map((row) => [row.id, row]));
  const expansionDecision = roadmap.decision_gates.find((row) => row.id === 'D-DEAL-TERMS-PUBLIC-EXPANSION');
  assert(equalSets(expansionDecision?.depends_on || [], ['W12-1']), 'D-DEAL-TERMS-PUBLIC-EXPANSION must depend on the frozen W12-1 request');
  const result = validateDecisionCandidateGate(rootDir, roadmap, approvalSchema, {
    decisionId: 'D-DEAL-TERMS-PUBLIC-EXPANSION',
    stage: 'DEAL_TERMS_PUBLIC_EXPANSION',
    label: 'Deal Terms public expansion',
    candidatePath: DECISION_GATE_PATHS.expansionCandidate,
    approvalPath: DECISION_GATE_PATHS.expansionApproval,
    candidateSchemaPath: 'docs/reports/deal-terms-public-expansion-candidate.schema.json',
    validateCandidate(candidate) {
      const request = readReferencedJsonArtifact(rootDir, candidate.initial_request, 'Deal Terms public expansion initial request');
      assert(request.value.dependency_id === 'DA-R250', 'Deal Terms public expansion initial request must be the DA-R250 request');
      assert(candidate.requested_producer_branch?.name === 'Precedent Machine', 'Deal Terms public expansion requested_producer_branch must name Precedent Machine');
      assert(typeof candidate.requested_producer_branch?.branch === 'string' && candidate.requested_producer_branch.branch.length > 0, 'Deal Terms public expansion requested_producer_branch must name a non-empty branch');
      const candidateIds = candidate.mappings.map((row) => row.dependency_id);
      assert(equalSets(candidateIds, ['DA-R250', 'DA-RU']) && new Set(candidateIds).size === 2, 'Deal Terms public expansion candidate must map DA-R250 and DA-RU exactly once');
      for (const mapping of candidate.mappings) {
        assert(mapping.owner === 'Precedent Machine', `Deal Terms public expansion ${mapping.dependency_id} owner must be Precedent Machine`);
        assert(!mapping.external_ref.includes('placeholder'), `Deal Terms public expansion ${mapping.dependency_id} external_ref must contain the post-approval producer mapping`);
      }
      assert(equalSets(normalizeRequiredCaseIds(candidate, 'Deal Terms public expansion candidate'), ['public-expansion-producer-and-mapping']), 'Deal Terms public expansion candidate has the wrong approval-case set');
    }
  });
  const commitment = optionalDecisionArtifact(rootDir, DECISION_GATE_PATHS.expansionCommitment, 'Deal Terms public expansion producer commitment');
  if (commitment) {
    validateWithSchema(readJson(path.join(rootDir, 'docs/reports/deal-terms-public-expansion-commitment.schema.json')), commitment.value, 'Deal Terms public expansion producer commitment');
    const commitmentPayload = { ...commitment.value };
    delete commitmentPayload.commitment_id;
    assert(commitment.value.commitment_id === sha256Digest(Buffer.from(JSON.stringify(commitmentPayload))), 'Deal Terms public expansion producer commitment ID is stale');
    assert(result.decision.status === 'approved', 'Deal Terms public expansion producer commitment cannot exist before Ben approves the branch authorisation');
    assert(result.candidate, 'Deal Terms public expansion producer commitment requires the approved candidate');
    assertSameArtifactReference(commitment.value.approved_candidate, { path: result.candidate.path, digest: result.candidate.digest }, 'Deal Terms public expansion producer commitment approved_candidate');
    const commitmentIds = commitment.value.mappings.map((row) => row.dependency_id);
    assert(equalSets(commitmentIds, ['DA-R250', 'DA-RU']) && new Set(commitmentIds).size === 2, 'Deal Terms public expansion commitment must map DA-R250 and DA-RU exactly once');
  }
  const dependencies = ['DA-R250', 'DA-RU'].map((id) => byId.get(id));
  const requirePlaceholders = result.decision.status !== 'approved' || !commitment;
  if (requirePlaceholders) {
    for (const dependency of dependencies) {
      assert(dependency.owner === 'Unassigned external programme, pending Ben decision', `${dependency.id} must keep the unassigned external owner while the expansion decision is open`);
      assert(dependency.external_ref?.includes('Deal Storylines placeholder only'), `${dependency.id} must remain an explicit Deal Storylines placeholder while the expansion decision is open`);
      assert(dependency.status !== 'complete', `${dependency.id} cannot complete before a matching producer commitment exists`);
    }
  } else {
    assert(result.candidate, 'approved Deal Terms public expansion lacks its candidate');
    for (const dependency of dependencies) {
      const mapping = result.candidate.value.mappings.find((row) => row.dependency_id === dependency.id);
      const committedMapping = commitment.value.mappings.find((row) => row.dependency_id === dependency.id);
      assert(committedMapping?.producer_milestone_id === mapping.producer_milestone_id, `Deal Terms public expansion ${dependency.id} producer milestone differs from the producer commitment`);
      assert(dependency.owner === mapping.owner, `${dependency.id} owner differs from the approved producer mapping`);
      assert(dependency.external_ref === mapping.external_ref, `${dependency.id} external_ref differs from the approved producer mapping`);
      if (dependency.status === 'complete') {
        const receiptDirectory = path.join(rootDir, 'docs/reports/external-delivery-receipts', dependency.id);
        const receiptFiles = fs.existsSync(receiptDirectory)
          ? fs.readdirSync(receiptDirectory).filter((name) => name.endsWith('.json')).sort()
          : [];
        assert(receiptFiles.length === 1, `${dependency.id} complete state requires exactly one current external delivery receipt`);
        const receiptPath = `docs/reports/external-delivery-receipts/${dependency.id}/${receiptFiles[0]}`;
        const receiptFile = assertRegularFileInsideRoot(rootDir, receiptPath, `${dependency.id} completion receipt`);
        const releases = validatePinnedExternalReleases(rootDir, [{ dependency_id: dependency.id, receipt: { path: receiptPath, digest: sha256Digest(fs.readFileSync(receiptFile)) } }], dependency, roadmap, `${dependency.id} completion receipt`, [dependency.id]);
        const requestPath = dependency.id === 'DA-R250' ? PUBLIC_SCALE_PATHS.w12Request : PUBLIC_SCALE_PATHS.w13Request;
        const requestFile = assertRegularFileInsideRoot(rootDir, requestPath, `${dependency.id} exact request`);
        assertSameArtifactReference(releases[0].request_binding, { path: requestPath, digest: sha256Digest(fs.readFileSync(requestFile)) }, `${dependency.id} completion receipt request binding`);
      }
    }
  }
  return result;
}

function validateProgrammePublicScaleContracts(rootDir, roadmap) {
  const byId = new Map(roadmap.workstreams.map((row) => [row.id, row]));
  const w12 = byId.get('W12');
  const w13 = byId.get('W13');
  const w14 = byId.get('W14');
  const expansionDecision = roadmap.decision_gates.find((row) => row.id === 'D-DEAL-TERMS-PUBLIC-EXPANSION');
  const approvalSchema = readJson(path.join(rootDir, 'docs/core/APPROVAL-RECORD.schema.json'));
  assert(byId.get('DA-RP')?.name === 'Public release of shared 50', 'DA-RP must remain the public release of the shared 50 only');
  assert(['open', 'approved', 'rejected'].includes(expansionDecision?.status), 'D-DEAL-TERMS-PUBLIC-EXPANSION has an invalid lifecycle state');
  assert(byId.get('DA-R250')?.work_type === 'external' && equalSets(byId.get('DA-R250').start_after, ['W12-1']) && equalSets(byId.get('DA-R250').decision_requires || [], ['D-DEAL-TERMS-PUBLIC-EXPANSION']), 'DA-R250 must remain a DS placeholder that starts after W12-1 and requires D-DEAL-TERMS-PUBLIC-EXPANSION');
  assert(byId.get('DA-RU')?.work_type === 'external' && equalSets(byId.get('DA-RU').start_after, ['W13-1']) && equalSets(byId.get('DA-RU').decision_requires || [], ['D-DEAL-TERMS-PUBLIC-EXPANSION']), 'DA-RU must remain a DS placeholder that starts after W13-1 and requires D-DEAL-TERMS-PUBLIC-EXPANSION');
  assert(equalSets(w12.children.find((row) => row.id === 'W12-2')?.completion_requires || [], ['DA-R250']), 'W12-2 must require DA-R250 only');
  assert(equalSets(w13.children.find((row) => row.id === 'W13-3')?.completion_requires || [], ['W13-2', 'DA-RU']), 'W13-3 must require W13-2 and DA-RU');
  assert(equalSets(w14.children.find((row) => row.id === 'W14-1')?.completion_requires || [], ['DA-RU']), 'W14-1 must require DA-RU');
  assert(equalSets(w14.children.find((row) => row.id === 'W14-3')?.decision_requires || [], []), 'W14-3 must freeze the approval candidate before Ben decides');
  assert(equalSets(w14.children.find((row) => row.id === 'W14-4')?.decision_requires || [], ['D-PUBLIC-RELEASE']), 'W14-4 must require D-PUBLIC-RELEASE');
  const releaseDecision = roadmap.decision_gates.find((row) => row.id === 'D-PUBLIC-RELEASE');
  assert(releaseDecision && equalSets(releaseDecision.depends_on, ['W14-3']), 'D-PUBLIC-RELEASE must depend on W14-3');
  const publicMilestone = roadmap.milestones.find((row) => row.id === 'M3');
  assert(equalSets(publicMilestone.depends_on, ['W14', 'DA-RU']), 'M3 must depend on W14 and DA-RU, not DA-RP');
  assert(publicMilestone.decision_requires.includes('D-PUBLIC-RELEASE'), 'M3 must require D-PUBLIC-RELEASE');
  const w14Brief = readJson(path.join(rootDir, 'docs/workstreams/W14-4.json'));
  assert(!(w14Brief.files_owned || []).includes(PUBLIC_SCALE_PATHS.publicApproval), 'W14-4 must not own the direct public approval record');
  assert((w14Brief.files_read_only || []).includes(PUBLIC_SCALE_PATHS.publicApproval), 'W14-4 must read the direct public approval record');
  validateW11QPublicQualityDecision(rootDir, roadmap);
  validateDealTermsPublicExpansionDecision(rootDir, roadmap, approvalSchema);
  validateW12PublicScaleContracts(rootDir, roadmap);
  validateW13PackageRequest(rootDir, roadmap);
  validatePublicReleaseContracts(rootDir, roadmap);
}

function candidateApprovalCases(candidate, label) {
  const collections = ['approval_cases', 'cases', 'workflow_cases']
    .filter((field) => Array.isArray(candidate[field]));
  assert(collections.length === 1, `${label} must have exactly one approval-case collection`);
  const rows = candidate[collections[0]];
  assert(rows.length > 0, `${label} has no approval cases`);
  const seen = new Set();
  return rows.map((row, index) => {
    assert(row && typeof row.approval_case_id === 'string' && row.approval_case_id, `${label} approval case ${index + 1} lacks approval_case_id`);
    assert(!seen.has(row.approval_case_id), `${label} has duplicate approval_case_id ${row.approval_case_id}`);
    seen.add(row.approval_case_id);
    return {
      id: row.approval_case_id,
      required: row.approval_required !== false && row.required !== false
    };
  });
}

function assertApprovalAndAiVocabularySeparation(approvalSchema, aiEvalSchema) {
  const approvalKind = approvalSchema.properties.kind.const;
  const aiKind = aiEvalSchema.properties.kind.const;
  assert(approvalKind !== aiKind, 'approval and AI evaluation kinds overlap');
  assert(approvalSchema.properties.can_be_satisfied_by_machine.const === false, 'approval schema permits machine satisfaction');
  assert(aiEvalSchema.properties.can_satisfy_approval.const === false, 'AI evaluation schema permits approval satisfaction');
  const approvalValues = new Set([
    ...approvalSchema.properties.dispositions.items.properties.disposition.enum,
    ...approvalSchema.properties.overall_disposition.enum
  ]);
  for (const result of aiEvalSchema.properties.result.enum) {
    assert(!approvalValues.has(result), `AI evaluation result ${result} overlaps Ben approval vocabulary`);
  }
}

function validateApprovalRecord(
  approval,
  candidate,
  candidateBytes,
  expectedStage,
  approvalSchema,
  label = 'approval record',
  candidateRootDir = path.resolve(__dirname, '..'),
  roadmap = null
) {
  validateWithSchema(approvalSchema, approval, label);
  assert(approval.kind === 'ben_approval', `${label} is not a Ben approval record`);
  assert(approval.can_be_satisfied_by_machine === false, `${label} can be satisfied by a machine`);
  assert(approval.stage === expectedStage, `${label} stage ${approval.stage} does not match ${expectedStage}`);
  const authorityRefs = {
    W10_FIXED_50_RELEASE: 'docs/core/DECISIONS.md#w10-internal-proof-release-approval',
    W6I_EXPECTED_DOCUMENT_RULES: 'docs/core/DECISIONS.md#expected-document-rule-catalogue-approval',
    DEAL_TERMS_PUBLIC_EXPANSION: 'docs/core/DECISIONS.md#deal-terms-public-expansion',
    SALE_PROCESS_TAXONOMY: 'docs/core/DECISIONS.md#sale-process-legal-taxonomy',
    PROOF_CORPUS_50: 'docs/core/DECISIONS.md#proof-corpus-50-approval'
  };
  if (authorityRefs[expectedStage]) {
    const authorityLabel = expectedStage === 'W10_FIXED_50_RELEASE' ? 'W10' : expectedStage;
    assert(approval.authority_ref === authorityRefs[expectedStage], `${label} has the wrong ${authorityLabel} authority_ref`);
  }
  const config = approvalGateConfigForStage(expectedStage);
  const actualDigest = sha256Digest(candidateBytes);
  assert(approval.candidate_manifest_digest === actualDigest, `${label} candidate manifest digest is stale: expected ${actualDigest}`);
  assert(typeof candidate.candidate_id === 'string' && candidate.candidate_id.length > 0, `${label} candidate manifest lacks candidate_id`);
  assertExactDigest(candidate.candidate_id, `${label} candidate_id`);
  const actualCandidateId = expectedStage === 'W10_FIXED_50_RELEASE'
    ? config.candidateIdFromManifest(candidateRootDir, candidate, `${label} candidate`, roadmap ?? readJson(path.join(candidateRootDir, 'docs/core/ROADMAP.json')))
    : config.candidateIdFromManifest(candidateRootDir, candidate, `${label} candidate`);
  assert(candidate.candidate_id === actualCandidateId, `${label} candidate ID is stale: expected ${actualCandidateId}`);
  assert(approval.candidate_id === candidate.candidate_id, `${label} candidate ID does not match the candidate manifest`);

  const candidateCases = candidateApprovalCases(candidate, `${label} candidate`);
  const candidateById = new Map(candidateCases.map((row) => [row.id, row]));
  const approvalById = new Map();
  for (const disposition of approval.dispositions) {
    assert(!approvalById.has(disposition.approval_case_id), `${label} has duplicate approval_case_id ${disposition.approval_case_id}`);
    assert(candidateById.has(disposition.approval_case_id), `${label} names unknown approval_case_id ${disposition.approval_case_id}`);
    const candidateCase = candidateById.get(disposition.approval_case_id);
    assert(disposition.required === candidateCase.required, `${label} changes required state for ${disposition.approval_case_id}`);
    approvalById.set(disposition.approval_case_id, disposition);
  }
  for (const candidateCase of candidateCases.filter((row) => row.required)) {
    assert(approvalById.has(candidateCase.id), `${label} lacks required approval_case_id ${candidateCase.id}`);
  }
  return { candidateCases, approvalById };
}

function approvalCanCloseTask(approval, candidateCases, approvalById) {
  if (approval.review_status !== 'complete' || approval.overall_disposition !== 'ben_approved') return false;
  return candidateCases
    .filter((row) => row.required)
    .every((row) => approvalById.get(row.id)?.disposition === 'ben_approved');
}

const DECISION_GATE_PATHS = {
  w6iCandidate: 'docs/reports/w6i-expected-document-rules-candidate.json',
  w6iApproval: 'docs/reports/w6i-expected-document-rules-approval.json',
  w6iCloseout: 'docs/reports/w6i-expected-document-rules-closeout.json',
  expansionCandidate: 'docs/reports/deal-terms-public-expansion-candidate.json',
  expansionApproval: 'docs/reports/deal-terms-public-expansion-approval.json',
  expansionCommitment: 'docs/reports/external-delivery-receipts/deal-terms-public-expansion-commitment.json',
  publicQualityCandidate: 'docs/reports/public-quality-gate-candidate.json',
  publicQualityCloseout: 'docs/reports/public-quality-gate-closeout.json',
  saleProcessTaxonomyCandidate: 'docs/reports/sale-process-taxonomy-candidate.json',
  saleProcessTaxonomyApproval: 'docs/reports/sale-process-taxonomy-approval.json',
  proofCorpusCandidate: 'docs/reports/proof-corpus-50-candidate.json',
  proofCorpusApproval: 'docs/reports/proof-corpus-50-approval.json',
  proofCorpusCloseout: 'docs/reports/proof-corpus-50-closeout.json'
};

const PUBLIC_QUALITY_THRESHOLD_IDS = [
  'corpus_scope', 'module_scope', 'blocker_classes', 'module_completeness',
  'evidence_validity', 'legal_review_residuals', 'search_quality',
  'compare_quality', 'runtime_quality', 'alert_quality', 'severity_rules'
];
const W11Q_CANONICAL_EVIDENCE_PATHS = {
  W8: 'docs/reports/five-deal-gate-closeout.json',
  W9: 'docs/reports/fixed-50-closeout.json',
  W10: 'docs/reports/w10-release-closeout.json',
  W11: 'docs/reports/w11-operations-freeze.json'
};
const W12_REQUIRED_MODULE_IDS = [
  'overview',
  'documents',
  'deal-terms',
  'sale-process',
  'opinions-projections',
  'management-interests',
  'search',
  'comparison',
  'evidence',
  'corrections',
  'status',
  'alerts'
];

const SALE_PROCESS_TAXONOMY_CASE_IDS = [
  'bidder-identity-and-counting', 'contact-and-participation',
  'bidder-state-transitions', 'bid-and-price-rounds', 'exclusivity',
  'board-meetings-and-attendees', 'deal-jump', 'disclosure-ordering'
];

const PROOF_CORPUS_50_CASE_IDS = [
  'exact-50-membership', 'reviewed-source-manifest', 'typed-gaps-and-exclusions'
];

const PROOF_QUALITY_CASE_IDS = [
  'factual-accuracy', 'required-field-completeness', 'review-queue', 'query-quality'
];

function optionalDecisionArtifact(rootDir, artifactPath, label) {
  if (!fs.existsSync(path.join(rootDir, artifactPath))) return null;
  const file = assertRegularFileInsideRoot(rootDir, artifactPath, label);
  const bytes = fs.readFileSync(file);
  return { path: artifactPath, digest: sha256Digest(bytes), bytes, value: JSON.parse(bytes.toString('utf8')) };
}

function validateDecisionCandidateGate(rootDir, roadmap, approvalSchema, options) {
  const decision = roadmap.decision_gates.find((row) => row.id === options.decisionId);
  assert(decision, `ROADMAP lacks ${options.decisionId}`);
  const candidate = optionalDecisionArtifact(rootDir, options.candidatePath, `${options.label} candidate`);
  const approval = optionalDecisionArtifact(rootDir, options.approvalPath, `${options.label} approval`);
  if (!candidate) {
    assert(!approval, `${options.label} approval exists without its candidate`);
    assert(!['approved', 'rejected'].includes(decision.status), `${options.decisionId} non-open state requires ${options.candidatePath}`);
    return { decision, candidate: null, approval: null, approvalValidation: null };
  }
  validateWithSchema(readJson(path.join(rootDir, options.candidateSchemaPath)), candidate.value, `${options.label} candidate`);
  assert(candidate.value.candidate_id === candidateIdFromCanonicalManifest(rootDir, candidate.value, `${options.label} candidate`), `${options.label} candidate ID is stale`);
  options.validateCandidate(candidate.value);
  if (!approval) {
    assert(!['approved', 'rejected'].includes(decision.status), `${options.decisionId} non-open state requires ${options.approvalPath}`);
    return { decision, candidate, approval: null, approvalValidation: null };
  }
  const approvalValidation = validateApprovalRecord(
    approval.value,
    candidate.value,
    candidate.bytes,
    options.stage,
    approvalSchema,
    `${options.label} approval`,
    rootDir,
    roadmap
  );
  const closes = approvalCanCloseTask(approval.value, approvalValidation.candidateCases, approvalValidation.approvalById);
  if (decision.status === 'open') {
    assert(decision.decided_on === null && decision.evidence_ref === null, `open ${options.decisionId} must not carry approval evidence`);
    assert(!closes, `${options.decisionId} remains open after direct Ben approval completed`);
  } else if (decision.status === 'approved') {
    assert(closes, `${options.decisionId} is approved without a complete direct ben_approved record`);
    assert(decision.evidence_ref === options.approvalPath, `${options.decisionId} evidence_ref does not name the direct approval record`);
    assert(decision.decided_on === approval.value.recorded_at.slice(0, 10), `${options.decisionId} decided_on differs from the direct approval date`);
  } else if (decision.status === 'rejected') {
    assert(approval.value.review_status === 'complete' && approval.value.overall_disposition === 'ben_rejected', `${options.decisionId} is rejected without a complete direct ben_rejected record`);
    assert(decision.evidence_ref === options.approvalPath, `${options.decisionId} evidence_ref does not name the direct approval record`);
    assert(decision.decided_on === approval.value.recorded_at.slice(0, 10), `${options.decisionId} decided_on differs from the direct approval date`);
  } else {
    throw new Error(`${options.decisionId} has an invalid lifecycle state`);
  }
  return { decision, candidate, approval, approvalValidation };
}

function validateW6IExpectedDocumentDecision(rootDir, roadmap, approvalSchema) {
  const result = validateDecisionCandidateGate(rootDir, roadmap, approvalSchema, {
    decisionId: 'D-W6I-EXPECTED-DOCUMENT-RULES',
    stage: 'W6I_EXPECTED_DOCUMENT_RULES',
    label: 'W6I expected-document',
    candidatePath: DECISION_GATE_PATHS.w6iCandidate,
    approvalPath: DECISION_GATE_PATHS.w6iApproval,
    candidateSchemaPath: 'docs/reports/w6i-expected-document-rules-candidate.schema.json',
    validateCandidate(candidate) {
      readReferencedArtifact(rootDir, candidate.catalogue, 'W6I expected-document candidate catalogue');
      readReferencedArtifact(rootDir, candidate.catalogue_schema, 'W6I expected-document candidate catalogue schema');
      assert(equalSets(normalizeRequiredCaseIds(candidate, 'W6I expected-document candidate'), ['expected-document-rule-catalogue']), 'W6I expected-document candidate has the wrong approval-case set');
    }
  });
  const child = roadmap.workstreams.find((row) => row.id === 'W6I').children.find((row) => row.id === 'W6I-1A');
  const closeout = optionalDecisionArtifact(rootDir, DECISION_GATE_PATHS.w6iCloseout, 'W6I expected-document closeout');
  if (!closeout) {
    assert(child.status !== 'complete', `W6I-1A cannot complete without ${DECISION_GATE_PATHS.w6iCloseout}`);
    return result;
  }
  assert(result.candidate && result.approval, 'W6I expected-document closeout requires candidate and approval');
  validateWithSchema(readJson(path.join(rootDir, 'docs/reports/w6i-expected-document-rules-closeout.schema.json')), closeout.value, 'W6I expected-document closeout');
  assertSameArtifactReference(closeout.value.candidate, { path: result.candidate.path, digest: result.candidate.digest }, 'W6I expected-document closeout candidate');
  assertSameArtifactReference(closeout.value.approval, { path: result.approval.path, digest: result.approval.digest }, 'W6I expected-document closeout approval');
  if (closeout.value.state === 'ready_for_rule_execution') {
    assert(result.decision.status === 'approved' && closeout.value.validation_errors.length === 0, 'W6I expected-document closeout cannot claim ready before exact direct approval');
  }
  if (child.status === 'complete') {
    assert(result.decision.status === 'approved' && closeout.value.state === 'ready_for_rule_execution' && closeout.value.validation_errors.length === 0, 'W6I-1A cannot complete without a current approved expected-document closeout');
  }
  return result;
}

function validateSaleProcessTaxonomyDecision(rootDir, roadmap, approvalSchema) {
  const w3b = roadmap.workstreams.find((row) => row.id === 'W3B');
  assert(w3b?.children?.some((row) => row.id === 'W3B-0'), 'W3B lacks the pre-classification taxonomy candidate child');
  const decision = roadmap.decision_gates.find((row) => row.id === 'D-SALE-PROCESS-TAXONOMY');
  assert(equalSets(decision?.depends_on || [], ['W3B-0']), 'D-SALE-PROCESS-TAXONOMY must depend on W3B-0');
  for (const id of ['W3B-3', 'W3B-8', 'W3B-9']) {
    const child = w3b.children.find((row) => row.id === id);
    assert(equalSets(child?.decision_requires || [], ['D-SALE-PROCESS-TAXONOMY']), `${id} must require the approved Sale Process taxonomy before governed publication`);
  }
  return validateDecisionCandidateGate(rootDir, roadmap, approvalSchema, {
    decisionId: 'D-SALE-PROCESS-TAXONOMY',
    stage: 'SALE_PROCESS_TAXONOMY',
    label: 'Sale Process taxonomy',
    candidatePath: DECISION_GATE_PATHS.saleProcessTaxonomyCandidate,
    approvalPath: DECISION_GATE_PATHS.saleProcessTaxonomyApproval,
    candidateSchemaPath: 'docs/reports/sale-process-taxonomy-candidate.schema.json',
    validateCandidate(candidate) {
      const taxonomyArtifact = readReferencedJsonArtifact(rootDir, candidate.taxonomy, 'Sale Process taxonomy catalogue');
      validateWithSchema(readJson(path.join(rootDir, 'docs/contracts/sale-process-taxonomy.schema.json')), taxonomyArtifact.value, 'Sale Process taxonomy catalogue');
      assert(equalSets(taxonomyArtifact.value.approval_case_ids, SALE_PROCESS_TAXONOMY_CASE_IDS), 'Sale Process taxonomy catalogue has the wrong approval-case set');
      const ruleCases = taxonomyArtifact.value.rules.map((row) => row.approval_case_id);
      assert(equalSets(ruleCases, SALE_PROCESS_TAXONOMY_CASE_IDS) && new Set(ruleCases).size === SALE_PROCESS_TAXONOMY_CASE_IDS.length, 'Sale Process taxonomy rules must cover every approval case exactly once');
      const passagesArtifact = readReferencedJsonArtifact(rootDir, candidate.worked_passages, 'Sale Process taxonomy worked passages');
      validateWithSchema(readJson(path.join(rootDir, 'docs/reports/sale-process-taxonomy-worked-passages.schema.json')), passagesArtifact.value, 'Sale Process taxonomy worked passages');
      const passageCases = passagesArtifact.value.cases.map((row) => row.approval_case_id);
      assert(equalSets(passageCases, SALE_PROCESS_TAXONOMY_CASE_IDS) && new Set(passageCases).size === SALE_PROCESS_TAXONOMY_CASE_IDS.length, 'Sale Process taxonomy worked passages must cover every approval case exactly once');
      for (const row of passagesArtifact.value.cases) readReferencedArtifact(rootDir, row.source, `Sale Process taxonomy ${row.approval_case_id} source`);
      assert(equalSets(normalizeRequiredCaseIds(candidate, 'Sale Process taxonomy candidate'), SALE_PROCESS_TAXONOMY_CASE_IDS), 'Sale Process taxonomy candidate has the wrong approval-case set');
    }
  });
}

function proofCorpusRows(value, label) {
  const rows = Array.isArray(value)
    ? value
    : ['candidate_member_ids', 'transactions', 'rows', 'members', 'reviews', 'outcomes']
      .map((field) => value?.[field])
      .find(Array.isArray);
  assert(Array.isArray(rows), `${label} must contain a member row array`);
  return rows.map((row, index) => {
    if (typeof row === 'string') return row;
    assert(row && typeof row === 'object' && !Array.isArray(row), `${label} row ${index + 1} is invalid`);
    const id = row.member_id || row.transaction_id || row.slug;
    assert(typeof id === 'string' && id.length > 0, `${label} row ${index + 1} lacks a stable transaction ID`);
    return id;
  });
}

const PROOF_CORPUS_TERMINAL_ADMISSION_STATES = new Set([
  'admitted',
  'replaced_with_admitted_source',
  'reviewed_terminal_gap'
]);

const PROOF_CORPUS_COVERAGE_STATE_ALIASES = new Map([
  ['admitted_source', 'admitted_source'],
  ['covered_by_admitted_source', 'admitted_source'],
  ['reviewed_gap', 'reviewed_gap'],
  ['typed_reviewed_gap', 'reviewed_gap']
]);

function proofCorpusSourceRows(row, label) {
  const collections = ['selected_sources', 'sources', 'source_rows']
    .map((field) => [field, row?.[field]])
    .filter((entry) => Array.isArray(entry[1]));
  assert(collections.length === 1, `${label} must contain exactly one selected-source array`);
  const rows = collections[0][1];
  assert(rows.length > 0, `${label} selected-source array must not be empty`);
  const seen = new Set();
  return rows.map((source, index) => {
    const sourceLabel = `${label} source ${index + 1}`;
    assert(source && typeof source === 'object' && !Array.isArray(source), `${sourceLabel} is invalid`);
    const sourceId = source.source_row_id || source.source_id || source.id;
    assert(typeof sourceId === 'string' && sourceId.length > 0, `${sourceLabel} lacks source_row_id`);
    assert(!seen.has(sourceId), `${label} repeats selected source ${sourceId}`);
    seen.add(sourceId);
    assert(source.selected_for_proof === true, `${sourceLabel} must be selected_for_proof`);
    const closureState = source.admission_closure_state || source.admission_state;
    assert(typeof closureState === 'string' && closureState.length > 0, `${sourceLabel} lacks admission_closure_state`);
    assert(PROOF_CORPUS_TERMINAL_ADMISSION_STATES.has(closureState), `${sourceLabel} admission state ${closureState} is not terminal`);
    assert(source.implies_admission !== true, `${sourceLabel} must not infer admission`);
    assert(source.implies_ben_approval !== true, `${sourceLabel} must not infer Ben approval`);
    const producerMessageId = source.producer_message_id || source.producer_row?.message_id || source.producer_fields?.message_id;
    if (producerMessageId === 'A-0008') {
      const targetCik = source.target_cik ?? source.producer_row?.target_cik ?? source.producer_fields?.target_cik ?? null;
      const transactionAnchor = source.transaction_anchor ?? source.producer_row?.transaction_anchor ?? source.producer_fields?.transaction_anchor ?? null;
      const ordinal = source.ordinal ?? source.producer_row?.ordinal ?? source.producer_fields?.ordinal ?? null;
      const amendmentStatus = source.amendment_status ?? source.producer_row?.amendment_status ?? source.producer_fields?.amendment_status ?? null;
      const dsReviewEvidence = source.deal_storylines_review || source.ds_review || null;
      assert(targetCik === null, `${sourceLabel} must not promote A-0008 target_cik before Deal Storylines review`);
      assert(transactionAnchor === null, `${sourceLabel} must not promote A-0008 transaction_anchor before Deal Storylines review`);
      assert(ordinal === null, `${sourceLabel} must not promote A-0008 ordinal before Deal Storylines review`);
      if (amendmentStatus !== null && amendmentStatus !== 'NOT_EXAMINED') {
        assert(dsReviewEvidence && typeof dsReviewEvidence === 'object' && !Array.isArray(dsReviewEvidence), `${sourceLabel} cannot change A-0008 amendment_status without Deal Storylines review evidence`);
        const reviewerId = dsReviewEvidence.reviewer_id || dsReviewEvidence.reviewed_by;
        assert(typeof reviewerId === 'string' && reviewerId.length > 0, `${sourceLabel} Deal Storylines review evidence lacks reviewer_id`);
        const evidence = dsReviewEvidence.evidence || dsReviewEvidence.evidence_ref;
        assert(evidence && typeof evidence === 'object' && !Array.isArray(evidence), `${sourceLabel} Deal Storylines review evidence must be a digest-bound artifact reference`);
        readReferencedArtifact(rootDir, evidence, `${sourceLabel} Deal Storylines review evidence`);
      }
    }
    return { sourceId, closureState, admitted: closureState === 'admitted' };
  });
}

function normalizeProofCorpusManifestRows(value, label) {
  const rows = value?.rows;
  assert(Array.isArray(rows), `${label} must contain rows`);
  const seen = new Set();
  return rows.map((row, index) => {
    const rowLabel = `${label} row ${index + 1}`;
    assert(row && typeof row === 'object' && !Array.isArray(row), `${rowLabel} is invalid`);
    const transactionId = row.transaction_id || row.member_id || row.slug;
    assert(typeof transactionId === 'string' && transactionId.length > 0, `${rowLabel} lacks transaction_id`);
    assert(!seen.has(transactionId), `${label} repeats transaction ${transactionId}`);
    seen.add(transactionId);
    return { transactionId, sources: proofCorpusSourceRows(row, rowLabel) };
  });
}

function normalizeProofCorpusReviewRows(value, label, manifestByTransaction) {
  const rows = value?.rows;
  assert(Array.isArray(rows), `${label} must contain rows`);
  const seenTransactions = new Set();
  return rows.map((row, index) => {
    const rowLabel = `${label} row ${index + 1}`;
    assert(row && typeof row === 'object' && !Array.isArray(row), `${rowLabel} is invalid`);
    const transactionId = row.transaction_id || row.member_id || row.slug;
    assert(typeof transactionId === 'string' && transactionId.length > 0, `${rowLabel} lacks transaction_id`);
    assert(!seenTransactions.has(transactionId), `${label} repeats transaction ${transactionId}`);
    seenTransactions.add(transactionId);
    assert(row.opened_and_checked === true, `${rowLabel} must record opened_and_checked true`);
    const firstReviewerId = row.first_reviewer_id || row.initial_review?.reviewer_id;
    assert(typeof firstReviewerId === 'string' && firstReviewerId.length > 0, `${rowLabel} lacks first reviewer identity`);
    const secondReview = row.second_review;
    assert(secondReview && typeof secondReview === 'object' && !Array.isArray(secondReview), `${rowLabel} lacks second_review`);
    const secondReviewerId = secondReview.reviewer_id || secondReview.reviewed_by;
    assert(typeof secondReviewerId === 'string' && secondReviewerId.length > 0, `${rowLabel} second_review lacks reviewer_id`);
    assert(secondReviewerId !== firstReviewerId, `${rowLabel} second_review must be independent`);
    assert(row.unresolved_blocker !== true, `${rowLabel} has an unresolved blocker`);
    if (typeof row.blocker_state === 'string') assert(!['open', 'unresolved', 'blocked'].includes(row.blocker_state), `${rowLabel} blocker_state ${row.blocker_state} is unresolved`);
    if (Array.isArray(row.unresolved_blockers)) assert(row.unresolved_blockers.length === 0, `${rowLabel} has unresolved blockers`);
    const coverageRows = ['expected_roles', 'role_coverage', 'coverage']
      .map((field) => row[field])
      .find(Array.isArray);
    assert(Array.isArray(coverageRows) && coverageRows.length > 0, `${rowLabel} lacks expected role coverage`);
    const admittedSourceIds = new Set((manifestByTransaction.get(transactionId)?.sources || []).filter((source) => source.admitted).map((source) => source.sourceId));
    const seenRoles = new Set();
    for (const [coverageIndex, coverage] of coverageRows.entries()) {
      const coverageLabel = `${rowLabel} coverage ${coverageIndex + 1}`;
      assert(coverage && typeof coverage === 'object' && !Array.isArray(coverage), `${coverageLabel} is invalid`);
      const roleId = coverage.expected_role || coverage.role;
      assert(typeof roleId === 'string' && roleId.length > 0, `${coverageLabel} lacks expected_role`);
      assert(!seenRoles.has(roleId), `${rowLabel} repeats expected role ${roleId}`);
      seenRoles.add(roleId);
      const rawState = coverage.coverage_state || coverage.state;
      const normalizedState = PROOF_CORPUS_COVERAGE_STATE_ALIASES.get(rawState);
      assert(normalizedState, `${coverageLabel} has invalid coverage_state ${rawState}`);
      if (normalizedState === 'admitted_source') {
        const sourceId = coverage.source_row_id || coverage.source_id;
        assert(typeof sourceId === 'string' && sourceId.length > 0, `${coverageLabel} lacks source_row_id`);
        assert(admittedSourceIds.has(sourceId), `${coverageLabel} does not bind an admitted selected source`);
      } else {
        const gapState = coverage.gap_state || coverage.reviewed_gap_state || coverage.reason;
        assert(typeof gapState === 'string' && gapState.length > 0, `${coverageLabel} lacks typed reviewed gap state`);
      }
    }
    return { transactionId };
  });
}

function validateProofCorpusSourceCloseout(rootDir, reference, candidate, label) {
  const artifact = readReferencedJsonArtifact(rootDir, reference, label);
  const value = artifact.value;
  assert(value && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`);
  assertSameArtifactReference(value.selection, candidate.selection, `${label} selection`);
  assertSameArtifactReference(value.manifest, candidate.manifest, `${label} manifest`);
  assertSameArtifactReference(value.review, candidate.review, `${label} review`);
  readReferencedJsonArtifact(rootDir, value.admission_closure, `${label} admission_closure`);
  assert(equalSets(value.member_ids || [], candidate.member_ids), `${label} member_ids differ from the exact approved 50`);
  const counts = value.state_counts || {};
  const expectedCount = candidate.member_ids.length;
  assert(Number.isInteger(counts.members) && counts.members === expectedCount, `${label} members count must equal the exact approved 50`);
  for (const state of ['admitted', 'replaced_with_admitted_source', 'reviewed_terminal_gap']) {
    assert(Number.isInteger(counts[state]) && counts[state] >= 0, `${label} ${state} count must be a non-negative integer`);
  }
  assert(counts.admitted + counts.replaced_with_admitted_source + counts.reviewed_terminal_gap === expectedCount, `${label} terminal state counts do not recompute to the exact approved 50`);
  return artifact;
}

function validateProofCorpus50Decision(rootDir, roadmap, approvalSchema) {
  const w6a = roadmap.workstreams.find((row) => row.id === 'W6A');
  const candidateChild = w6a?.children?.find((row) => row.id === 'W6A-4A');
  const closeoutChild = w6a?.children?.find((row) => row.id === 'W6A-5');
  assert(candidateChild && closeoutChild, 'W6A lacks the exact-50 candidate or decision-closeout child');
  assert(equalSets(candidateChild.start_after || [], ['W6A-4']), 'W6A-4A must start after W6A-4');
  assert(equalSets(closeoutChild.start_after || [], ['W6A-4A']), 'W6A-5 must start after W6A-4A');
  assert(equalSets(closeoutChild.decision_requires || [], ['D-PROOF-CORPUS-50']), 'W6A-5 must require D-PROOF-CORPUS-50');
  const decision = roadmap.decision_gates.find((row) => row.id === 'D-PROOF-CORPUS-50');
  assert(equalSets(decision?.depends_on || [], ['W6A-4A']), 'D-PROOF-CORPUS-50 must depend on W6A-4A');

  const result = validateDecisionCandidateGate(rootDir, roadmap, approvalSchema, {
    decisionId: 'D-PROOF-CORPUS-50',
    stage: 'PROOF_CORPUS_50',
    label: 'proof corpus 50',
    candidatePath: DECISION_GATE_PATHS.proofCorpusCandidate,
    approvalPath: DECISION_GATE_PATHS.proofCorpusApproval,
    candidateSchemaPath: 'docs/reports/proof-corpus-50-candidate.schema.json',
    validateCandidate(candidate) {
      const selection = readReferencedJsonArtifact(rootDir, candidate.selection, 'proof corpus 50 selection');
      const manifest = readReferencedJsonArtifact(rootDir, candidate.manifest, 'proof corpus 50 manifest');
      const review = readReferencedJsonArtifact(rootDir, candidate.review, 'proof corpus 50 review');
      const selectionIds = proofCorpusRows(selection.value, 'proof corpus 50 selection');
      assert(selectionIds.length === 50 && new Set(selectionIds).size === 50, 'proof corpus 50 selection must contain exactly 50 unique transaction IDs');
      assert(equalSets(candidate.member_ids, selectionIds), 'proof corpus 50 candidate membership differs from the reviewed selection');
      const selected = new Set(selectionIds);
      const manifestRows = normalizeProofCorpusManifestRows(manifest.value, 'proof corpus 50 manifest');
      const manifestIds = manifestRows.map((row) => row.transactionId);
      assert(manifestIds.every((id) => selected.has(id)), 'proof corpus 50 manifest contains an out-of-corpus transaction');
      assert(equalSets(manifestIds, selectionIds), 'proof corpus 50 manifest does not cover the exact selected 50');
      const manifestByTransaction = new Map(manifestRows.map((row) => [row.transactionId, row]));
      const reviewRows = normalizeProofCorpusReviewRows(review.value, 'proof corpus 50 review', manifestByTransaction);
      const reviewIds = reviewRows.map((row) => row.transactionId);
      assert(reviewIds.every((id) => selected.has(id)), 'proof corpus 50 review contains an out-of-corpus transaction');
      assert(equalSets(reviewIds, selectionIds), 'proof corpus 50 review does not cover the exact selected 50');
      assert(equalSets(normalizeRequiredCaseIds(candidate, 'proof corpus 50 candidate'), PROOF_CORPUS_50_CASE_IDS), 'proof corpus 50 candidate has the wrong approval-case set');
    }
  });

  const closeout = optionalDecisionArtifact(rootDir, DECISION_GATE_PATHS.proofCorpusCloseout, 'proof corpus 50 closeout');
  if (!closeout) {
    assert(closeoutChild.status !== 'complete', `W6A-5 cannot complete without ${DECISION_GATE_PATHS.proofCorpusCloseout}`);
    return { ...result, closeout: null };
  }
  assert(result.candidate && result.approval, 'proof corpus 50 closeout requires candidate and approval');
  validateWithSchema(readJson(path.join(rootDir, 'docs/reports/proof-corpus-50-closeout.schema.json')), closeout.value, 'proof corpus 50 closeout');
  assertSameArtifactReference(closeout.value.candidate, { path: result.candidate.path, digest: result.candidate.digest }, 'proof corpus 50 closeout candidate');
  assertSameArtifactReference(closeout.value.approval, { path: result.approval.path, digest: result.approval.digest }, 'proof corpus 50 closeout approval');
  validateProofCorpusSourceCloseout(rootDir, closeout.value.source_closeout, result.candidate.value, 'proof corpus 50 closeout source closeout');
  const expectedConsumers = ['W6B', 'W6C', 'W6D', 'W6E', 'W6H'];
  const seenConsumers = new Set();
  for (const [index, handshake] of closeout.value.consumer_handshakes.entries()) {
    const handshakeLabel = `proof corpus 50 closeout handshake ${index + 1}`;
    assert(!seenConsumers.has(handshake.consumer_workstream_id), `${handshakeLabel} repeats consumer ${handshake.consumer_workstream_id}`);
    seenConsumers.add(handshake.consumer_workstream_id);
    assert(handshake.state === 'accepted', `${handshakeLabel} must be accepted`);
    assert(equalSets(handshake.member_ids, result.candidate.value.member_ids), `${handshakeLabel} member_ids differ from the exact approved 50`);
    assertSameArtifactReference(handshake.source_closeout, closeout.value.source_closeout, `${handshakeLabel} source closeout`);
    const evidence = readReferencedJsonArtifact(rootDir, handshake.evidence, `${handshakeLabel} evidence`).value;
    assert(evidence.consumer_workstream_id === handshake.consumer_workstream_id, `${handshakeLabel} evidence names the wrong consumer`);
    assert(evidence.consumer_contract_version === handshake.consumer_contract_version, `${handshakeLabel} evidence names the wrong consumer contract version`);
    assert(evidence.accepted === true, `${handshakeLabel} evidence must record accepted true`);
    assertSameArtifactReference(evidence.source_closeout, closeout.value.source_closeout, `${handshakeLabel} evidence source closeout`);
    assert(equalSets(evidence.member_ids || [], result.candidate.value.member_ids), `${handshakeLabel} evidence member_ids differ from the exact approved 50`);
  }
  assert(equalSets([...seenConsumers], expectedConsumers), 'proof corpus 50 closeout must bind exactly one accepted current handshake for W6B, W6C, W6D, W6E and W6H');
  if (closeout.value.state === 'ready_for_downstream') {
    assert(result.decision.status === 'approved' && closeout.value.validation_errors.length === 0, 'proof corpus 50 closeout cannot claim ready before exact direct approval');
  }
  if (closeoutChild.status === 'complete') {
    assert(result.decision.status === 'approved' && closeout.value.state === 'ready_for_downstream' && closeout.value.validation_errors.length === 0, 'W6A-5 cannot complete without a current approved proof-corpus closeout');
  }
  return { ...result, closeout };
}

function validateProofQualityPolicy(rootDir, roadmap) {
  const policyPath = 'docs/core/PROOF-QUALITY-POLICY.json';
  const policy = readJson(path.join(rootDir, policyPath));
  validateWithSchema(readJson(path.join(rootDir, 'docs/core/PROOF-QUALITY-POLICY.schema.json')), policy, 'proof-quality policy');
  const caseIds = policy.cases.map((row) => row.case_id);
  assert(equalSets(caseIds, PROOF_QUALITY_CASE_IDS) && new Set(caseIds).size === PROOF_QUALITY_CASE_IDS.length, 'proof-quality policy must contain the exact four rule cases once');
  const decision = roadmap.decision_gates.find((row) => row.id === 'D-PROOF-QUALITY');
  assert(decision, 'ROADMAP lacks D-PROOF-QUALITY');
  assert(decision.authority_ref === 'docs/core/DECISIONS.md#internal-proof-quality-gate', 'D-PROOF-QUALITY has the wrong authority_ref');
  assert((roadmap.decision_gates || []).every((row) => !row.id.startsWith('D-QUALITY-')), 'ROADMAP retains duplicate per-rule proof-quality decisions');
  if (decision.status === 'open') {
    assert(policy.status === 'open', 'proof-quality policy claims direct approval while D-PROOF-QUALITY remains open');
    assert(decision.decided_on === null && decision.evidence_ref === null, 'open D-PROOF-QUALITY must not carry approval evidence');
  } else if (decision.status === 'approved') {
    assert(policy.status === 'approved' && policy.approved_by === 'ben-goodchild' && policy.can_be_satisfied_by_machine === false, 'D-PROOF-QUALITY lacks a direct Ben-approved policy record');
    assert(decision.evidence_ref === policyPath, 'D-PROOF-QUALITY evidence_ref must name the direct core policy record');
    assert(decision.decided_on === policy.decided_on, 'D-PROOF-QUALITY decided_on differs from the direct policy date');
  } else if (decision.status === 'rejected') {
    assert(policy.status === 'rejected' && policy.approved_by === 'ben-goodchild' && policy.can_be_satisfied_by_machine === false, 'D-PROOF-QUALITY lacks a direct Ben-rejected policy record');
    assert(decision.evidence_ref === policyPath, 'D-PROOF-QUALITY evidence_ref must name the direct core policy record');
    assert(decision.decided_on === policy.decided_on, 'D-PROOF-QUALITY decided_on differs from the direct policy date');
  } else {
    assert(false, 'D-PROOF-QUALITY has an invalid lifecycle state');
  }
  const w1 = roadmap.workstreams.find((row) => row.id === 'W1');
  const w8 = roadmap.workstreams.find((row) => row.id === 'W8');
  assert(equalSets(w1?.decision_requires || [], ['D-PROOF-QUALITY']), 'W1 must require the single proof-quality policy decision');
  assert(equalSets(w1?.children?.find((row) => row.id === 'W1-4')?.decision_requires || [], ['D-W1-SCOPE-INTERFACE', 'D-PROOF-QUALITY']), 'W1-4 must require W1 scope and the single proof-quality policy decision');
  assert(equalSets(w8?.children?.find((row) => row.id === 'W8-1')?.decision_requires || [], ['D-PROOF-QUALITY']), 'W8-1 must require and pin the approved proof-quality policy');
  return policy;
}

function validateW1CloseState(rootDir, roadmap, approvalSchema) {
  const decision = roadmap.decision_gates.find((row) => row.id === 'D-W1-SCOPE-INTERFACE');
  const w1 = roadmap.workstreams.find((row) => row.id === 'W1');
  const w14 = w1?.children?.find((row) => row.id === 'W1-4');
  if (!(decision?.status === 'approved' || w1?.status === 'complete' || w14?.status === 'complete')) return;
  const candidateBytes = fs.readFileSync(path.join(rootDir, 'docs/reports/w1-worked-examples.json'));
  const candidate = JSON.parse(candidateBytes.toString('utf8'));
  const approval = readJson(path.join(rootDir, 'docs/reports/w1-approval-gate.json'));
  const validation = validateApprovalRecord(approval, candidate, candidateBytes, 'W1_SCOPE', approvalSchema, 'W1 approval', rootDir, roadmap);
  assert(approvalCanCloseTask(approval, validation.candidateCases, validation.approvalById), 'W1 close state requires a current complete direct ben_approved record');
  for (const row of validateW1ProofFeaturesArtifact(rootDir, candidate, 'W1 candidate').proof_feature_statuses) {
    assert(['approved', 'retired'].includes(row.status), `W1 close state requires proof feature ${row.id} to be approved or retired`);
  }
}

function validateDirectCorePolicy(rootDir, roadmap, options) {
  const policy = readJson(path.join(rootDir, options.policyPath));
  validateWithSchema(readJson(path.join(rootDir, options.schemaPath)), policy, options.label);
  const decision = roadmap.decision_gates.find((row) => row.id === options.decisionId);
  assert(decision, `ROADMAP lacks ${options.decisionId}`);
  assert(decision.authority_ref === options.authorityRef, `${options.decisionId} has the wrong authority_ref`);
  options.validatePolicy(policy, decision);
  if (decision.status === 'open') {
    assert(policy.status === 'open', `${options.label} claims direct approval while ${options.decisionId} remains open`);
    assert(decision.decided_on === null && decision.evidence_ref === null, `open ${options.decisionId} must not carry approval evidence`);
  } else if (decision.status === 'approved') {
    assert(policy.status === 'approved' && policy.approved_by === 'ben-goodchild' && policy.can_be_satisfied_by_machine === false, `${options.decisionId} lacks a direct Ben-approved policy record`);
    assert(decision.evidence_ref === options.policyPath, `${options.decisionId} evidence_ref must name the direct core policy record`);
    assert(decision.decided_on === policy.decided_on, `${options.decisionId} decided_on differs from the direct policy date`);
  } else if (decision.status === 'rejected') {
    assert(policy.status === 'rejected' && policy.approved_by === 'ben-goodchild' && policy.can_be_satisfied_by_machine === false, `${options.decisionId} lacks a direct Ben-rejected policy record`);
    assert(decision.evidence_ref === options.policyPath, `${options.decisionId} evidence_ref must name the direct core policy record`);
    assert(decision.decided_on === policy.decided_on, `${options.decisionId} decided_on differs from the direct policy date`);
  } else {
    assert(false, `${options.decisionId} has an invalid lifecycle state`);
  }
  return policy;
}

function validatePublicProductPolicy(rootDir, roadmap) {
  const policy = validateDirectCorePolicy(rootDir, roadmap, {
    decisionId: 'D-PUBLIC-PRODUCT-POLICY',
    policyPath: 'docs/core/PUBLIC-PRODUCT-POLICY.json',
    schemaPath: 'docs/core/PUBLIC-PRODUCT-POLICY.schema.json',
    authorityRef: 'docs/core/DECISIONS.md#public-access-and-login-policy',
    label: 'public product policy',
    validatePolicy(value) {
      const ids = value.cases.map((row) => row.case_id);
      assert(equalSets(ids, ['public-access']) && new Set(ids).size === 1, 'public product policy must contain unresolved public-access policy exactly once');
    }
  });
  assert((roadmap.decision_gates || []).every((row) => !['D-PUBLIC-ACCESS', 'D-PUBLIC-ALERTS'].includes(row.id)), 'ROADMAP retains duplicate public access or alert decisions');
  const w11 = roadmap.workstreams.find((row) => row.id === 'W11');
  assert(equalSets(w11?.decision_requires || [], ['D-PUBLIC-PRODUCT-POLICY']), 'W11 must require the single public product policy');
  assert(equalSets(w11?.children?.find((row) => row.id === 'W11-1')?.decision_requires || [], ['D-PUBLIC-PRODUCT-POLICY']), 'W11-1 must require the public product policy');
  assert(equalSets(w11?.children?.find((row) => row.id === 'W11-2')?.decision_requires || [], []), 'W11-2 must not require the public product policy after alerts were already approved');
  return policy;
}

function validatePublicInclusionPolicy(rootDir, roadmap) {
  const policy = validateDirectCorePolicy(rootDir, roadmap, {
    decisionId: 'D-PUBLIC-INCLUSION',
    policyPath: 'docs/core/PUBLIC-INCLUSION-POLICY.json',
    schemaPath: 'docs/core/PUBLIC-INCLUSION-POLICY.schema.json',
    authorityRef: 'docs/core/DECISIONS.md#public-corpus-inclusion-policy',
    label: 'public inclusion policy',
    validatePolicy(value, decision) {
      assert(equalSets(decision.depends_on || [], ['W6F-1']), 'D-PUBLIC-INCLUSION must depend on W6F-1 discovery evidence');
      if (value.status === 'approved') {
        const refs = new Set();
        for (const reference of value.evidence) {
          assert(!refs.has(reference.path), 'public inclusion policy repeats an evidence path');
          refs.add(reference.path);
          readReferencedArtifact(rootDir, reference, 'public inclusion policy evidence');
        }
      }
    }
  });
  const w6f = roadmap.workstreams.find((row) => row.id === 'W6F');
  assert(equalSets(w6f?.children?.find((row) => row.id === 'W6F-2')?.decision_requires || [], ['D-PUBLIC-INCLUSION']), 'W6F-2 must require the direct public inclusion policy');
  return policy;
}

function validateW11QPublicQualityDecision(rootDir, roadmap) {
  const parent = roadmap.workstreams.find((row) => row.id === 'W11Q');
  assert(parent?.children?.length === 2, 'W11Q must have two child tasks');
  const candidateChild = parent.children.find((row) => row.id === 'W11Q-1');
  const closeoutChild = parent.children.find((row) => row.id === 'W11Q-2');
  assert(equalSets(candidateChild?.decision_requires || [], []), 'W11Q-1 must not require a Ben decision');
  assert(equalSets(closeoutChild?.decision_requires || [], []), 'W11Q-2 must not require a Ben decision');
  assert(!roadmap.decision_gates.some((row) => row.id === 'D-PUBLIC-QUALITY'), 'ROADMAP must not retain D-PUBLIC-QUALITY');
  assert(!fs.existsSync(path.join(rootDir, 'docs/reports/public-quality-gate-approval.json')), 'W11Q technical gate must not keep a public-quality approval file');

  const candidate = optionalDecisionArtifact(rootDir, DECISION_GATE_PATHS.publicQualityCandidate, 'W11Q public-quality candidate');
  if (!candidate) {
    assert(candidateChild.status !== 'complete' && closeoutChild.status !== 'complete' && parent.status !== 'complete', 'W11Q completion requires the technical candidate');
    return { candidate: null, closeout: null };
  }
  validateWithSchema(readJson(path.join(rootDir, 'docs/reports/public-quality-gate-candidate.schema.json')), candidate.value, 'W11Q public-quality candidate');
  assert(candidate.value.candidate_id === candidateIdFromCanonicalManifest(rootDir, candidate.value, 'W11Q public-quality candidate'), 'W11Q public-quality candidate ID is stale');
  const evidenceIds = new Set();
  for (const row of candidate.value.evidence) {
    assert(!evidenceIds.has(row.workstream_id), `W11Q public-quality candidate duplicates ${row.workstream_id} evidence`);
    evidenceIds.add(row.workstream_id);
    assert(row.artifact.path === W11Q_CANONICAL_EVIDENCE_PATHS[row.workstream_id], `W11Q public-quality ${row.workstream_id} evidence path is not canonical`);
    if (row.workstream_id === 'W8') validateW8FiveDealCloseoutArtifact(rootDir, row.artifact, 'W11Q public-quality W8 evidence');
    if (row.workstream_id === 'W9') validateW9Fixed50CloseoutArtifact(rootDir, row.artifact, roadmap, 'W11Q public-quality W9 evidence');
    if (row.workstream_id === 'W10') validateW10ReleaseCloseoutArtifact(rootDir, row.artifact, roadmap, 'W11Q public-quality W10 evidence');
    if (row.workstream_id === 'W11') validateW11OperationsFreezeArtifact(rootDir, row.artifact, 'W11Q public-quality W11 evidence');
  }
  assert(equalSets([...evidenceIds], ['W8', 'W9', 'W10', 'W11']), 'W11Q public-quality candidate lacks exact W8-W11 evidence');
  const thresholdIds = new Set();
  for (const row of candidate.value.thresholds) {
    assert(!thresholdIds.has(row.threshold_id), `W11Q public-quality candidate duplicates threshold ${row.threshold_id}`);
    thresholdIds.add(row.threshold_id);
    const derivation = readReferencedJsonArtifact(rootDir, row.derivation, `W11Q public-quality threshold ${row.threshold_id} derivation`);
    assertNonStubObject(derivation.value, `W11Q public-quality threshold ${row.threshold_id} derivation`);
  }
  assert(equalSets([...thresholdIds], PUBLIC_QUALITY_THRESHOLD_IDS), 'W11Q public-quality candidate threshold set differs from the fixed contract');
  const identities = normalizeIdentityRows(candidate.value.named_identities, 'W11Q public-quality named identities');
  assert(equalSets(identities.map((row) => row.id), ['code', 'module', 'data', 'deal_terms_package']), 'W11Q public-quality candidate lacks the exact code, module, data and Deal Terms package identities');
  assert(equalSets(normalizeRequiredCaseIds(candidate.value, 'W11Q public-quality candidate'), [...PUBLIC_QUALITY_THRESHOLD_IDS, 'overall-public-quality']), 'W11Q public-quality candidate has the wrong approval-case set');

  const closeout = optionalDecisionArtifact(rootDir, DECISION_GATE_PATHS.publicQualityCloseout, 'W11Q public-quality closeout');
  if (!closeout) {
    assert(closeoutChild.status !== 'complete' && parent.status !== 'complete', `W11Q completion requires ${DECISION_GATE_PATHS.publicQualityCloseout}`);
    return { candidate, closeout: null };
  }
  validateWithSchema(readJson(path.join(rootDir, 'docs/reports/public-quality-gate-closeout.schema.json')), closeout.value, 'W11Q public-quality closeout');
  assertSameArtifactReference(closeout.value.candidate, { path: candidate.path, digest: candidate.digest }, 'W11Q public-quality closeout candidate');
  assert(closeout.value.candidate_manifest_digest === candidate.digest, 'W11Q public-quality closeout candidate_manifest_digest is stale');
  assertDateTime(closeout.value.verified_at, 'W11Q public-quality closeout verified_at');
  if (closeout.value.state === 'ready_for_w12') {
    assert(closeout.value.validation_errors.length === 0, 'W11Q public-quality closeout cannot claim ready_for_w12 with validation errors');
  }
  if (closeoutChild.status === 'complete' || parent.status === 'complete') {
    assert(closeout.value.state === 'ready_for_w12' && closeout.value.validation_errors.length === 0, 'W11Q completion requires a current ready_for_w12 closeout');
  }
  return { candidate, closeout };
}

function validateAiEvaluationRecord(record, aiEvalSchema, label = 'AI evaluation record', fixtureRootDir = null) {
  validateWithSchema(aiEvalSchema, record, label);
  assert(record.kind === 'ai_evaluation', `${label} has the wrong kind`);
  assert(record.can_satisfy_approval === false, `${label} can satisfy approval`);
  if (fixtureRootDir !== null) {
    const fixtureFile = assertRegularFileInsideRoot(fixtureRootDir, record.response_fixture_path, `${label} response_fixture_path`);
    const fixtureBytes = fs.readFileSync(fixtureFile);
    assertExactDigest(record.raw_receipt_digest, `${label} raw_receipt_digest`);
    assert(
      sha256Digest(fixtureBytes) === record.raw_receipt_digest,
      `${label} raw_receipt_digest must match response_fixture_path bytes`
    );
  }
  const replayHashes = record.replay_hashes || [];
  const uniqueReplayHashes = new Set(replayHashes);
  const hasReplayDrift = (record.failure_codes || []).includes('replay_drift');
  const hashesDiffer = uniqueReplayHashes.size > 1;

  if (hashesDiffer) {
    assert(record.result === 'fail', `${label} cannot pass or error with differing replay hashes`);
    assert(hasReplayDrift, `${label} with differing replay hashes must include failure_codes replay_drift`);
  } else {
    assert(!hasReplayDrift, `${label} cannot claim replay_drift when all replay hashes are identical`);
  }
}

function jsonFilesBelow(directory) {
  if (!fs.existsSync(directory)) return [];
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...jsonFilesBelow(entryPath));
    else if (entry.isFile() && entry.name.endsWith('.json')) files.push(entryPath);
  }
  return files.sort();
}

function validateProgrammeApprovalGates(rootDir, roadmap, approvalSchema, aiEvalSchema) {
  assertApprovalAndAiVocabularySeparation(approvalSchema, aiEvalSchema);
  const workstreamById = new Map(flattenTaskRows(roadmap).map((row) => [row.id, row]));
  for (const config of approvalGateConfigs) {
    const workstream = workstreamById.get(config.workstreamId);
    assert(workstream, `approval configuration names missing workstream ${config.workstreamId}`);
    const approvalFile = path.join(rootDir, config.approvalPath);
    const candidateFile = path.join(rootDir, config.candidatePath);
    const approvalExists = fs.existsSync(approvalFile);
    const decision = config.decisionId
      ? roadmap.decision_gates.find((row) => row.id === config.decisionId)
      : null;
    if (config.decisionId) {
      assert(decision, `approval configuration names missing decision ${config.decisionId}`);
      if (['approved', 'rejected'].includes(decision.status)) assert(approvalExists, `${config.decisionId} non-open state requires ${config.approvalPath}`);
    }
    const approvalRequiredForCompletion = config.approvalRequiredForWorkstreamCompletion !== false;
    if (approvalRequiredForCompletion && workstream.status === 'complete') {
      assert(approvalExists, `${config.workstreamId} cannot complete without ${config.approvalPath}`);
    }
    if (!approvalExists) continue;
    assert(fs.existsSync(candidateFile), `${config.approvalPath} lacks candidate manifest ${config.candidatePath}`);
    const approval = readJson(approvalFile);
    const candidateBytes = fs.readFileSync(candidateFile);
    const candidate = JSON.parse(candidateBytes.toString('utf8'));
    const validation = validateApprovalRecord(
      approval,
      candidate,
      candidateBytes,
      config.stage,
      approvalSchema,
      config.approvalPath,
      rootDir
    );
    const closes = approvalCanCloseTask(approval, validation.candidateCases, validation.approvalById);
    if (decision?.status === 'approved') {
      assert(closes, `${config.decisionId} is approved without a current complete direct Ben approval`);
      assert(decision.evidence_ref === config.approvalPath, `${config.decisionId} evidence_ref must name ${config.approvalPath}`);
      assert(decision.decided_on === approval.recorded_at.slice(0, 10), `${config.decisionId} decided_on differs from the direct approval date`);
    }
    if (decision?.status === 'rejected') {
      assert(approval.review_status === 'complete' && approval.overall_disposition === 'ben_rejected', `${config.decisionId} is rejected without a complete direct ben_rejected record`);
      assert(decision.evidence_ref === config.approvalPath, `${config.decisionId} evidence_ref must name ${config.approvalPath}`);
      assert(decision.decided_on === approval.recorded_at.slice(0, 10), `${config.decisionId} decided_on differs from the direct approval date`);
    }
    if (decision && closes) assert(decision.status === 'approved', `${config.approvalPath} is complete but ${config.decisionId} remains ${decision.status}`);
    if (approvalRequiredForCompletion && workstream.status === 'complete') {
      assert(
        closes,
        `${config.workstreamId} cannot complete while Ben approval is pending, rejected or incomplete`
      );
    }
  }
  for (const file of jsonFilesBelow(path.join(rootDir, 'docs/reports/ai-evals'))) {
    validateAiEvaluationRecord(readJson(file), aiEvalSchema, path.relative(rootDir, file), rootDir);
  }
}

function validateProgramme(rootDir) {
  const roadmap = readJson(path.join(rootDir, 'docs/core/ROADMAP.json'));
  const features = readJson(path.join(rootDir, 'docs/core/FEATURES.json'));
  const roadmapSchema = readJson(path.join(rootDir, 'docs/core/ROADMAP.schema.json'));
  const featuresSchema = readJson(path.join(rootDir, 'docs/core/FEATURES.schema.json'));
  const approvalSchema = readJson(path.join(rootDir, 'docs/core/APPROVAL-RECORD.schema.json'));
  const aiEvalSchema = readJson(path.join(rootDir, 'docs/core/AI-EVAL-RECORD.schema.json'));
  const proofCorpusProposal = readJson(path.join(rootDir, 'docs/core/PROOF-CORPUS-PROPOSAL.json'));
  const briefSchema = readJson(path.join(rootDir, 'docs/workstreams/BRIEF-SCHEMA.json'));
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  ajv.compile(briefSchema);
  for (const field of ['start_after', 'completion_requires', 'decision_requires', 'required_outputs', 'acceptance_criteria', 'acceptance_commands', 'core_documents_to_update', 'adversarial_review_required']) {
    assert(briefSchema.required.includes(field), `BRIEF-SCHEMA lacks required field ${field}`);
  }
  const planText = fs.readFileSync(path.join(rootDir, 'docs/PLAN.md'), 'utf8');
  const { workstreamIds } = validateRoadmap(roadmap, planText, roadmapSchema, rootDir);
  validateGeneratedChildrenCompletion(rootDir, roadmap);
  validateProgrammePublicScaleContracts(rootDir, roadmap);
  validateDraftedBriefFiles(rootDir, roadmap, briefSchema);
  validateProofCorpusProposal(proofCorpusProposal);
  const { featureIds, externalIds } = validateFeatures(features, workstreamIds, featuresSchema);
  validateProgrammeW10Contracts(rootDir, roadmap);
  validateProgrammeApprovalGates(rootDir, roadmap, approvalSchema, aiEvalSchema);
  return { workstreams: workstreamIds.size, features: featureIds.size, externalDependencies: externalIds.size };
}

if (require.main === module) {
  const result = validateProgramme(path.resolve(__dirname, '..'));
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

module.exports = {
  approvalCanCloseTask,
  assertNoParallelBriefFileOwnership,
  approvalGateConfigForStage,
  candidateIdFromW1ScopeManifest,
  candidateIdFromW8FiveDealManifest,
  candidateIdFromW10FinalApprovalCandidate,
  candidateIdFromW10FrozenBuild,
  candidateIdFromCanonicalManifest,
  candidateIdFromW10Fixed50Manifest,
  candidateIdFromPrototypeArtifacts,
  normalizeProofFeatureStatuses,
  validateW8FiveDealCandidate,
  validateW1ProofFeaturesArtifact,
  validateW10Fixed50Candidate,
  validateW10AdversarialResult,
  validateW10ApprovalCaseCatalogue,
  validateW10FeatureReadiness,
  validateW10FinalApprovalCandidate,
  validateW10FrozenBuild,
  validateW10ReleaseCloseout,
  validateW10RuntimeDemoReceipt,
  validateW10ScheduleReserve,
  validateW10SmokeResults,
  validateW10WorkflowResults,
  validateDaI50MilestoneEvidence,
  validateDaR50PackageReceipt,
  validatePrecedentMachineGateReceipt,
  validateAiEvaluationRecord,
  validateApprovalRecord,
  validateFeatures,
  validateGeneratedChildrenCompletion,
  validateGeneratedChildrenMetadata,
  validateProgramme,
  validateProgrammeApprovalGates,
  validateProgrammeW6AContracts,
  validateProgrammeW10Contracts,
  validateProgrammePublicScaleContracts,
  validateDealTermsPublicExpansionDecision,
  validateW6IExpectedDocumentDecision,
  validateW11QPublicQualityDecision,
  validateW0AEvidence,
  validatePmHandoffReceipt,
  validateEarlyPmHandoffState,
  validateSaleProcessTaxonomyDecision,
  validateProofCorpus50Decision,
  validateProofQualityPolicy,
  validatePublicProductPolicy,
  validatePublicInclusionPolicy,
  validateSecIntakeProgramme,
  validateProofCorpusProposal,
  validateW1CloseState,
  validateRoadmap
};
