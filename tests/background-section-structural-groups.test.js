const test = require('node:test');
const assert = require('node:assert/strict');

const { buildBackgroundSection, createStructuralRangeProjector }
  = require('../lib/storylines/background-section-source');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createBackgroundSourceFixture, defaultHtml }
  = require('./helpers/background-section-structure-fixture');
const recorded = require('./fixtures/phase2-recorded-metsera-list-audit-window.json');

function projectorFor(fixture) {
  return createStructuralRangeProjector({ document: fixture.document,
    canonicalBytes: fixture.canonicalBytes, rawBytes: fixture.rawBytes });
}

function structuralProjection(fixture) {
  const legacy = buildBackgroundSection(fixture);
  const projected = projectorFor(fixture).projectExactRangeWithStructuralGroups({
    startByte: legacy.ordered_section.start_byte,
    endByte: legacy.ordered_section.end_byte
  });
  return { legacy, projected };
}

function recordedSeptember8Html() {
  const sourceText = sequenceIndex => recorded.source_units
    .find(unit => unit.sequence_index === sequenceIndex).text;
  const lead = sourceText(45);
  const pfizer = sourceText(47);
  const party1 = sourceText(49);
  const row = text => `<table><tr><td width="5%">&nbsp;</td><td width="3%">&#149;</td><td width="1%">&nbsp;</td><td><p>${text}</p></td></tr></table>`;
  return defaultHtml().replace('<p>On 3 September, Café Alpha made an initial approach.</p>',
    `<p>${lead}</p>${row(pfizer)}${row(party1)}<p>On 3 September, Café Alpha made an initial approach.</p>`);
}

test('opt-in groups join each recorded marker to its proposal but keep bidders separate', async () => {
  const fixture = await createBackgroundSourceFixture({ html: recordedSeptember8Html() });
  const { legacy, projected } = structuralProjection(fixture);
  assert.equal(Object.hasOwn(legacy, 'structuralGroups'), false);
  assert.equal(legacy.source_units.some(unit => Object.hasOwn(unit, 'structural_group_ref')), false);
  const rowGroups = projected.structuralGroups.filter(group => group.group_kind === 'TABLE_ROW');
  assert.equal(rowGroups.length, 2);
  for (const group of rowGroups) {
    assert.equal(group.members.length, 2);
    assert.equal(projected.sourceUnits.find(unit =>
      unit.source_unit_id === group.members[0].source_unit_id).text, '•');
    assert.match(projected.sourceUnits.find(unit =>
      unit.source_unit_id === group.members[1].source_unit_id).text, / proposed /);
    assert.deepEqual(group.members.map(member => member.group_member_index), [0, 1]);
    assert.ok(group.members.every(member => member.group_member_count === 2));
  }
  assert.notEqual(rowGroups[0].structural_group_id, rowGroups[1].structural_group_id);
  assert.match(projected.sourceUnits.find(unit =>
    unit.source_unit_id === rowGroups[0].members[1].source_unit_id).text, /^Pfizer proposed/);
  assert.match(projected.sourceUnits.find(unit =>
    unit.source_unit_id === rowGroups[1].members[1].source_unit_id).text, /^Party 1 proposed/);
  assert.deepEqual(projected.sourceUnits, legacy.source_units);
});

test('one split paragraph remains one complete structural group', async () => {
  const longParagraph = `A long disclosed passage ${'word '.repeat(4300)}`.trim();
  const fixture = await createBackgroundSourceFixture({
    html: defaultHtml().replace('The board met and discussed several paths.', longParagraph)
  });
  const { legacy, projected } = structuralProjection(fixture);
  const fragments = legacy.source_units.filter(unit => unit.text.includes('A long disclosed passage')
    || unit.text.startsWith('word '));
  const group = projected.structuralGroups.find(candidate => candidate.members
    .some(member => member.source_unit_id === fragments[0].source_unit_id));
  assert.deepEqual(group.members.map(member => member.source_unit_id),
    fragments.map(unit => unit.source_unit_id));
  assert.deepEqual(group.members.map(member => member.paragraph_fragment_index),
    fragments.map((unused, index) => index));
  assert.ok(group.members.every(member => member.paragraph_fragment_count === fragments.length));
  assert.deepEqual(projected.sourceUnits.map(unit => unit.source_unit_id),
    legacy.source_units.map(unit => unit.source_unit_id));
  assert.ok(projected.sourceUnits.every(unit => unit.text_sha256 === sha256(Buffer.from(unit.text))));
});

test('nearest nested reading group is deterministic', async () => {
  const html = defaultHtml().replace('The board met and discussed several paths.',
    '<ul><li><p>Outer list text.</p><table><tr><td>•</td><td><p>Nested table text.</p></td></tr></table></li></ul>');
  const fixture = await createBackgroundSourceFixture({ html });
  const { projected } = structuralProjection(fixture);
  const nestedUnit = projected.sourceUnits.find(unit => unit.text === 'Nested table text.');
  const nested = projected.structuralGroups.find(group => group.members
    .some(member => member.source_unit_id === nestedUnit.source_unit_id));
  assert.equal(nested.group_kind, 'TABLE_ROW');
  const outerUnit = projected.sourceUnits.find(unit => unit.text === 'Outer list text.');
  const outer = projected.structuralGroups.find(group => group.members
    .some(member => member.source_unit_id === outerUnit.source_unit_id));
  assert.equal(outer.group_kind, 'LIST_ITEM');
  assert.notEqual(nested.structural_group_id, outer.structural_group_id);
});

test('noncontiguous nested membership and partial row selection fail closed', async () => {
  const nestedHtml = defaultHtml().replace('The board met and discussed several paths.',
    '<ul><li><p>Outer start.</p><table><tr><td>•</td><td><p>Inner row.</p></td></tr></table><p>Outer end.</p></li></ul>');
  const nestedFixture = await createBackgroundSourceFixture({ html: nestedHtml });
  assert.throws(() => structuralProjection(nestedFixture),
    /BACKGROUND_STRUCTURAL_GROUP_NONCONTIGUOUS/);

  const fixture = await createBackgroundSourceFixture({ html: recordedSeptember8Html() });
  const legacy = buildBackgroundSection(fixture);
  const proposal = legacy.source_units.find(unit => unit.text.startsWith('Pfizer proposed'));
  assert.throws(() => projectorFor(fixture).projectExactRangeWithStructuralGroups({
    startByte: legacy.ordered_section.start_byte, endByte: proposal.start_byte
  }), /BACKGROUND_STRUCTURAL_GROUP_PARTIAL_SELECTION/);
});

test('opt-in grouping refuses implicitly closed list and table ancestry', async () => {
  const malformed = recordedSeptember8Html().replace('</td></tr></table>', '</td></table>');
  const fixture = await createBackgroundSourceFixture({ html: malformed });
  const legacy = buildBackgroundSection(fixture);
  assert.ok(legacy.source_units.some(unit => unit.text.startsWith('Pfizer proposed')));
  assert.throws(() => projectorFor(fixture).projectExactRangeWithStructuralGroups({
    startByte: legacy.ordered_section.start_byte, endByte: legacy.ordered_section.end_byte
  }), /BACKGROUND_STRUCTURAL_GROUP_ANCESTRY_INCOMPLETE/);

  const outside = defaultHtml().replace('<p><b><a href="#background">',
    '<table><tr><td>Outside selected range</td></table><p><b><a href="#background">');
  const outsideFixture = await createBackgroundSourceFixture({ html: outside });
  assert.doesNotThrow(() => structuralProjection(outsideFixture));
});

test('opt-in grouping refuses a row with implicitly closed table cells', async () => {
  const malformed = defaultHtml().replace('The board met and discussed several paths.',
    '<table><tr><td>Marker<td><p>Proposal.</p></tr></table>');
  const fixture = await createBackgroundSourceFixture({ html: malformed });
  const legacy = buildBackgroundSection(fixture);
  assert.ok(legacy.source_units.some(unit => unit.text === 'Proposal.'));
  assert.throws(() => projectorFor(fixture).projectExactRangeWithStructuralGroups({
    startByte: legacy.ordered_section.start_byte, endByte: legacy.ordered_section.end_byte
  }), /BACKGROUND_STRUCTURAL_GROUP_ANCESTRY_INCOMPLETE/);
});

test('ungrouped filing metadata outside the selected range does not poison grouping', async () => {
  const html = `<DOCUMENT>\n<TYPE>DEFM14A\n${defaultHtml()}\n</DOCUMENT>`;
  const fixture = await createBackgroundSourceFixture({ html });
  assert.doesNotThrow(() => structuralProjection(fixture));
});
