// WP-V5-018c-front-door/019 — copy/export with citations (scope item 4):
// copy-to-clipboard formatted text block + a share-link button (serializes
// the validated IR into the URL, per lib/storylines/ir-url.js) + print
// (browser print-to-PDF, no server-side PDF dependency). Small client
// island: no external deps, minimal state, keeps the page JS budget lean.

import { useState } from 'react';

export default function ExportPanel({ exportText, shareUrl }) {
  const [copiedText, setCopiedText] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  async function copy(text, setFlag) {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
      setFlag(true);
      setTimeout(() => setFlag(false), 2000);
    } catch (err) {
      // Clipboard permission denied or unavailable — the text block below is
      // still selectable/copyable by hand; no error is thrown to the user.
    }
  }

  return (
    <section className="mtx-export-panel" data-testid="export-panel" style={{ marginTop: 22 }}>
      <div className="mtx-export-panel-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" className="brf-btn" onClick={() => copy(exportText, setCopiedText)} data-testid="copy-citations-button">
          {copiedText ? 'Copied' : 'Copy passages with citations'}
        </button>
        <button type="button" className="brf-btn brf-btn-quiet" onClick={() => copy(shareUrl, setCopiedLink)} data-testid="copy-share-link-button">
          {copiedLink ? 'Link copied' : 'Copy share link'}
        </button>
        <button type="button" className="brf-btn brf-btn-quiet" onClick={() => window.print()} data-testid="print-button">
          Print / save as PDF
        </button>
      </div>
      {/* Hidden on screen (styles/storylines.css), shown by the print stylesheet — the
          same formatted block the copy button copies, so print output and clipboard
          output are always identical. */}
      <pre className="mtx-export-print-block">{exportText}</pre>
    </section>
  );
}
