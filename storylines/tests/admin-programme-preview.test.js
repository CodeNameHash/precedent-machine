const test = require('node:test');
const assert = require('node:assert/strict');

const { buildProgrammePageProps } = require('../lib/admin/programme-page-props');
const {
  getProgrammeServerSideProps,
  getProgrammeViewCapabilities
} = require('../lib/admin/programme-server-props');

test('Vercel preview serves the programme as a read-only page', async () => {
  const result = await getProgrammeServerSideProps(process.cwd(), {
    NODE_ENV: 'production',
    VERCEL_ENV: 'preview'
  });

  assert.ok(result.props);
  assert.equal(result.props.viewMode, 'preview_read_only');
  assert.equal(result.props.savedProposal, null);
  assert.equal(result.props.savedProposalStale, false);
  assert.equal(result.props.savedProposalDigest, null);
  assert.equal(Object.prototype.hasOwnProperty.call(result.props, 'features'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result.props, 'briefs'), false);
  assert.deepEqual(getProgrammeViewCapabilities(result.props.viewMode), {
    readOnly: true,
    canSaveProposal: false,
    canEditProposal: false,
    canLoadBriefs: false,
    canLoadFeatures: false,
    canCopyAgentPrompt: false,
    canDownloadRoadmap: true
  });
});

test('production keeps the programme page unavailable', async () => {
  const result = await getProgrammeServerSideProps(process.cwd(), {
    NODE_ENV: 'production',
    VERCEL_ENV: 'production'
  });

  assert.deepEqual(result, { notFound: true });
});

test('local development keeps the existing editor capabilities and proposal state', async () => {
  const expected = await buildProgrammePageProps(process.cwd());
  const result = await getProgrammeServerSideProps(process.cwd(), {
    NODE_ENV: 'development'
  });

  assert.equal(result.props.viewMode, 'local_editor');
  assert.deepEqual(result.props.savedProposal, expected.savedProposal);
  assert.equal(result.props.savedProposalStale, expected.savedProposalStale);
  assert.equal(result.props.savedProposalDigest, expected.savedProposalDigest);
  assert.deepEqual(getProgrammeViewCapabilities(result.props.viewMode), {
    readOnly: false,
    canSaveProposal: true,
    canEditProposal: true,
    canLoadBriefs: true,
    canLoadFeatures: true,
    canCopyAgentPrompt: true,
    canDownloadRoadmap: true
  });
});

test('Vercel traces the files needed by the programme preview only for that route', () => {
  const config = { experimental: { outputFileTracingIncludes: require('../next-file-tracing').includes } };
  const includes = config.experimental?.outputFileTracingIncludes;

  assert.deepEqual(includes['/storylines/admin/programme'], [
    'docs/core/ROADMAP.json',
    'docs/core/FEATURES.json',
    'docs/workstreams/**',
    'docs/reports/programme-change-proposal.json',
    'docs/reports/w9-tranche-plan.json',
    'docs/reports/w9-completion-evidence.json',
    'docs/reports/w9-tranches/**',
    'docs/reports/w13-tranche-plan.json',
    'docs/reports/w13-completion-evidence.json',
    'docs/reports/w13-tranches/**'
  ]);
  // No rule shared by several routes may carry the programme registers.
  for (const [route, files] of Object.entries(includes)) {
    if (route === '/storylines/admin/programme') continue;
    assert.equal(files.includes('docs/core/ROADMAP.json'), false, route);
  }
});
