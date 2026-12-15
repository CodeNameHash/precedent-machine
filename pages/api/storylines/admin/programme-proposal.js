export const config = { api: { bodyParser: false } };

import proposalHelpers from '../../../../storylines/lib/admin/programme-proposal.js';
import { storylinesRoot } from '../../../../storylines/lib/root.js';

const {
  MAX_PROPOSAL_BYTES,
  assertExactRequestOrigin,
  getCurrentRoadmapDigest,
  getSavedProposalDigest,
  isLoopbackAddress,
  readSavedProposal,
  resolveProposalPath,
  validateProposalTargets,
  validateProposalShape,
  writeSavedProposalAtomic
} = proposalHelpers;

function reject(res, status, error, detail = null) {
  return res.status(status).json(detail ? { error, detail } : { error });
}

function assertLoopback(req) {
  if (!isLoopbackAddress(req.socket?.remoteAddress || '')) {
    const error = new Error('loopback_only');
    error.status = 403;
    throw error;
  }
}

function assertReadOrigin(req) {
  try {
    assertExactRequestOrigin(req, { allowRefererFallback: true, requireTrustedFetchMetadata: true });
  } catch (error) {
    error.status = 403;
    throw error;
  }
}

function assertPostOrigin(req) {
  try {
    assertExactRequestOrigin(req);
  } catch (error) {
    error.status = 403;
    throw error;
  }
}

function assertDeclaredBodyLength(req) {
  const contentLength = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_PROPOSAL_BYTES) {
    const error = new Error('payload_too_large');
    error.status = 413;
    throw error;
  }
}

async function readJsonBody(req) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > MAX_PROPOSAL_BYTES) {
      const error = new Error('payload_too_large');
      error.status = 413;
      throw error;
    }
    chunks.push(buffer);
  }
  if (!chunks.length) {
    const error = new Error('invalid_proposal_shape');
    error.status = 400;
    error.detail = 'body must be a JSON object';
    throw error;
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('invalid_json_body');
    error.status = 400;
    throw error;
  }
}

export default async function handler(req, res) {
  try {
    if (process.env.NODE_ENV !== 'development') return reject(res, 404, 'not_found');
    assertLoopback(req);

    const rootDir = storylinesRoot();
    const currentRoadmapDigest = getCurrentRoadmapDigest(rootDir);
    const proposalPath = resolveProposalPath(rootDir);
    const currentSavedDigest = getSavedProposalDigest(rootDir);

    if (req.method === 'GET') {
      assertReadOrigin(req);
      const savedProposal = readSavedProposal(rootDir);
      const stale = Boolean(savedProposal && savedProposal.based_on?.roadmap_digest !== currentRoadmapDigest);
      return res.status(200).json({
        proposal: savedProposal,
        proposal_path: 'docs/reports/programme-change-proposal.json',
        current_roadmap_digest: currentRoadmapDigest,
        saved_proposal_digest: currentSavedDigest,
        stale
      });
    }

    if (req.method === 'POST') {
      assertPostOrigin(req);
      assertDeclaredBodyLength(req);
      const proposal = await readJsonBody(req);
      if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
        return reject(res, 400, 'invalid_proposal_shape', 'body must be a JSON object');
      }
      validateProposalShape(proposal);
      validateProposalTargets(rootDir, proposal);
      if (proposal.based_on.roadmap_digest !== currentRoadmapDigest) {
        return reject(res, 409, 'stale_base_roadmap_digest');
      }
      const expectedSavedDigest = proposal.expected_saved_digest;
      if (expectedSavedDigest !== currentSavedDigest) {
        return reject(res, 409, 'stale_saved_proposal_digest');
      }
      writeSavedProposalAtomic(rootDir, proposal);
      return res.status(200).json({
        saved: true,
        proposal_path: 'docs/reports/programme-change-proposal.json',
        current_roadmap_digest: currentRoadmapDigest,
        saved_proposal_digest: getSavedProposalDigest(rootDir),
        stale: false
      });
    }

    res.setHeader('Allow', 'GET, POST');
    return reject(res, 405, 'method_not_allowed');
  } catch (error) {
    if (error?.status) return reject(res, error.status, error.message, error.detail || null);
    if (/must be|unknown keys|exceeds|sha256 hex digest|does not exist in ROADMAP|canonical ROADMAP row|canonical parent-child pair/i.test(error?.message || '')) {
      return reject(res, 400, 'invalid_proposal_shape', error.message);
    }
    return reject(res, 500, 'programme_proposal_failed', error?.message || String(error));
  }
}
