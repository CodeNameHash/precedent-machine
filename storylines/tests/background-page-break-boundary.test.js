const test = require('node:test');
const assert = require('node:assert/strict');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

test('Background ends at anchored peer heading with page-top margin reset', async () => {
  const fixture = await createBackgroundSourceFixture({ html: `<html><body>
<p style="margin-top:12px;margin-bottom:0px"><b><a name="background"></a>Background of the Merger</b></p>
<p>The parties negotiated and signed.</p>
<hr><h5><a href="#toc">Table of Contents</a></h5>
<p style="margin-top:0px;margin-bottom:0px"><b><a name="reasons"></a>Reasons for the Merger and Recommendation of our Board of Directors</b></p>
<p>Separate reasons must stay outside Background.</p>
<p style="margin-top:12px;margin-bottom:0px"><b>Appraisal rights</b></p>
</body></html>` });
  const result = buildBackgroundSection(fixture);
  const text = fixture.canonicalBytes.subarray(result.ordered_section.start_byte, result.ordered_section.end_byte).toString();
  assert.doesNotMatch(text, /Separate reasons|Reasons for the Merger/);
  assert.match(text, /negotiated and signed/);
  const historical = buildBackgroundSection({ ...fixture, locatorVersion: 'background-section-structure/1.0.0' });
  assert.match(historical.source_units.map(unit => unit.text).join('\n'), /Separate reasons/);
  assert.equal(historical.ordered_section.structural_provenance.locator_version, 'background-section-structure/1.0.0');
  assert.deepEqual(buildBackgroundSection({ ...fixture, locatorVersion: 'background-section-structure/1.4.0' }), result);
});

test('other visual hierarchy changes do not become peer boundaries', async () => {
  for (const style of ['margin-top:6px;margin-bottom:0px', 'margin-top:0px;margin-bottom:0px;margin-left:4%']) {
    const fixture = await createBackgroundSourceFixture({ html: `<html><body>
<p style="margin-top:12px;margin-bottom:0px"><b><a name="background"></a>Background of the Merger</b></p>
<p>The negotiations began.</p>
<hr><h5><a href="#toc">Table of Contents</a></h5>
<p style="${style}"><b><a name="subsection"></a>Negotiations with another bidder</b></p>
<p>The negotiations continued.</p>
<p style="margin-top:12px;margin-bottom:0px"><b><a name="reasons"></a>Reasons for the Merger</b></p>
</body></html>` });
    const result = buildBackgroundSection(fixture);
    const text = fixture.canonicalBytes.subarray(result.ordered_section.start_byte, result.ordered_section.end_byte).toString();
    assert.match(text, /negotiations continued/);
    assert.doesNotMatch(text, /Reasons for the Merger/);
  }
});
