// WP10 .docx export. Reuses WP9's dependency-free OOXML writer
// (lib/draft/docx.js) — one zip/WordprocessingML implementation in the
// repo. This wrapper only guarantees the watermark leads the document
// (ENTERPRISE-CLAUDE §8: non-optional on every WP9/WP10 artifact), even
// when a caller hands us markdown that lacks it.

const { markdownToDocx } = require('../draft/docx');

/**
 * Review markdown -> .docx Buffer with the watermark as the first
 * paragraph. renderMarkdown already leads with the watermark blockquote;
 * arbitrary markdown gets it prepended.
 */
function reviewMarkdownToDocx(markdown, watermark) {
  const md = String(markdown);
  const withMark = watermark && !md.includes(watermark) ? `> **${watermark}**\n\n${md}` : md;
  return markdownToDocx(withMark);
}

module.exports = { reviewMarkdownToDocx };
