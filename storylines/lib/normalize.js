// Normalization: raw EDGAR HTML -> normalized text with <h_synth level=N>
// inline heading markers. Spec: docs/spec/wp/WP2-ingest.md "Normalization".
//
// The output is a pure, deterministic function of the input bytes. Char
// offsets into the returned `text` are the provenance offsets stored on
// filing_versions / events; an existing filing_version is NEVER re-normalized
// (PLAN.md non-negotiable #3). Any change to this module must bump
// NORMALIZER_VERSION and only ever applies to newly fetched versions.

const cheerio = require('cheerio');

const NORMALIZER_VERSION = 'normalize-v2';

const BLOCK_TAGS = new Set([
  'p', 'div', 'li', 'tr', 'table', 'blockquote', 'center', 'pre',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'ul', 'ol', 'dl', 'dt', 'dd',
  'section', 'article', 'header', 'footer', 'caption',
]);

const SKIP_TAGS = new Set(['script', 'style', 'head', 'title', 'meta', 'link', 'noscript', 'ix:header']);

const BOLD_WEIGHTS = /font-weight\s*:\s*(bold|bolder|[6-9]00)/i;
const UPPERCASE_STYLE = /text-transform\s*:\s*uppercase/i;
const ITALIC_STYLE = /font-style\s*:\s*(italic|oblique)/i;
// A lettered or numbered sub-item marker: "a. ", "(b) ", "iv. ", "2. ".
// Freshfields / DFIN-style 14D-9s set Item 4 sub-sections as italic
// "a. Background of the Offer and the Merger" with no bold or caps.
const ENUMERATED_HEADING = /^(?:\(?[a-z0-9]{1,4}\)|[a-z0-9]{1,4}\.)\s+\S/i;
const FONT_SIZE = /font-size\s*:\s*([0-9.]+)\s*(pt|px|em|%)/i;

function fontSizePt(style) {
  const m = FONT_SIZE.exec(style || '');
  if (!m) return null;
  const v = parseFloat(m[1]);
  if (m[2].toLowerCase() === 'pt') return v;
  if (m[2].toLowerCase() === 'px') return v * 0.75;
  if (m[2].toLowerCase() === 'em') return v * 12;
  if (m[2] === '%') return (v / 100) * 12;
  return null;
}

function collapseWs(s) {
  return s.replace(/[\s\u00A0\u2007\u202F\uFEFF]+/g, " ");
}

const SENTENCE_END = /[.!?;,]\s*$/;
// Spec says bold + line <= 80 chars, but real combined headings run longer
// ("X's Reasons for the Merger; Recommendation of the Merger by the X Board"
// is 83 chars), so styled headings get 120. The bare ALL-CAPS plain-text
// fallback keeps the stricter 80 to avoid false positives in old filings.
const HEADING_MAX_CHARS = 120;
const CAPS_FALLBACK_MAX_CHARS = 80;

/**
 * Decide synth level for a completed block.
 * Heuristics per spec (v2 defect #11), plus a plain-text ALL-CAPS fallback for
 * older 2014-2018 filings whose "headings" are unstyled <b> or bare caps lines.
 * @returns {number|null} 1-6, or null for body text.
 */
function decideLevel(block) {
  const text = block.text;
  if (!text) return null;
  if (block.explicitLevel) return block.explicitLevel;
  if (text.length > HEADING_MAX_CHARS) return null;

  const allBold = block.boldChars >= block.totalChars * 0.9;
  const capsStyled = block.capsChars >= block.totalChars * 0.9;
  const letters = text.replace(/[^a-zA-Z]/g, '');
  const allCapsText = letters.length >= 3 && letters === letters.toUpperCase();
  const large = block.maxFontPt !== null && block.maxFontPt >= 13.5;

  // Some real headings legitimately end with periods: schedule items
  // ("Item 4. The Solicitation or Recommendation.") and advisor names in
  // fairness-opinion headings ("Opinion of Gamma & Co."). Don't reject those.
  const isItemHeading = /^item\s+\d+[.:]/i.test(text);
  const endsInCorpSuffix = /\b(inc|corp|co|ltd|llc|lp|plc|sa|nv|ag|pc)\.$/i.test(text);
  // Italic, standalone, enumerated sub-item ("a. Background of the Offer").
  // Requiring the enumerator keeps italic emphasis in body text out; these
  // headings often end with a period ("b. Tender Offer.").
  const allItalic = block.italicChars >= block.totalChars * 0.9;
  if (allItalic && block.standalone && ENUMERATED_HEADING.test(text) && !/[;,]\s*$/.test(text)) return 5;
  if (SENTENCE_END.test(text) && !isItemHeading && !endsInCorpSuffix) return null;
  if (allBold && large) return 2;
  if (capsStyled || (allCapsText && allBold)) return 3;
  if (allBold) return block.fromTableCell ? 5 : 4;
  // Plain-HTML fallback: a bare ALL-CAPS standalone line in an old filing.
  if (allCapsText && block.standalone && text.length <= CAPS_FALLBACK_MAX_CHARS) return 4;
  return null;
}

/**
 * Normalize raw filing HTML.
 * @returns {{text: string, headings: Array<{level:number, text:string, start:number, end:number, bodyStart:number}>, normalizerVersion: string}}
 *   `start` = offset of the `<h_synth` marker; `bodyStart` = offset just after
 *   the closing `</h_synth>` marker. Body blocks are separated by "\n\n".
 */
function normalizeHtml(html) {
  const $ = cheerio.load(html);
  const blocks = [];
  let current = null;

  function openBlock(meta) {
    current = {
      parts: [],
      boldChars: 0,
      capsChars: 0,
      italicChars: 0,
      totalChars: 0,
      maxFontPt: null,
      explicitLevel: meta.explicitLevel || null,
      fromTableCell: Boolean(meta.fromTableCell),
      standalone: Boolean(meta.standalone),
      cellTexts: [],
      cellBold: [],
    };
  }

  function closeBlock() {
    if (!current) return;
    const text = collapseWs(current.parts.join('')).trim();
    if (text) {
      current.text = text;
      // Table-row heading heuristic: single non-empty bold cell (spec: <td>
      // with bold styling and standalone cell -> level 5).
      if (current.fromTableCell) {
        const nonEmpty = current.cellTexts.filter((t) => t.trim());
        if (nonEmpty.length !== 1) current.fromTableCell = false;
      }
      blocks.push(current);
    }
    current = null;
  }

  function walk(node, ctx) {
    if (node.type === 'text') {
      const raw = node.data || '';
      if (!raw) return;
      if (!current) openBlock({ standalone: true });
      const chars = collapseWs(raw);
      current.parts.push(chars);
      const n = chars.replace(/\s/g, '').length;
      current.totalChars += n;
      if (ctx.bold) current.boldChars += n;
      if (ctx.caps) current.capsChars += n;
      if (ctx.italic) current.italicChars += n;
      if (ctx.fontPt !== null && n > 0) {
        current.maxFontPt = current.maxFontPt === null ? ctx.fontPt : Math.max(current.maxFontPt, ctx.fontPt);
      }
      return;
    }
    if (node.type !== 'tag') return;
    const tag = node.name.toLowerCase();
    if (SKIP_TAGS.has(tag)) return;

    const style = node.attribs && node.attribs.style;
    const next = { ...ctx };
    if (tag === 'b' || tag === 'strong') next.bold = true;
    if (tag === 'i' || tag === 'em') next.italic = true;
    if (style && ITALIC_STYLE.test(style)) next.italic = true;
    if (style && /font-style\s*:\s*normal/i.test(style)) next.italic = false;
    if (style && BOLD_WEIGHTS.test(style)) next.bold = true;
    if (style && /font-weight\s*:\s*(normal|[1-4]00)/i.test(style)) next.bold = false;
    if (style && UPPERCASE_STYLE.test(style)) next.caps = true;
    const pt = fontSizePt(style);
    if (pt !== null) next.fontPt = pt;
    if (tag === 'font' && node.attribs && node.attribs.size) {
      const sz = parseInt(node.attribs.size, 10);
      if (!Number.isNaN(sz)) next.fontPt = 10 + sz * 2;
    }

    const isBlock = BLOCK_TAGS.has(tag);
    const hMatch = /^h([1-6])$/.exec(tag);

    if (tag === 'br') {
      if (current) current.parts.push(' ');
      return;
    }

    if (isBlock) {
      closeBlock();
      openBlock({
        explicitLevel: hMatch ? parseInt(hMatch[1], 10) : null,
        fromTableCell: tag === 'tr',
        standalone: true,
      });
      const cellHost = current;
      for (const child of node.children || []) {
        if (tag === 'tr' && child.type === 'tag' && ['td', 'th'].includes(child.name.toLowerCase())) {
          const before = current ? current.parts.length : 0;
          if (current) current.parts.push(current.parts.length ? ' ' : '');
          walk(child, next);
          if (current === cellHost) {
            current.cellTexts.push(collapseWs(current.parts.slice(before).join('')));
          }
        } else {
          walk(child, next);
        }
      }
      closeBlock();
      return;
    }

    for (const child of node.children || []) walk(child, next);
  }

  const root = $.root()[0];
  for (const child of root.children || []) {
    walk(child, { bold: false, caps: false, italic: false, fontPt: null });
  }
  closeBlock();

  const headings = [];
  let text = '';
  for (const block of blocks) {
    if (text) text += '\n\n';
    const level = decideLevel(block);
    if (level) {
      const start = text.length;
      const open = `<h_synth level=${level}>`;
      text += open + block.text + '</h_synth>';
      headings.push({
        level,
        text: block.text,
        start,
        end: text.length,
        bodyStart: text.length,
      });
    } else {
      text += block.text;
    }
  }

  return { text, headings, normalizerVersion: NORMALIZER_VERSION };
}

/** Re-derive heading positions from normalized text (e.g. loaded from storage). */
function parseHeadings(normalizedText) {
  const headings = [];
  const re = /<h_synth level=(\d)>([\s\S]*?)<\/h_synth>/g;
  let m;
  while ((m = re.exec(normalizedText)) !== null) {
    headings.push({
      level: parseInt(m[1], 10),
      text: m[2],
      start: m.index,
      end: m.index + m[0].length,
      bodyStart: m.index + m[0].length,
    });
  }
  return headings;
}

module.exports = { normalizeHtml, parseHeadings, NORMALIZER_VERSION };
