// WP-V5-017 (step 15) — the single design-token module for components/chrome/*
// and ../pages/storylines/*.
//
// Every surface (chrome, phrasebook/deal/evidence/inspector) reads tokens
// from here — no ad-hoc hex/px values in component files. CSS custom
// properties in styles/tokens.css are a hand-kept mirror of these same
// values (parity asserted by tests/ui/tokens.test.js); this file is the
// source of truth for anything JS needs to reason about (formatters, chart
// color scales, inline style computation).
//
// Design-polish reversal (Ben, 2026-07-25): the original "Mergertrace"
// monochrome/sharp-corner direction below was built from a design brief, not
// from the app Ben actually uses — when he saw it deployed he asked why
// /storylines looked like a different product from ../pages/storylines/legacy/index.js,
// ../pages/storylines/legacy/deals/[dealId]/index.js, and ../pages/storylines/legacy/query.js (the "Corpus" skin,
// styles/globals.css: paper/ink/accent-blue palette, 10-13px rounded
// corners, Hanken Grotesk). This module now mirrors THAT palette's hex
// values and radius instead, so components/chrome/* and the legacy pages
// read as one product. Fonts stay self-hosted (Tinos/Inter/IBM Plex Mono,
// styles/mtx-fonts.css) rather than switching to a live Google Fonts
// @import — that caused a 12.7s render-blocking hang behind this sandbox's
// proxy previously; Tinos (serif) and Inter (grotesk sans) are close enough
// analogs to the legacy serif wordmark + Hanken Grotesk body to read as the
// same family without a new remote dependency.

'use strict';

const TOKENS = Object.freeze({
  meta: Object.freeze({
    version: 'mtx-tokens-v2',
    direction: 'corpus-parity',
    source: 'styles/globals.css (legacy Corpus skin — ../pages/storylines/legacy/index.js, ../pages/storylines/legacy/deals/[dealId], ../pages/storylines/legacy/query.js)',
  }),

  // Self-hosted (styles/mtx-fonts.css) — never a Google Fonts @import (that
  // caused a 12.7s render-blocking hang behind this sandbox's proxy).
  font: Object.freeze({
    serif: "'Tinos', Georgia, 'Times New Roman', serif",
    sans: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
    mono: "'IBM Plex Mono', ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace",
  }),

  // Mirrors styles/globals.css's --paper/--ink*/--accent/--line/--buyer/
  // --seller exactly (same hex values), so the two systems share one ink
  // language instead of two parallel palettes.
  color: Object.freeze({
    paper: '#FAFAF9',
    ink900: '#1A1A18', // primary text, party names, metric values
    ink700: '#44423E', // secondary text
    ink500: '#6D6B66', // meta labels, captions, disabled
    ink300: '#A6A39D', // faint / structural rules
    ink100: '#E8E7E3', // hairlines
    line: '#E8E7E3',
    accent: '#1B3FA0', // legacy Corpus accent blue — brand hue restored
    buyer: '#2F6B43',
    seller: '#9A3326',
  }),

  // Legacy Corpus skin uses rounded 10-13px cards, not the previous
  // Mergertrace direction's forced sharp corners.
  radius: Object.freeze({ none: '0px', sm: '6px', md: '10px', lg: '13px', pill: '999px' }),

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
