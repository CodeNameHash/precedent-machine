const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const source = fs.readFileSync('pages/admin/programme.js', 'utf8');

test('admin programme keeps external rows hidden and surfaces generated summaries on internal tasks', () => {
  assert.match(source, /function getVisibleWorkstreams\(roadmap\)\s*{\s*return roadmap\.workstreams\.filter\(\(workstream\) => !isExternalWorkstream\(workstream\)\);\s*}/);
  assert.match(source, /Generated work:/);
  assert.match(source, /External block:/);
});

test('admin programme makes group status derived and read-only', () => {
  assert.match(source, /const isDerivedGroup = hasChildren\(workstream\);/);
  assert.match(source, /ReadOnlyField label="Derived status"/);
  assert.doesNotMatch(source, /Critical path:/);
  assert.match(source, /Build chain:/);
});

test('admin programme shows separate child start and close blockers plus approval path', () => {
  assert.match(source, /Start after: \{\(child\.start_after \|\| \[\]\)\.join\(', '\) \|\| 'None'\}/);
  assert.match(source, /Close blockers: \{\[\.\.\.\(child\.completion_requires \|\| \[\]\), \.\.\.\(child\.decision_requires \|\| \[\]\)\]\.join\(', '\) \|\| 'None'\}/);
  assert.match(source, /Decision requires/);
  assert.match(source, /Blocking child chain:/);
  assert.match(source, /Approval:/);
  assert.match(source, /Stage: \{derived\.stageLabel\}/);
});

test('admin programme maps decision task blocks and suppresses duplicate group blocker text', () => {
  assert.match(source, /function getDecisionTaskBlocks\(decision, roadmap, approvalFlowsByWorkstream\)/);
  assert.match(source, /Task blocks/);
  assert.match(source, /Milestone blocks/);
  assert.match(source, /!derived\.blockingChildLabel && derived\.blocker/);
});

test('admin programme treats every unapproved decision state as a milestone blocker', () => {
  assert.match(source, /\.filter\(\(decision\) => decision\.status !== 'approved'\)/);
  assert.match(source, /return decision && decision\.status !== 'approved';/);
});

test('admin programme distinguishes local save from download export and keeps canonical roadmap unchanged', () => {
  assert.match(source, /async function saveProposal\(\)/);
  assert.match(source, /fetch\('\/api\/admin\/programme-proposal'/);
  assert.match(source, /fetch\(`\/api\/admin\/programme-brief\?id=\$\{encodeURIComponent\(briefId\)\}`\)/);
  assert.match(source, /fetch\('\/api\/admin\/programme-features'/);
  assert.match(source, /Download export/);
  assert.match(source, /Canonical roadmap remains unchanged until agent review/);
  assert.match(source, /buildProgrammePageProps\(process\.cwd\(\)\)/);
});

test('admin programme flow view renders milestone section headers inside gate cells for stacked narrow layouts', () => {
  assert.match(source, /className=\{`\$\{styles\.flowCell\} \$\{styles\.gateCell\} \$\{tasks\.length \? '' : styles\.emptyGateCell\}`\}/);
  assert.match(source, /<div className=\{styles\.gateCellHeader\}>/);
  assert.match(source, /<strong>\{milestone\.name\}<\/strong>/);
});

test('admin programme stylesheet switches flow grid to stacked sections at narrow widths', () => {
  const css = fs.readFileSync('pages/admin/programme.module.css', 'utf8');
  assert.match(css, /@media \(max-width: 900px\)[\s\S]*?\.flowGrid \{[\s\S]*?display: block;/);
  assert.match(css, /@media \(max-width: 900px\)[\s\S]*?\.gateCellHeader \{[\s\S]*?display: grid;/);
  assert.match(css, /@media \(max-width: 900px\)[\s\S]*?\.emptyGateCell \{[\s\S]*?display: none;/);
});

test('admin programme revalidates feature and brief lazy loads before sensitive actions', () => {
  assert.match(source, /if \(view === 'features'\) loadFeatures\(\);/);
  assert.match(source, /const brief = await loadBrief\(briefId, \{ force: true \}\);/);
  assert.match(source, /setLoadedBriefDigests\(/);
  assert.match(source, /setLoadedFeaturesDigest\(/);
  assert.match(source, /const loadBrief = useCallback\(async \(briefId, \{ force = false \} = \{\}\) =>/);
  assert.match(source, /const loadFeatures = useCallback\(async \(\) =>/);
  assert.match(source, /useEffect\(\(\) => {\s*if \(selectedChildId\) loadBrief\(selectedChildId\);\s*}, \[selectedChildId, loadBrief\]\);/);
  assert.match(source, /useEffect\(\(\) => {\s*if \(view === 'features'\) loadFeatures\(\);\s*}, \[view, loadFeatures\]\);/);
});

test('admin programme uses SSR generated summaries directly in derived workstream truth', () => {
  assert.match(source, /export default function ProgrammeAdmin\(\{ roadmap: suppliedRoadmap, featureSummary, approvalFlowsByWorkstream, briefOverviewById, generated_summaries,/);
  assert.match(source, /deriveWorkstreamMeta\(roadmap, generated_summaries \|\| \{\}, approvalFlowsByWorkstream\)/);
});

test('feature register all count prefers fresh lazy-loaded total when available', () => {
  assert.match(source, /const loadedFeatureTotal = loadedFeatures\.length \|\| featureSummary\?\.total \|\| 0;/);
  assert.match(source, /value === 'all' \? `All \$\{loadedFeatureTotal \+ newIdeas\.length\}`/);
});
