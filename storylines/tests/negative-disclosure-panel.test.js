'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { NegativeDisclosurePanel } = require('../components/storylines/NegativeDisclosurePanel');
const statement = 'No exclusivity arrangement is disclosed in the examined Background section.';
const render = props => renderToStaticMarkup(React.createElement(NegativeDisclosurePanel, props));

test('proposed negative finding has clear scope and no additional confirmation button', () => {
  const html = render({ status: 'HUMAN_CONFIRMATION_REQUIRED', examinedPassageCount: 121,
    sourceLabel: 'SecureWorks saved proxy', onStart() {}, onReadSource() {} });
  assert.ok(html.includes(statement));
  assert.ok(html.includes('machine-proposed'));
  assert.ok(html.includes('existing Publish reviewed version action'));
  assert.ok(html.includes('No separate confirmation step'));
  assert.ok(html.includes('Passages examined'));
  assert.ok(html.includes('121'));
  assert.match(html, /<details><summary>Source and limits<\/summary>/);
  assert.equal(html.includes('<details open'), false);
  assert.equal((html.match(/<button/g) || []).length, 1);
  assert.ok(html.includes('Read examined source'));
});

test('pending, unclear and failed examinations never display a negative finding', () => {
  for (const status of ['NOT_RUN', 'QUEUED', 'RUNNING', 'PAUSED', 'FAILED',
    'RECOVERY_REQUIRED', 'UNAVAILABLE', 'DISCLOSED', 'AMBIGUOUS', 'AUTO_CHECKED', undefined]) {
    const html = render({ status, onStart() {} });
    assert.equal(html.includes(statement), false, status);
    assert.equal(html.includes('This finding is included in the reviewed version'), false, status);
    assert.equal((html.match(/<button/g) || []).length,
      ['NOT_RUN', 'FAILED'].includes(status) ? 1 : 0, status);
  }
});

test('source content is escaped and never loaded merely by rendering the panel', () => {
  let calls = 0;
  const html = render({ status: 'DISCLOSED', sourceLabel: '<script>private</script>',
    examinedPassageCount: -1, onReadSource() { calls++; } });
  assert.equal(calls, 0);
  assert.equal(html.includes('<script>'), false);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.equal(html.includes('Passages examined'), false);
  assert.ok(html.includes('does not cover the whole filing or later filings'));
});

test('only the reviewed status reports publication and busy actions are disabled', () => {
  const published = render({ status: 'PUBLISHED' });
  assert.ok(published.includes(statement));
  assert.ok(published.includes('included in the reviewed version'));
  assert.equal(published.includes('<button'), false);
  const busy = render({ status: 'NOT_RUN', busy: true, onStart() {} });
  assert.match(busy, /<button[^>]*disabled/);
});

test('failed examination offers the same bounded action as an explicit retry', () => {
  const ready = render({ status: 'FAILED', onStart() {} });
  assert.ok(ready.includes('Retry examination'));
  assert.equal(ready.includes('Examine Background section'), false);
  const busy = render({ status: 'FAILED', busy: true, onStart() {} });
  assert.ok(busy.includes('Retrying examination...'));
  assert.match(busy, /<button[^>]*disabled/);
});
