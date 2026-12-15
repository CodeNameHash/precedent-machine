// File-tracing rules for the process side's routes.
//
// The process side reads a great deal of committed data from disk at request
// time (server-data/, db/seeds/, docs/), by paths Next's tracer cannot follow.
// This module lists, per route, the files each serverless function must carry.
// The host's next.config.js is the only consumer: it prefixes every path with
// storylines/ and merges the result into its own tracing config.
//
// Paths here are relative to the process-side root (this directory). Route
// keys are the URLs the pages are mounted at in the host app.
'use strict';

const processSourceFiles = [
  'server-data/metsera-phase1c-process/local-source-bundle.json',
  'server-data/metsera-phase1c-process/analysis/phase1a-analysis.json',
  'server-data/metsera-phase1c-process/analysis/candidate-source-audit.json',
];
// The comparison package directory: the future comparison-package.json and
// the saved one-member readiness package (compiled-availability.json, its
// release collection and the inputs it is checked against).
const comparisonPackageFiles = ['server-data/ordinary-analysis-comparison/**'];
const inphiReaderFiles = [
  'server-data/inphi-reviewed-connected-private-20261028-v1/**',
  'server-data/inphi-compiled-reader-20261031/**',
  'server-data/inphi-compiled-reader-pin.json',
  'server-data/completed-reading-packages.json',
  'server-data/completed-readings/**',
  'server-data/secureworks-hosted/**',
];
const companySummaryFiles=[...inphiReaderFiles,'server-data/compiled-company-profiles.json',
  ...require('./lib/server/compiled-company-profiles').SOURCE_FILES];
const dealTermsFiles=['server-data/deal-terms-releases.json','server-data/corpus-published-imports.json','server-data/corpus-published/**',
  ...require('./lib/server/deal-terms-product').validateConfig(require('./server-data/deal-terms-releases.json')).releases
    .map(release=>`server-data/deal-terms-store/objects/${release.package_digest}/**`)];
const processSummaryFiles=[...inphiReaderFiles,'server-data/prepared-process-summaries/**',
  'lib/server/**','lib/storylines/**','server-data/*.json'];
const searchInputFiles=[...inphiReaderFiles,'server-data/prepared-search-inputs/**',
  'lib/**','server-data/*.json'];


// lib/server/phrasebook-data.js loads lib/query-nl at runtime via a
// dynamic (non-webpack) __non_webpack_require__ keyed off process.cwd(),
// so Next's automatic output file tracing never sees anything that module
// tree depends on. Two gaps confirmed live on Vercel, both fixed here:
//   1. registry.js reads db/seeds/vocab/*.json off disk (ENOENT on
//      /storylines: ".../var/task/db/seeds/vocab/action_types.json").
//   2. ir.js plain-`require()`s the sibling lib/query-ir/validate.js,
//      which — because the whole lib/query-nl tree loads outside
//      webpack's view — resolves as a REAL Node require against the
//      on-disk bundle instead of an inlined module (MODULE_NOT_FOUND:
//      "Cannot find module '../query-ir/validate'").
// Additive-only include, does not change any runtime path.
// Shipped with every Sale Process function.
//
// lib/root.js is the marker lib/root.js itself looks for to tell the host
// layout from the standalone one, so a function without it would resolve
// every path against the wrong directory.
//
// The rest are read from disk through the root resolver, which the tracer
// cannot evaluate (it could evaluate the literal process.cwd() joins these
// replaced): the natural-language query compiler that lib/server/
// phrasebook-data.js loads outside webpack, with the query IR and the seed
// vocabularies it reads, and the rule pack and drafting norms the older
// tools read.
const COMMON_FILES = [
  'lib/root.js',
  'lib/query-nl/**',
  'lib/query-ir/**',
  'db/seeds/vocab/**',
  'rules/**',
  'norms/**',
];
const EVERY_PROCESS_ROUTE = [
  '/storylines',
  '/storylines/**',
  '/api/storylines/**',
  '/api/cron/storylines-retry-pm-misses',
];

const excludes = [
  '.extract-runs/**',
  'tmp/**',
  '.env*',
  '*.tsbuildinfo',
];

const includes = {
      ...Object.fromEntries(EVERY_PROCESS_ROUTE.map((route) => [route, COMMON_FILES])),
      '/storylines/admin/programme': [
        'docs/core/ROADMAP.json',
        'docs/core/FEATURES.json',
        'docs/workstreams/**',
        'docs/reports/programme-change-proposal.json',
        'docs/reports/w9-tranche-plan.json',
        'docs/reports/w9-completion-evidence.json',
        'docs/reports/w9-tranches/**',
        'docs/reports/w13-tranche-plan.json',
        'docs/reports/w13-completion-evidence.json',
        'docs/reports/w13-tranches/**',
      ],
      '/storylines/admin/launch-plan': ['docs/core/PLAN.md'],
      '/storylines/admin/storyline-review': processSourceFiles,
      '/api/storylines/review': processSourceFiles,
      '/storylines/compare': comparisonPackageFiles,
      '/storylines/summary': ['server-data/saved-narrative/**'],
      '/storylines/deals/[dealId]': [...processSummaryFiles,...dealTermsFiles],
      '/storylines/deals': [...inphiReaderFiles,...dealTermsFiles],
      '/storylines/explore': [...searchInputFiles,...dealTermsFiles],
      '/storylines/companies': [...companySummaryFiles,...dealTermsFiles],
      '/storylines/companies/[companyId]': [...companySummaryFiles,...dealTermsFiles],
      '/storylines/terms': [...inphiReaderFiles,...dealTermsFiles],
      '/storylines/terms/[transactionId]': [...inphiReaderFiles,...dealTermsFiles],
      '/api/storylines/registered-combined-reading-demand': processSummaryFiles,
      '/api/storylines/registered-combined-reading-search': inphiReaderFiles,
      '/api/storylines/registered-combined-reading-notes': inphiReaderFiles,
      '/api/storylines/analysis-comparison': comparisonPackageFiles,
      '/api/storylines/analysis-semantic-search': [
        'server-data/ordinary-analysis-semantic/semantic-package.json',
        'server-data/ordinary-analysis-semantic/query-authority.json',
      ],
    };

module.exports = { includes, excludes, COMMON_FILES, EVERY_PROCESS_ROUTE };
