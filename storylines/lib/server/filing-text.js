// Read a WINDOW of a filing's normalized text, without downloading the filing.
//
// Ben, 2026-07-26: "When you hit show disclosure, have some buttons that appear
// to let you show more before / after the quote."
//
// The text is not in Postgres. `filing_versions.normalized_text_url` is a
// `storage://filings/normalized/<sha256>.txt` pointer into Supabase Storage
// (lib/storage.js), and the filings are large — Metsera's DEFM14A is 2.26M
// characters. Downloading one per click would be absurd, so this module pulls
// a byte RANGE (Supabase Storage answers HTTP 206) and locates the span inside
// the chunk.
//
// Why locate rather than slice by offset: `actions.char_start/char_end` are
// CHARACTER offsets and Range is a BYTE range, and these filings are full of
// multi-byte characters (curly quotes, en dashes, §). On Metsera's DEFM14A the
// two differ by ~11k over the document — far more than a context window — so a
// byte slice taken at the character offset would land in the wrong paragraph.
// Instead: estimate the byte offset from the observed bytes-per-char ratio,
// fetch a generously padded chunk, and find the span in it by exact match on
// `verbatim_span` (which the ledger stores verbatim, so the match is exact).
// The nearest occurrence to the estimate wins, so a repeated sentence
// elsewhere in the filing cannot capture the window.
//
// Read-only, server-only, GET-only — same posture as lib/server/rest-client.js.

'use strict';

const { clampContextWindow } = require('../storylines/context-clamp');

/** Hard ceiling on one fetch, so a pathological request can never pull a filing. */
const MAX_CHUNK_BYTES = 512 * 1024;
/** Padding either side of the estimated span position, before widening. */
const BASE_PAD = 12 * 1024;

function assertServerSide() {
  if (typeof window !== 'undefined') {
    throw new Error('lib/server/filing-text: server-only module, must not run in a browser bundle');
  }
}

function parseStorageUrl(url) {
  const m = /^storage:\/\/([^/]+)\/(.+)$/.exec(url || '');
  if (!m) throw new Error(`filing-text: not a storage:// URL: ${url}`);
  return { bucket: m[1], path: m[2] };
}

/**
 * One ranged GET against Supabase Storage.
 * @returns {Promise<{text: string, rangeStart: number, totalBytes: number|null}>}
 */
async function fetchRange({ url, serviceKey, storageUrl, start, end }) {
  const { bucket, path } = parseStorageUrl(storageUrl);
  const objectUrl = `${String(url).replace(/\/$/, '')}/storage/v1/object/${bucket}/${path}`;
  const res = await fetch(objectUrl, {
    method: 'GET',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      Range: `bytes=${start}-${end}`,
    },
  });
  if (!res.ok && res.status !== 206) {
    throw new Error(`filing-text: storage GET -> HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const contentRange = res.headers.get('content-range');
  let totalBytes = null;
  let rangeStart = start;
  if (contentRange) {
    const m = /bytes (\d+)-(\d+)\/(\d+|\*)/.exec(contentRange);
    if (m) {
      rangeStart = Number(m[1]);
      totalBytes = m[3] === '*' ? null : Number(m[3]);
    }
  }
  return { text: buf.toString('utf8'), rangeStart, totalBytes };
}

/** Index of the occurrence of `needle` in `hay` closest to `near`, or -1. */
function nearestIndexOf(hay, needle, near) {
  let best = -1;
  let bestDist = Infinity;
  let i = hay.indexOf(needle);
  while (i !== -1) {
    const d = Math.abs(i - near);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
    i = hay.indexOf(needle, i + 1);
  }
  return best;
}

/**
 * Widened context around one action's span.
 *
 * @param {object} args
 * @param {string} args.url            Supabase project URL
 * @param {string} args.serviceKey     service role key (server-side only)
 * @param {string} args.storageUrl     filing_versions.normalized_text_url
 * @param {number} args.charStart      actions.char_start
 * @param {number} args.charEnd        actions.char_end
 * @param {string} args.span           actions.verbatim_span (matched exactly)
 * @param {number} [args.charCount]    filing_versions.char_count (ratio estimate)
 * @param {number} [args.before=0]     characters requested before the span
 * @param {number} [args.after=0]      characters requested after the span
 * @returns {Promise<{before: string, span: string, after: string,
 *   atStart: boolean, atEnd: boolean, truncatedForFurniture: boolean,
 *   trimmedToSentence: boolean}>}
 */
async function loadSpanContext({
  url,
  serviceKey,
  storageUrl,
  charStart,
  charEnd,
  span,
  charCount = null,
  before = 0,
  after = 0,
}) {
  assertServerSide();
  if (!span) throw new Error('filing-text: verbatim span is required to locate the window');

  const want = Math.max(before, after);
  let pad = Math.max(BASE_PAD, want * 2 + 4096);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    // Bytes-per-character for THIS filing, when we know both numbers; 1.01 is
    // a safe default for latin text with a scattering of typographic glyphs.
    const ratio = charCount && charCount > 0 ? null : 1.01;
    const estimate = ratio ? Math.floor(charStart * ratio) : charStart; // refined below once totalBytes is known

    const start = Math.max(0, estimate - pad);
    const end = Math.min(start + MAX_CHUNK_BYTES, start + pad * 2 + (charEnd - charStart) + want * 2);

    /* eslint-disable no-await-in-loop */
    const { text, rangeStart, totalBytes } = await fetchRange({ url, serviceKey, storageUrl, start, end });

    // Second pass with the real ratio, now that the object's byte length is
    // known: for a 2.3MB filing the naive estimate can be ~11k characters out,
    // which the first pad absorbs, but re-centring makes the window symmetric.
    if (attempt === 0 && charCount && totalBytes) {
      const refined = Math.floor(charStart * (totalBytes / charCount));
      if (Math.abs(refined - estimate) > pad / 2) {
        const s2 = Math.max(0, refined - pad);
        const e2 = Math.min(s2 + MAX_CHUNK_BYTES, s2 + pad * 2 + (charEnd - charStart) + want * 2);
        const second = await fetchRange({ url, serviceKey, storageUrl, start: s2, end: e2 });
        const found2 = nearestIndexOf(second.text, span, refined - second.rangeStart);
        if (found2 !== -1) {
          return sliceWindow({ chunk: second.text, at: found2, span, before, after, rangeStart: second.rangeStart, totalBytes: second.totalBytes });
        }
      }
    }

    const at = nearestIndexOf(text, span, estimate - rangeStart);
    if (at !== -1) {
      return sliceWindow({ chunk: text, at, span, before, after, rangeStart, totalBytes });
    }
    /* eslint-enable no-await-in-loop */

    pad *= 4;
    if (pad > MAX_CHUNK_BYTES) break;
  }

  throw new Error('filing-text: span not found in the fetched window');
}

/** Build the clamped before/span/after triple out of a located chunk. */
function sliceWindow({ chunk, at, span, before, after, rangeStart, totalBytes }) {
  const spanStart = at;
  const spanEnd = at + span.length;
  const clamped = clampContextWindow({
    text: chunk,
    spanStart,
    spanEnd,
    beforeChars: before,
    afterChars: after,
  });
  const chunkIsWholeFile = rangeStart === 0 && (totalBytes === null || Buffer.byteLength(chunk, 'utf8') >= totalBytes);
  return {
    before: chunk.slice(clamped.start, spanStart),
    span: chunk.slice(spanStart, spanEnd),
    after: chunk.slice(spanEnd, clamped.end),
    // "At the start/end" is only assertable when the chunk really is the whole
    // file; otherwise we only know we ran out of the window we asked for.
    atStart: chunkIsWholeFile && clamped.start === 0,
    atEnd: chunkIsWholeFile && clamped.end === chunk.length,
    truncatedForFurniture: clamped.truncatedForFurniture,
    trimmedToSentence: clamped.trimmedToSentence,
  };
}

module.exports = { loadSpanContext, nearestIndexOf, parseStorageUrl, MAX_CHUNK_BYTES };
