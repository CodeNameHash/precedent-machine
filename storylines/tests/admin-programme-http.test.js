const test = require('node:test');
const assert = require('node:assert/strict');
const { skipIfCi } = require('./helpers/ci-network-capable');

async function fetchHtml() {
  const response = await fetch('http://127.0.0.1:4174/admin/programme');
  assert.equal(response.status, 200);
  return response.text();
}

function visibleHtmlOnly(html) {
  const marker = '<script id="__NEXT_DATA__"';
  const index = html.indexOf(marker);
  return index === -1 ? html : html.slice(0, index);
}

test('admin programme renders derived blocker and timing language without external lanes', async (t) => {
  if (skipIfCi(t, 'admin programme smoke test')) return;
  const html = visibleHtmlOnly(await fetchHtml());
  assert.match(html, /Generated work:/);
  assert.match(html, /missing artefacts docs\/reports\/w9-tranche-plan\.json, docs\/reports\/w9-completion-evidence\.json, docs\/reports\/w9-tranches/i);
  assert.match(html, /W9[\s\S]*Generated work: missing artefacts docs\/reports\/w9-tranche-plan\.json, docs\/reports\/w9-completion-evidence\.json, docs\/reports\/w9-tranches/i);
  assert.match(html, /W13[\s\S]*Generated work: missing artefacts docs\/reports\/w13-tranche-plan\.json, docs\/reports\/w13-completion-evidence\.json, docs\/reports\/w13-tranches/i);
  assert.match(html, /Estimate:|Build chain:/);
  assert.match(html, /Build chain:/);
  assert.match(html, /Blocking child chain:/);
  assert.match(html, /DA-R1|DA-R50|DA-RP/);
  assert.doesNotMatch(html, /No generated-work contract\./);
  assert.doesNotMatch(html, /External block:/);
  assert.doesNotMatch(html, /Deal Terms producer/);
});

test('admin programme renders child blocker separation and stage labels', async (t) => {
  if (skipIfCi(t, 'admin programme smoke test')) return;
  const html = visibleHtmlOnly(await fetchHtml());
  assert.match(html, /class="[^"]*taskSummary[^"]*"/);
  assert.doesNotMatch(html, /Plain-English summary pending in ROADMAP|summary pending.*workstream/i);
  assert.match(html, /Stage:/);
  assert.match(html, /Internal proof|Public launch|After launch/);
  assert.match(html, /Blocking child chain:/);
  assert.match(html, /View in Decisions/);
});

test('admin programme renders post-launch stage labels and live roadmap descriptions', async (t) => {
  if (skipIfCi(t, 'admin programme smoke test')) return;
  const html = visibleHtmlOnly(await fetchHtml());
  assert.match(html, /Protects private enterprise documents before any drafting or review feature can use them\.[\s\S]*Stage:\s*(?:<!-- -->)?After launch/);
  assert.match(html, /Independently tests that private documents stay within the correct client account and do not leak into public data\.[\s\S]*Stage:\s*(?:<!-- -->)?After launch/);
  assert.match(html, /Drafts Background disclosure and reviews draft chronologies from private client material after public launch\.[\s\S]*Stage:\s*(?:<!-- -->)?After launch/);
  assert.doesNotMatch(html, /Summary pending\. This item covers W15P\./);
  assert.doesNotMatch(html, /Summary pending\. This item covers W15V\./);
  assert.doesNotMatch(html, /Summary pending\. This item covers W15\./);
});

test('admin programme renders decision task blocks and keeps external rows hidden', async (t) => {
  if (skipIfCi(t, 'admin programme smoke test')) return;
  const html = visibleHtmlOnly(await fetchHtml());
  assert.match(html, /View in Decisions/);
  assert.doesNotMatch(html, /Deal Terms producer/);
});

test('admin programme shows local save copy without implying canonical writes', async (t) => {
  if (skipIfCi(t, 'admin programme smoke test')) return;
  const html = visibleHtmlOnly(await fetchHtml());
  assert.match(html, /Save proposal|Save [0-9]+ proposed change/);
  assert.match(html, /Download export/);
  assert.match(html, /Local proposal only\./);
  assert.match(html, /Canonical roadmap remains unchanged until agent review|Saved local proposal restored from docs\/reports\/programme-change-proposal\.json\./);
});

test('admin programme renders milestone section headers for flow cards', async (t) => {
  if (skipIfCi(t, 'admin programme smoke test')) return;
  const html = visibleHtmlOnly(await fetchHtml());
  assert.match(html, /M0<\/span><strong>Foundation ready<\/strong>/);
  assert.match(html, /M3<\/span><strong>Public launch<\/strong>/);
});
