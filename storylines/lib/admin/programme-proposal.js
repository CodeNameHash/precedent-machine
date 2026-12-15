const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PROPOSAL_RELATIVE_PATH = 'docs/reports/programme-change-proposal.json';
const ROADMAP_RELATIVE_PATH = 'docs/core/ROADMAP.json';
const MAX_PROPOSAL_BYTES = 64 * 1024;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const EMPTY_SHA256 = sha256(Buffer.alloc(0));

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertPlainObject(value, label) {
  if (!isPlainObject(value)) throw new Error(`${label} must be an object`);
}

function assertString(value, label, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') throw new Error(`${label} must be a string`);
  if (!allowEmpty && value.trim() === '') throw new Error(`${label} must not be empty`);
}

function assertOptionalString(value, label) {
  if (value == null) return;
  if (typeof value !== 'string') throw new Error(`${label} must be a string or null`);
}

function assertArray(value, label) {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
}

function assertKnownKeys(value, label, keys) {
  const extra = Object.keys(value).filter((key) => !keys.includes(key));
  if (extra.length) throw new Error(`${label} has unknown keys: ${extra.join(', ')}`);
}

function getRootRealPath(rootDir) {
  return fs.realpathSync(rootDir);
}

function resolveWithinRoot(rootDir, relativePath) {
  const rootReal = getRootRealPath(rootDir);
  const resolved = path.resolve(rootReal, relativePath);
  const prefix = `${rootReal}${path.sep}`;
  if (resolved !== rootReal && !resolved.startsWith(prefix)) throw new Error('Unsafe path');
  return resolved;
}

function resolveRoadmapPath(rootDir) {
  return resolveWithinRoot(rootDir, ROADMAP_RELATIVE_PATH);
}

function ensureProposalDirectory(rootDir) {
  const proposalPath = path.join(resolveWithinRoot(rootDir, 'docs'), 'reports');
  fs.mkdirSync(proposalPath, { recursive: true });
  const reportsReal = fs.realpathSync(proposalPath);
  const rootReal = getRootRealPath(rootDir);
  const prefix = `${rootReal}${path.sep}`;
  if (reportsReal !== rootReal && !reportsReal.startsWith(prefix)) throw new Error('Unsafe proposal directory');
  return reportsReal;
}

function resolveProposalPath(rootDir) {
  const reportsReal = ensureProposalDirectory(rootDir);
  return path.join(reportsReal, 'programme-change-proposal.json');
}

function readRoadmapBytes(rootDir) {
  return fs.readFileSync(resolveRoadmapPath(rootDir));
}

function readRoadmap(rootDir) {
  return JSON.parse(readRoadmapBytes(rootDir).toString('utf8'));
}

function getCurrentRoadmapDigest(rootDir) {
  return sha256(readRoadmapBytes(rootDir));
}

function getSavedProposalDigest(rootDir) {
  const proposalPath = resolveProposalPath(rootDir);
  if (!fs.existsSync(proposalPath)) return EMPTY_SHA256;
  const bytes = fs.readFileSync(proposalPath);
  if (bytes.length > MAX_PROPOSAL_BYTES) throw new Error(`saved proposal exceeds ${MAX_PROPOSAL_BYTES} bytes`);
  return sha256(bytes);
}

function normaliseJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertSha256Hex(value, label) {
  assertString(value, label);
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new Error(`${label} must be a sha256 hex digest`);
}

function validateProposalShape(proposal) {
  assertPlainObject(proposal, 'proposal');
  assertKnownKeys(proposal, 'proposal', ['schema_version', 'based_on', 'expected_saved_digest', 'task_changes', 'child_task_changes', 'feature_additions']);
  if (proposal.schema_version !== 1) throw new Error('proposal.schema_version must be 1');
  assertPlainObject(proposal.based_on, 'proposal.based_on');
  assertKnownKeys(proposal.based_on, 'proposal.based_on', ['roadmap_updated_on', 'roadmap_schema_version', 'roadmap_digest']);
  assertString(proposal.based_on.roadmap_updated_on, 'proposal.based_on.roadmap_updated_on');
  if (!Number.isInteger(proposal.based_on.roadmap_schema_version)) throw new Error('proposal.based_on.roadmap_schema_version must be an integer');
  assertSha256Hex(proposal.based_on.roadmap_digest, 'proposal.based_on.roadmap_digest');
  assertSha256Hex(proposal.expected_saved_digest, 'proposal.expected_saved_digest');

  assertArray(proposal.task_changes, 'proposal.task_changes');
  assertArray(proposal.child_task_changes, 'proposal.child_task_changes');
  assertArray(proposal.feature_additions, 'proposal.feature_additions');

  for (const [index, change] of proposal.task_changes.entries()) {
    assertPlainObject(change, `proposal.task_changes[${index}]`);
    assertKnownKeys(change, `proposal.task_changes[${index}]`, ['id', 'before', 'proposed', 'scope_note']);
    assertString(change.id, `proposal.task_changes[${index}].id`);
    if (change.before !== null) assertPlainObject(change.before, `proposal.task_changes[${index}].before`);
    assertPlainObject(change.proposed, `proposal.task_changes[${index}].proposed`);
    assertOptionalString(change.scope_note, `proposal.task_changes[${index}].scope_note`);
  }

  for (const [index, change] of proposal.child_task_changes.entries()) {
    assertPlainObject(change, `proposal.child_task_changes[${index}]`);
    assertKnownKeys(change, `proposal.child_task_changes[${index}]`, ['parent_id', 'child_id', 'before', 'proposed', 'scope_note']);
    assertString(change.parent_id, `proposal.child_task_changes[${index}].parent_id`);
    assertString(change.child_id, `proposal.child_task_changes[${index}].child_id`);
    if (change.before !== null) assertPlainObject(change.before, `proposal.child_task_changes[${index}].before`);
    assertPlainObject(change.proposed, `proposal.child_task_changes[${index}].proposed`);
    assertOptionalString(change.scope_note, `proposal.child_task_changes[${index}].scope_note`);
  }

  for (const [index, feature] of proposal.feature_additions.entries()) {
    assertPlainObject(feature, `proposal.feature_additions[${index}]`);
    assertString(feature.id || `IDEA-${index + 1}`, `proposal.feature_additions[${index}].id`);
  }

  const payloadBytes = Buffer.byteLength(JSON.stringify(proposal), 'utf8');
  if (payloadBytes > MAX_PROPOSAL_BYTES) throw new Error(`proposal exceeds ${MAX_PROPOSAL_BYTES} bytes`);
  return true;
}

function getCanonicalWorkstreamById(roadmap, id) {
  return (roadmap.workstreams || []).find((workstream) => workstream.id === id) || null;
}

function getCanonicalChildByIds(roadmap, parentId, childId) {
  const parent = getCanonicalWorkstreamById(roadmap, parentId);
  if (!parent) return { parent: null, child: null };
  const child = (parent.children || []).find((entry) => entry.id === childId) || null;
  return { parent, child };
}

function assertBeforeMatchesCanonical(beforeValue, canonicalValue, label) {
  const expected = normaliseJson(beforeValue);
  const actual = normaliseJson(canonicalValue);
  // The programme page omits the non-editable child summary to stay within the SSR budget.
  // All other fields remain part of the optimistic concurrency check.
  if (!Object.prototype.hasOwnProperty.call(expected, 'summary')) delete actual.summary;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label} must equal the current canonical ROADMAP row`);
  }
}

function validateProposalTargets(rootDir, proposal) {
  const roadmap = readRoadmap(rootDir);
  for (const [index, change] of proposal.task_changes.entries()) {
    const canonical = getCanonicalWorkstreamById(roadmap, change.id);
    if (!canonical) throw new Error(`proposal.task_changes[${index}].id does not exist in ROADMAP`);
    if (change.proposed?.id !== change.id) throw new Error(`proposal.task_changes[${index}].proposed.id must equal ${change.id}`);
    if (change.before === null) throw new Error(`proposal.task_changes[${index}].before must equal the current canonical ROADMAP row`);
    assertBeforeMatchesCanonical(change.before, canonical, `proposal.task_changes[${index}].before`);
  }
  for (const [index, change] of proposal.child_task_changes.entries()) {
    const { parent, child } = getCanonicalChildByIds(roadmap, change.parent_id, change.child_id);
    if (!parent) throw new Error(`proposal.child_task_changes[${index}].parent_id does not exist in ROADMAP`);
    if (!child) throw new Error(`proposal.child_task_changes[${index}] does not match a canonical parent-child pair in ROADMAP`);
    if (change.proposed?.id !== change.child_id) throw new Error(`proposal.child_task_changes[${index}].proposed.id must equal ${change.child_id}`);
    if (change.before === null) throw new Error(`proposal.child_task_changes[${index}].before must equal the current canonical ROADMAP child row`);
    assertBeforeMatchesCanonical(change.before, child, `proposal.child_task_changes[${index}].before`);
  }
  return true;
}

function readSavedProposal(rootDir) {
  const proposalPath = resolveProposalPath(rootDir);
  if (!fs.existsSync(proposalPath)) return null;
  const bytes = fs.readFileSync(proposalPath);
  if (bytes.length > MAX_PROPOSAL_BYTES) throw new Error(`saved proposal exceeds ${MAX_PROPOSAL_BYTES} bytes`);
  const proposal = JSON.parse(bytes.toString('utf8'));
  validateProposalShape(proposal);
  return proposal;
}

function writeSavedProposalAtomic(rootDir, proposal) {
  validateProposalShape(proposal);
  const proposalPath = resolveProposalPath(rootDir);
  const dir = path.dirname(proposalPath);
  const tempPath = path.join(dir, `programme-change-proposal.json.tmp-${process.pid}-${crypto.randomUUID()}`);
  const bytes = Buffer.from(`${JSON.stringify(proposal, null, 2)}\n`, 'utf8');
  if (bytes.length > MAX_PROPOSAL_BYTES) throw new Error(`proposal exceeds ${MAX_PROPOSAL_BYTES} bytes`);
  const fileHandle = fs.openSync(tempPath, 'wx', 0o600);
  try {
    fs.writeFileSync(fileHandle, bytes);
    fs.fsyncSync(fileHandle);
  } finally {
    fs.closeSync(fileHandle);
  }
  const dirHandleBeforeRename = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(dirHandleBeforeRename);
  } finally {
    fs.closeSync(dirHandleBeforeRename);
  }
  fs.renameSync(tempPath, proposalPath);
  const dirHandleAfterRename = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(dirHandleAfterRename);
  } finally {
    fs.closeSync(dirHandleAfterRename);
  }
  return proposalPath;
}

function getTrustedLoopbackHost(req) {
  const host = typeof req?.headers?.host === 'string' ? req.headers.host.trim() : '';
  if (!host) throw new Error('missing_host_header');
  if (/[/\\\s]/.test(host)) throw new Error('invalid_host_header');
  const lower = host.toLowerCase();
  const ipv6 = lower.match(/^\[(::1)\](?::(\d+))?$/);
  if (ipv6) return ipv6[2] ? `[::1]:${ipv6[2]}` : '[::1]';
  const parts = lower.split(':');
  if (parts.length > 2) throw new Error('invalid_host_header');
  const hostname = parts[0];
  const port = parts[1] || null;
  if (!LOOPBACK_HOSTS.has(hostname)) throw new Error('untrusted_host_header');
  if (port && !/^\d+$/.test(port)) throw new Error('invalid_host_header');
  return port ? `${hostname}:${port}` : hostname;
}

function isLoopbackAddress(remoteAddress) {
  return remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1';
}

function getExpectedOrigin(req) {
  return `http://${getTrustedLoopbackHost(req)}`;
}

function hasTrustedSameSiteFetchMetadata(req) {
  const fetchSite = typeof req?.headers?.['sec-fetch-site'] === 'string' ? req.headers['sec-fetch-site'].toLowerCase() : '';
  return fetchSite === 'same-origin' || fetchSite === 'same-site';
}

function assertExactRequestOrigin(req, { allowRefererFallback = false, requireTrustedFetchMetadata = false } = {}) {
  const expectedOrigin = getExpectedOrigin(req);
  const origin = req.headers.origin || null;
  const referer = req.headers.referer || null;
  if (origin != null) {
    if (origin !== expectedOrigin) throw new Error('cross_origin_forbidden');
    return expectedOrigin;
  }
  if (allowRefererFallback && referer) {
    let actualOrigin = null;
    try {
      actualOrigin = new URL(referer).origin;
    } catch {
      throw new Error('cross_origin_forbidden');
    }
    if (requireTrustedFetchMetadata && !hasTrustedSameSiteFetchMetadata(req)) throw new Error('missing_same_origin_fetch_metadata');
    if (actualOrigin !== expectedOrigin) throw new Error('cross_origin_forbidden');
    return expectedOrigin;
  }
  throw new Error('missing_origin_header');
}

function applySavedProposal(baseRoadmap, proposal) {
  const roadmap = JSON.parse(JSON.stringify(baseRoadmap));
  const scopeNotes = {};
  for (const change of proposal?.task_changes || []) {
    roadmap.workstreams = (roadmap.workstreams || []).map((workstream) => workstream.id === change.id ? change.proposed : workstream);
    if (change.scope_note) scopeNotes[change.id] = change.scope_note;
  }
  for (const change of proposal?.child_task_changes || []) {
    roadmap.workstreams = (roadmap.workstreams || []).map((workstream) => {
      if (workstream.id !== change.parent_id) return workstream;
      return {
        ...workstream,
        children: (workstream.children || []).map((child) => child.id === change.child_id ? change.proposed : child)
      };
    });
    if (change.scope_note) scopeNotes[`${change.parent_id}::${change.child_id}`] = change.scope_note;
  }
  return {
    roadmap,
    scopeNotes,
    featureAdditions: proposal?.feature_additions || []
  };
}

module.exports = {
  MAX_PROPOSAL_BYTES,
  PROPOSAL_RELATIVE_PATH,
  ROADMAP_RELATIVE_PATH,
  applySavedProposal,
  getCurrentRoadmapDigest,
  getExpectedOrigin,
  getSavedProposalDigest,
  getTrustedLoopbackHost,
  isLoopbackAddress,
  hasTrustedSameSiteFetchMetadata,
  assertExactRequestOrigin,
  readRoadmap,
  readSavedProposal,
  resolveProposalPath,
  resolveWithinRoot,
  sha256,
  validateProposalTargets,
  validateProposalShape,
  writeSavedProposalAtomic
};
