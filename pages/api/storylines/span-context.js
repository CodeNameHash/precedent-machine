// Progressive context expansion behind the timeline's "see disclosure" panel.
// Ben, 2026-07-26: "When you hit show disclosure, have some buttons that appear
// to let you show more before / after the quote."
//
// GET /api/storylines/span-context?action=<uuid>&before=<chars>&after=<chars>
//
// Contract:
//   - the SPAN is returned whole, always, and is never truncated;
//   - context is clamped through lib/storylines/context-clamp.js, so page
//     furniture (the "1 / Table of Contents" markers normalize.js emits) is
//     never shown and the left edge lands on a sentence boundary;
//   - increments are a few hundred characters per click, capped, so no request
//     can turn into "download the filing" (lib/server/filing-text.js pulls a
//     byte RANGE, not the object);
//   - read-only: two PostgREST GETs plus one ranged Storage GET, no writes.

'use strict';

const MAX_SIDE = 3000;

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  const actionId = typeof req.query.action === 'string' ? req.query.action.trim() : '';
  if (!/^[0-9a-fA-F-]{36}$/.test(actionId)) {
    return res.status(400).json({ error: 'bad_action_id' });
  }
  const clamp = (v) => {
    const n = Number.parseInt(v, 10);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(n, MAX_SIDE);
  };
  const before = clamp(req.query.before);
  const after = clamp(req.query.after);

  try {
    const { getServerClient } = require('../../../storylines/lib/server/data-layer');
    const { loadServerEnv } = require('../../../storylines/lib/server/env');
    const { loadSpanContext } = require('../../../storylines/lib/server/filing-text');

    const client = getServerClient();
    const rows = await client.selectAll(
      'actions',
      `id=eq.${actionId}&select=id,char_start,char_end,verbatim_span,filing_version_id`
    );
    if (!rows.length) return res.status(404).json({ error: 'action_not_found' });
    const a = rows[0];
    if (!a.verbatim_span) return res.status(409).json({ error: 'no_verbatim_span_on_record' });

    const fvs = await client.selectAll(
      'filing_versions',
      `id=eq.${a.filing_version_id}&select=id,normalized_text_url,char_count`
    );
    if (!fvs.length || !fvs[0].normalized_text_url) {
      return res.status(409).json({ error: 'filing_text_not_on_record' });
    }

    const { url, serviceKey } = loadServerEnv();
    const window = await loadSpanContext({
      url,
      serviceKey,
      storageUrl: fvs[0].normalized_text_url,
      charStart: a.char_start,
      charEnd: a.char_end,
      span: a.verbatim_span,
      charCount: fvs[0].char_count || null,
      before,
      after,
    });

    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.status(200).json({
      action_id: a.id,
      before: window.before,
      span: window.span,
      after: window.after,
      at_start: window.atStart,
      at_end: window.atEnd,
      truncated_for_furniture: window.truncatedForFurniture,
      requested: { before, after },
    });
  } catch (err) {
    return res.status(500).json({ error: 'context_read_failed', detail: err.message || String(err) });
  }
}
