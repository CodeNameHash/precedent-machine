// WP-V5-017 (step 15) — the single Mergertrace design-token module.
//
// Every surface (chrome now; phrasebook/deal/evidence/inspector in later
// packets) reads tokens from here — no ad-hoc hex/px values in component
// files. CSS custom properties in styles/tokens.css are a hand-kept mirror of
// these same values (parity asserted by tests/ui/tokens.test.js); this file
// is the source of truth for anything JS needs to reason about (formatters,
// chart color scales, inline style computation).
//
// Source: docs/spec/research/pm-design-integration-report.md (PM token audit)
// + docs/spec/research/design-brief.md. Mergertrace direction only — the
// Corpus skin (Hanken Grotesk, 13px rounded cards, royal-blue accent) is
// dropped per REBUILD-ROADMAP Part IV ("consolidate on PM tokens, drop
// shadcn parallel system").

'use strict';

const TOKENS = Object.freeze({
  meta: Object.freeze({
    version: 'mtx-tokens-v1',
    direction: 'mergertrace',
    source: 'docs/spec/research/pm-design-integration-report.md',
  }),

  // Self-hosted (styles/mtx-fonts.css) — never a Google Fonts @import (that
  // caused a 12.7s render-blocking hang behind this sandbox's proxy).
  font: Object.freeze({
    serif: "'Tinos', Georgia, 'Times New Roman', serif",
    sans: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
    mono: "'IBM Plex Mono', ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace",
  }),

  // Monochrome ink scale. No brand/accent hue on serving surfaces (IV.5:
  // the UI is a lens over the ledger, not an opinionated skin) — buyer/seller
  // are the only non-neutral colors, and only for role disambiguation.
  color: Object.freeze({
    paper: '#FFFFFF',
    ink900: '#1F1F1F', // primary text, party names, metric values
    ink700: '#3D3D3B', // secondary text
    ink500: '#6B6B6B', // meta labels, captions, disabled
    ink300: '#9A9A96', // faint / structural rules
    ink100: '#E0E0E0', // hairlines
    line: '#E0E0E0',
    accent: '#1F1F1F', // monochrome — chrome accents use ink, not a brand hue
    buyer: '#2F6B43',
    seller: '#9A3326',
  }),

  // Mergertrace direction forces sharp corners everywhere — never the
  // Corpus skin's 13px rounded cards.
  radius: Object.freeze({ none: '0px' }),

  // 4px base spacing scale.
  space: Object.freeze([0, 4, 8, 12, 16, 24, 32, 48, 64]),

  // Named type roles used by chrome + fidelity primitives. `family` keys
  // into `font` above; components resolve, they never hardcode a stack.
  type: Object.freeze({
    metaLabel: Object.freeze({
      family: 'sans',
      weight: 700,
      size: '9px',
      letterSpacing: '0.14em',
      textTransform: 'uppercase',
      color: 'ink500',
    }),
    partyName: Object.freeze({ family: 'sans', weight: 700, size: '17px', letterSpacing: '-0.01em', color: 'ink900' }),
    metricValue: Object.freeze({ family: 'mono', weight: 500, size: '13px', color: 'ink900' }),
    navLabel: Object.freeze({ family: 'sans', weight: 600, size: '13px', color: 'ink900' }),
    body: Object.freeze({ family: 'serif', weight: 400, size: '13.5px', lineHeight: '1.75', color: 'ink900' }),
    caption: Object.freeze({ family: 'sans', weight: 500, size: '11px', color: 'ink500' }),
  }),

  // Chrome geometry — PM AppHeader pattern.
  layout: Object.freeze({
    headerHeight: '64px',
    contentMaxWidth: '1120px',
    contentPadding: '24px',
  }),
});

/** Resolve a named color token, throwing (loudly, at build/dev time) on typos. */
function color(name) {
  if (!(name in TOKENS.color)) throw new Error(`tokens: unknown color "${name}"`);
  return TOKENS.color[name];
}

/** Resolve a named type role to a plain style object (px sizes, resolved font stack). */
function typeStyle(role) {
  const t = TOKENS.type[role];
  if (!t) throw new Error(`tokens: unknown type role "${role}"`);
  const style = {
    fontFamily: TOKENS.font[t.family],
    fontWeight: t.weight,
    fontSize: t.size,
    color: TOKENS.color[t.color],
  };
  if (t.letterSpacing) style.letterSpacing = t.letterSpacing;
  if (t.textTransform) style.textTransform = t.textTransform;
  if (t.lineHeight) style.lineHeight = t.lineHeight;
  return style;
}

module.exports = { TOKENS, color, typeStyle };
