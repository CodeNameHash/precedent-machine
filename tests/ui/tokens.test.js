// WP-V5-017 (step 15) — token-module snapshot + CSS parity.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { TOKENS, color, typeStyle } = require('../../components/chrome/tokens');

test('tokens: fixed snapshot of the Mergertrace token set', () => {
  assert.equal(TOKENS.meta.direction, 'mergertrace');
  assert.deepEqual(TOKENS.font, {
    serif: "'Tinos', Georgia, 'Times New Roman', serif",
    sans: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
    mono: "'IBM Plex Mono', ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace",
  });
  assert.deepEqual(TOKENS.color, {
    paper: '#FFFFFF',
    ink900: '#1F1F1F',
    ink700: '#3D3D3B',
    ink500: '#6B6B6B',
    ink300: '#9A9A96',
    ink100: '#E0E0E0',
    line: '#E0E0E0',
    accent: '#1F1F1F',
    buyer: '#2F6B43',
    seller: '#9A3326',
  });
  // Sharp corners forced, no other radius token exists to accidentally round.
  assert.deepEqual(TOKENS.radius, { none: '0px' });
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
  assert.equal(TOKENS.color.paper, '#FFFFFF');
});

test('color(): resolves known tokens, throws on typos', () => {
  assert.equal(color('ink900'), '#1F1F1F');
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
  assert.ok(css.includes('border-radius: 0'), 'styles/tokens.css must force sharp corners');
});

test('styles/mtx-fonts.css self-hosts all three type families, no Google Fonts @import', () => {
  const raw = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'mtx-fonts.css'), 'utf8');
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
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'styles', 'mtx-fonts.css'), 'utf8');
  const files = [...css.matchAll(/url\('\/fonts\/([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(files.length > 0);
  for (const f of new Set(files)) {
    const p = path.join(__dirname, '..', '..', 'public', 'fonts', f);
    assert.ok(fs.existsSync(p), `missing font binary ${p}`);
    assert.ok(fs.statSync(p).size > 0, `font binary ${p} is empty`);
  }
});
