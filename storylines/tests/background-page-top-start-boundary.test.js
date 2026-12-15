const test = require('node:test');
const assert = require('node:assert/strict');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

test('page-top Background does not absorb a normal-margin anchored peer and its reasons', async () => {
  const fixture = await createBackgroundSourceFixture({ html: `<html><body>
<hr><h5><a href="#toc">Table of Contents</a></h5>
<p style="margin-top:0pt;margin-bottom:0pt;font-size:10pt;font-family:Times New Roman"><b><a name="background"></a>Background of the Transaction</b></p>
<p>The parties negotiated and signed.</p>
<p style="margin-top:18pt;margin-bottom:0pt;font-size:10pt;font-family:Times New Roman"><b><a name="reasons"></a>Recommendation of the Board; Reasons for the Transaction</b></p>
<p>Separate reasons must stay outside Background.</p>
<p style="margin-top:0pt;margin-bottom:0pt;font-size:10pt;font-family:Times New Roman"><b>Management</b></p>
</body></html>` });
  const result = buildBackgroundSection(fixture);
  const text = fixture.canonicalBytes.subarray(result.ordered_section.start_byte, result.ordered_section.end_byte).toString();
  assert.match(text, /negotiated and signed/);
  assert.doesNotMatch(text, /Recommendation of the Board|Separate reasons/);
  assert.equal(result.ordered_section.structural_provenance.locator_version, 'background-section-structure/1.5.0');
  for (const locatorVersion of ['background-section-structure/1.0.0', 'background-section-structure/1.4.0']) {
    const historical = buildBackgroundSection({ ...fixture, locatorVersion });
    assert.match(historical.source_units.map(unit => unit.text).join('\n'), /Separate reasons/);
    assert.equal(historical.ordered_section.structural_provenance.locator_version, 'background-section-structure/1.0.0');
  }
  assert.throws(() => buildBackgroundSection({ ...fixture, locatorVersion: 'background-section-structure/99.0.0' }), /LOCATOR_VERSION_UNSUPPORTED/);
});

test('reverse page-top allowance still requires anchors, contents proof and identical other styles', async () => {
  for (const variant of ['no-contents', 'no-start-anchor', 'no-end-anchor', 'different-style', 'different-container']) {
    const fixture = await createBackgroundSourceFixture({ html: `<html><body>
${variant === 'no-contents' ? '<p>Table of Contents</p>' : '<h5><a href="#toc">Table of Contents</a></h5>'}
<p style="margin-top:0pt;margin-bottom:0pt"><b>${variant === 'no-start-anchor' ? '' : '<a name="background"></a>'}Background of the Transaction</b></p>
<p>The negotiations began.</p>
${variant === 'different-container' ? '<div class="inset">' : ''}
<p style="margin-top:18pt;margin-bottom:0pt${variant === 'different-style' ? ';margin-left:4%' : ''}"><b>${variant === 'no-end-anchor' ? '' : '<a name="internal"></a>'}Internal discussion</b></p>
${variant === 'different-container' ? '</div>' : ''}
<p>The negotiations continued.</p>
<p style="margin-top:0pt;margin-bottom:0pt"><b><a name="end"></a>Final boundary</b></p>
</body></html>` });
    if (variant === 'no-start-anchor') {
      assert.throws(() => buildBackgroundSection(fixture), /BACKGROUND_SECTION_STRUCTURE_MISSING/);
      continue;
    }
    const result = buildBackgroundSection(fixture);
    const text = fixture.canonicalBytes.subarray(result.ordered_section.start_byte, result.ordered_section.end_byte).toString();
    assert.match(text, /negotiations continued/, variant);
  }
});
