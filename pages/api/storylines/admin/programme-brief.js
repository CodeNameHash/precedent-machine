export const config = { api: { bodyParser: false } };

import briefHelpers from '../../../../storylines/lib/admin/programme-briefs.js';
import { storylinesRoot } from '../../../../storylines/lib/root.js';

const {
  assertExactRequestOrigin,
  readBriefById,
  readRoadmap
} = briefHelpers;

function reject(res, status, error, detail = null) {
  return res.status(status).json(detail ? { error, detail } : { error });
}

function isLoopbackAddress(remoteAddress) {
  return remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1';
}

export default async function handler(req, res) {
  try {
    if (process.env.NODE_ENV !== 'development') return reject(res, 404, 'not_found');
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return reject(res, 405, 'method_not_allowed');
    }
    if (!isLoopbackAddress(req.socket?.remoteAddress || '')) return reject(res, 403, 'loopback_only');
    assertExactRequestOrigin(req, { allowRefererFallback: true, requireTrustedFetchMetadata: true });
    const briefId = typeof req.query?.id === 'string' ? req.query.id : '';
    if (!/^[A-Z0-9-]+$/.test(briefId)) return reject(res, 400, 'invalid_brief_id');
    const roadmap = readRoadmap(storylinesRoot());
    const { brief, brief_path, digest } = readBriefById(storylinesRoot(), briefId, roadmap);
    return res.status(200).json({
      id: briefId,
      brief_path,
      digest,
      review_state: brief.review_state || null,
      brief
    });
  } catch (error) {
    if (error?.message === 'missing_origin_header' || error?.message === 'cross_origin_forbidden' || error?.message === 'missing_same_origin_fetch_metadata' || error?.message === 'missing_host_header' || error?.message === 'invalid_host_header' || error?.message === 'untrusted_host_header') {
      return reject(res, 403, error.message);
    }
    if (/Unknown roadmap id|No brief path for roadmap id|Unsafe path|regular file|docs\/workstreams\/<ID>\.json/i.test(error?.message || '')) {
      return reject(res, 404, 'brief_not_found', error.message);
    }
    return reject(res, 500, 'programme_brief_failed', error?.message || String(error));
  }
}
