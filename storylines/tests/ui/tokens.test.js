// WP-V5-017 (step 15) — token-module snapshot + CSS parity.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { TOKENS, color, typeStyle } = require('../../components/chrome/tokens');

test('tokens: fixed snapshot of the token set (Corpus-parity direction, 2026-07-25 reversal)', () => {
  assert.equal(TOKENS.meta.direction, 'corpus-parity');
  assert.deepEqual(TOKENS.font, {
    serif: "'Tinos', Georgia, 'Times New Roman', serif",
    sans: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
    mono: "'IBM Plex Mono', ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace",
  });
  assert.deepEqual(TOKENS.color, {
    paper: '#FAFAF9',
    ink900: '#1A1A18',
    ink700: '#44423E',
    ink500: '#6D6B66',
    ink300: '#A6A39D',
    ink100: '#E8E7E3',
    line: '#E8E7E3',
    accent: '#1B3FA0',
    buyer: '#2F6B43',
    seller: '#9A3326',
  });
  // Rounded corners restored to match the legacy Corpus skin.
  assert.deepEqual(TOKENS.radius, { none: '0px', sm: '6px', md: '10px', lg: '13px', pill: '999px' });
  assert.deepEqual(TOKENS.space, [0, 4, 8, 12, 16, 24, 32, 48, 64]);
  assert.equal(TOKENS.layout.headerHeight, '64px');
});

test('tokens: object is frozen at every level that matters', () => {
  assert.equal(Object.isFrozen(TOKENS), true);
  assert.equal(Object.isFrozen(TOKENS.color), true);
  assert.equal(Object.isFrozen(TOKENS.font), true);
  assert.equal(Object.isFrozen(TOKENS.type), true);
  // Reflect.set on a frozen object returns false rather than throwing —
  // exercise it that way so the test doesn't require a TS-unfriendly direct
  // assignment to a statically-known-readonly property.
  assert.equal(Reflect.set(TOKENS.color, 'paper', '#000000'), false);
  assert.equal(TOKENS.color.paper, '#FAFAF9');
});

test('color(): resolves known tokens, throws on typos', () => {
  assert.equal(color('ink900'), '#1A1A18');
  assert.throws(() => color('ink-900'), /unknown color/);
});

test('typeStyle(): resolves a named type role to a concrete style object', () => {
  const style = typeStyle('metaLabel');
  assert.equal(style.fontFamily, TOKENS.font.sans);
  assert.equal(style.fontWeight, 700);
  assert.equal(style.fontSize, '9px');
  assert.equal(style.letterSpacing, '0.14em');
  assert.equal(style.textTransform, 'uppercase');
  assert.throws(() => typeStyle('nope'), /unknown type role/);
});

test('tokens.js and styles/tokens.css stay in parity', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'tokens.css'), 'utf8');
  for (const hex of Object.values(TOKENS.color)) {
    assert.ok(
      css.toLowerCase().includes(hex.toLowerCase()),
      `styles/tokens.css is missing color ${hex} present in components/chrome/tokens.js`
    );
  }
  assert.ok(css.includes(TOKENS.layout.headerHeight), 'styles/tokens.css is missing --mtx-header-height parity');
  // 2026-07-25 reversal: rounded corners restored to match the legacy
  // Corpus skin — tokens.css must carry the --mtx-radius-* scale, not force
  // border-radius: 0 everywhere.
  assert.ok(css.includes(TOKENS.radius.md), 'styles/tokens.css is missing the --mtx-radius-md parity value');
  assert.ok(!/border-radius:\s*0\s*!important/.test(css), 'styles/tokens.css must not force sharp corners anymore');
});

// The font faces and binaries are the host application's (repository root).
test('styles/mtx-fonts.css self-hosts all three type families, no Google Fonts @import', () => {
  const raw = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'styles', 'mtx-fonts.css'), 'utf8');
  // Strip comments before checking for a live @import rule / remote URL — the
  // file's own header comment explains the ban in prose, which would
  // otherwise false-positive a naive substring check.
  const css = raw.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/@import/.test(css), 'mtx-fonts.css must not @import (Google Fonts caused a render-blocking hang)');
  assert.ok(!/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(css), 'mtx-fonts.css must be fully self-hosted');
  for (const family of ['Tinos', 'Inter', 'IBM Plex Mono']) {
    assert.ok(raw.includes(family), `mtx-fonts.css missing @font-face for ${family}`);
  }
});

test('font binaries referenced by mtx-fonts.css exist under public/fonts', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'styles', 'mtx-fonts.css'), 'utf8');
  const files = [...css.matchAll(/url\('\/fonts\/([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(files.length > 0);
  for (const f of new Set(files)) {
    const p = path.join(__dirname, '..', '..', '..', 'public', 'fonts', f);
    assert.ok(fs.existsSync(p), `missing font binary ${p}`);
    assert.ok(fs.statSync(p).size > 0, `font binary ${p} is empty`);
  }
});
