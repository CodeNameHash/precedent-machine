const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeHtml } = require('../lib/normalize');
const { locateSections, enumerateSections } = require('../lib/locate-sections');

function locate(fixtureName, formType) {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures', fixtureName), 'utf8');
  const { text, headings } = normalizeHtml(html);
  const { section_map } = locateSections(text, formType, headings);
  return { text, section_map };
}

function sectionText(text, span) {
  return text.slice(span[0], span[1]);
}

test('DEFM14A modern: locates all eight sections, TOC entries skipped', () => {
  const { text, section_map } = locate('defm14a-modern.html', 'DEFM14A');
  for (const name of [
    'background',
    'reasons_for_the_merger',
    'recommendation_of_the_board',
    'opinion_of_financial_advisor',
    'prospective_financial_information',
    'interests_of_directors_and_officers',
    'regulatory_approvals',
    'litigation_related_to_the_merger',
  ]) {
    assert.ok(Array.isArray(section_map[name]), `missing ${name}`);
  }
  // TOC-vs-body: the chosen background must contain body prose, not the TOC line.
  const bg = sectionText(text, section_map.background);
  assert.ok(bg.includes('On January 14, 2025'), 'background span must cover the body section');
  assert.ok(section_map.background[0] > text.indexOf('TABLE OF CONTENTS'), 'must not pick the TOC occurrence');
  assert.strictEqual(section_map._meta.human_review, false);
});

test('DEFM14A modern: repeated fairness opinions get suffixed keys in document order', () => {
  const { text, section_map } = locate('defm14a-modern.html', 'DEFM14A');
  assert.ok(Array.isArray(section_map.opinion_of_financial_advisor));
  assert.ok(Array.isArray(section_map.opinion_of_financial_advisor_2));
  assert.ok(section_map.opinion_of_financial_advisor[0] < section_map.opinion_of_financial_advisor_2[0]);
  assert.ok(sectionText(text, section_map.opinion_of_financial_advisor).includes('rendered its oral opinion'));
});

test('DEFM14A old plain HTML (2014-2018): background located from <b> ALL-CAPS headings', () => {
  const { text, section_map } = locate('defm14a-old.html', 'DEFM14A');
  assert.ok(Array.isArray(section_map.background), 'background must be located in old-style HTML');
  const bg = sectionText(text, section_map.background);
  assert.ok(bg.includes('On September 8, 2014'));
  assert.ok(Array.isArray(section_map.opinion_of_financial_advisor));
  // Background ends where the next real section (recommendation) begins.
  assert.ok(section_map.background[1] <= section_map.recommendation_of_the_board[0]);
});

test('DEFM14C (information statement / majority consent path): background located', () => {
  const { text, section_map } = locate('defm14c.html', 'DEFM14C');
  assert.ok(Array.isArray(section_map.background), 'DEFM14C background is an MVP gate');
  const bg = sectionText(text, section_map.background);
  assert.ok(bg.includes('On March 5, 2024'));
  // Combined heading maps to reasons too.
  assert.ok(Array.isArray(section_map.reasons_for_the_merger));
  assert.strictEqual(section_map._meta.path, 'proxy');
});

test('S-4/A (stock-for-stock path): background located under The Merger super-section', () => {
  const { text, section_map } = locate('s4.html', 'S-4/A');
  assert.ok(Array.isArray(section_map.background), 'S-4 background is an MVP gate');
  const bg = sectionText(text, section_map.background);
  assert.ok(bg.includes('On December 21, 2025'));
  assert.ok(section_map.background[0] > text.indexOf('TABLE OF CONTENTS'));
  assert.strictEqual(section_map._meta.path, 's4');
  assert.ok(Array.isArray(section_map.reasons_for_the_merger));
});

test('SC 14D9: background found via Item 4 nesting', () => {
  const { text, section_map } = locate('sc14d9.html', 'SC 14D9');
  assert.ok(Array.isArray(section_map.background));
  const bg = sectionText(text, section_map.background);
  assert.ok(bg.includes('On June 10, 2024'));
  assert.strictEqual(section_map._meta.path, 'sc14d9');
});

test('DFAN14A (opposition): loose background located, human_review always set', () => {
  const { section_map } = locate('dfan14a.html', 'DFAN14A');
  assert.ok(Array.isArray(section_map.background), 'opposition materials must locate loosely');
  assert.strictEqual(section_map._meta.human_review, true);
  assert.strictEqual(section_map._meta.path, 'opposition');
});

test('PREM14A is flagged preliminary in _meta', () => {
  const { section_map } = locate('defm14a-modern.html', 'PREM14A');
  assert.strictEqual(section_map._meta.preliminary, true);
  assert.ok(Array.isArray(section_map.background));
});

test('misses are reported, never silently dropped', () => {
  const { text, headings } = normalizeHtml('<div style="font-weight:bold">Unrelated Heading</div><p>No known sections appear in this tiny document at all.</p>');
  const { section_map, misses } = locateSections(text, 'DEFM14A', headings);
  assert.ok(misses.includes('background'));
  assert.deepStrictEqual(section_map._meta.misses, misses);
});

test('enumerateSections lists spans in document order with base names and indexes', () => {
  const { section_map } = locate('defm14a-modern.html', 'DEFM14A');
  const sections = enumerateSections(section_map);
  assert.ok(sections.length >= 8);
  for (let i = 1; i < sections.length; i += 1) {
    assert.ok(sections[i].char_start >= sections[i - 1].char_start);
  }
  const opinions = sections.filter((s) => s.name === 'opinion_of_financial_advisor');
  assert.deepStrictEqual(opinions.map((o) => o.index), [1, 2]);
  assert.ok(sections.every((s) => !s.key.startsWith('_')));
});

test('SC 14D9: italic lettered Item 4 sub-items are located and end at their next sibling', () => {
  const body = (s) => `<p>${s} ${'The Board and its advisors considered the matter at length. '.repeat(8)}</p>`;
  const html = '<p style="font-weight:bold">Item 4. The Solicitation or Recommendation.</p>' + body('Recommendation.')
    + '<p><i>a. Background of the Offer and the Merger </i></p>' + body('Background.')
    + '<p><i>b. Reasons for Recommendation </i></p>' + body('Reasons.')
    + '<p><i>c. Certain Financial Projections </i></p>' + body('Projections.')
    + '<p><i>d. Opinion of Centerview Partners LLC </i></p>' + body('Centerview.')
    + '<p><i>e. Opinion of Jefferies LLC </i></p>' + body('Jefferies.')
    + '<p><i>f. Intent to Tender </i></p>' + body('Intent.')
    + '<p style="font-weight:bold">Item 5. Persons/Assets Retained.</p>' + body('Retained.');
  const { text, headings } = normalizeHtml(html);
  const { section_map, misses } = locateSections(text, 'SC 14D9', headings);
  assert.deepStrictEqual(misses, []);
  assert.match(sectionText(text, section_map.background), /^<h_synth level=5>a\. Background/);
  assert.match(sectionText(text, section_map.reasons_for_the_merger), /^<h_synth level=5>b\. Reasons/);
  assert.match(sectionText(text, section_map.prospective_financial_information), /^<h_synth level=5>c\. Certain/);
  assert.match(sectionText(text, section_map.opinion_of_financial_advisor), /Centerview/);
  const jefferies = sectionText(text, section_map.opinion_of_financial_advisor_2);
  assert.match(jefferies, /Jefferies\./);
  assert.doesNotMatch(jefferies, /Intent to Tender/);
});
