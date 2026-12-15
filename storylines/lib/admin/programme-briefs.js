const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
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

function resolveExistingRegularFile(rootDir, relativePath) {
  const targetPath = resolveWithinRoot(rootDir, relativePath);
  const realPath = fs.realpathSync(targetPath);
  const rootReal = getRootRealPath(rootDir);
  const prefix = `${rootReal}${path.sep}`;
  if (realPath !== rootReal && !realPath.startsWith(prefix)) throw new Error('Unsafe path');
  const stat = fs.statSync(realPath);
  if (!stat.isFile()) throw new Error('Brief path must be a regular file');
  return realPath;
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
      const parsed = new URL(referer);
      actualOrigin = parsed.origin;
    } catch {
      throw new Error('cross_origin_forbidden');
    }
    if (requireTrustedFetchMetadata && !hasTrustedSameSiteFetchMetadata(req)) throw new Error('missing_same_origin_fetch_metadata');
    if (actualOrigin !== expectedOrigin) throw new Error('cross_origin_forbidden');
    return expectedOrigin;
  }
  throw new Error('missing_origin_header');
}

function getExpectedBriefPath(id) {
  return `docs/workstreams/${id}.json`;
}

function resolveExistingBriefFile(rootDir, id, relativePath) {
  if (relativePath !== getExpectedBriefPath(id)) throw new Error('Brief path must stay within docs/workstreams/<ID>.json');
  const briefPath = resolveExistingRegularFile(rootDir, relativePath);
  const briefsRoot = fs.realpathSync(resolveWithinRoot(rootDir, 'docs/workstreams'));
  const prefix = `${briefsRoot}${path.sep}`;
  if (!briefPath.startsWith(prefix)) throw new Error('Brief path must stay within docs/workstreams/<ID>.json');
  return briefPath;
}

function readRoadmap(rootDir) {
  return JSON.parse(fs.readFileSync(resolveWithinRoot(rootDir, 'docs/core/ROADMAP.json'), 'utf8'));
}

function getRoadmapRows(roadmap) {
  return (roadmap.workstreams || []).flatMap((workstream) => [workstream, ...(workstream.children || [])]);
}

function getRoadmapRowById(roadmap, id) {
  return getRoadmapRows(roadmap).find((row) => row.id === id) || null;
}

function readBriefById(rootDir, id, roadmap = readRoadmap(rootDir)) {
  const row = getRoadmapRowById(roadmap, id);
  if (!row) throw new Error('Unknown roadmap id');
  if (!row.brief_path) throw new Error('No brief path for roadmap id');
  const briefPath = resolveExistingBriefFile(rootDir, id, row.brief_path);
  const briefBytes = fs.readFileSync(briefPath);
  return {
    id,
    brief_path: row.brief_path,
    digest: sha256(briefBytes),
    brief: JSON.parse(briefBytes.toString('utf8'))
  };
}

function buildApprovalMetadata(rootDir, roadmap = readRoadmap(rootDir)) {
  const decisionsById = new Map((roadmap.decision_gates || []).map((decision) => [decision.id, decision]));
  const rows = getRoadmapRows(roadmap).filter((row) => row.brief_path);
  const briefOverviewById = {};
  for (const row of rows) {
    try {
      const { brief } = readBriefById(rootDir, row.id, roadmap);
      const approvalRecordPath = (brief.files_read_only || []).find((value) => /approval\.json$/i.test(value)) || null;
      briefOverviewById[row.id] = approvalRecordPath
        ? { review_state: brief.review_state || null, approval_record_path: approvalRecordPath }
        : { review_state: brief.review_state || null };
    } catch {
      briefOverviewById[row.id] = null;
    }
  }
  const approvalFlowsByWorkstream = {};
  for (const workstream of roadmap.workstreams || []) {
    const children = workstream.children || [];
    if (!children.length) continue;
    const childDetails = [];
    for (const child of children) {
      try {
        const { brief } = readBriefById(rootDir, child.id, roadmap);
        childDetails.push({
          child,
          review_state: brief.review_state || null,
          approval_record_path: (brief.files_read_only || []).find((value) => /approval\.json$/i.test(value)) || null,
          decision_requires: brief.decision_requires || []
        });
      } catch {}
    }
    const verifier = childDetails.find((entry) => entry.decision_requires?.length && entry.approval_record_path) || childDetails.find((entry) => entry.approval_record_path);
    const decisionId = verifier?.decision_requires?.[0] || null;
    const decision = decisionId ? decisionsById.get(decisionId) : null;
    const candidateChildId = (decision?.depends_on || []).find((id) => children.some((child) => child.id === id)) || null;
    const candidate = candidateChildId ? childDetails.find((entry) => entry.child.id === candidateChildId) || null : null;
    if (!candidate && !verifier && !decisionId) continue;
    approvalFlowsByWorkstream[workstream.id] = {
      candidateChildId: candidateChildId || null,
      verifierChildId: verifier?.child.id || null,
      decisionId,
      approvalRecordPath: verifier?.approval_record_path || null
    };
  }
  return { briefOverviewById, approvalFlowsByWorkstream };
}

module.exports = {
  assertExactRequestOrigin,
  buildApprovalMetadata,
  getExpectedOrigin,
  getExpectedBriefPath,
  getTrustedLoopbackHost,
  hasTrustedSameSiteFetchMetadata,
  readBriefById,
  readRoadmap,
  resolveExistingBriefFile,
  resolveExistingRegularFile,
  resolveWithinRoot,
  sha256
};
