#!/usr/bin/env node

const { spawnSync } = require('node:child_process');

const groups = [
  {
    name: 'Phase 0 vertical slice',
    prevents: 'an ungrounded snapshot, unsafe Deal Terms display, or checklist drift',
    files: [
      'tests/launch-plan.test.js',
      'tests/phase0-analysis.test.js',
      'tests/shared-source-core-consumer.test.js',
      'tests/deal-terms-adapter.test.js',
      'tests/phase0-security.test.js'
    ]
  },
  {
    name: 'Source admission and context',
    prevents: 'a source unit from losing its filing location or exact surrounding text',
    files: [
      'tests/normalize.test.js',
      'tests/locate-sections.test.js',
      'tests/classify-paragraphs.test.js',
      'tests/background-section-source.test.js',
      'tests/ordered-structural-range-source.test.js',
      'tests/metsera-phase1c-process-excerpts.test.js',
      'tests/local-source-bundle.test.js',
      'tests/ordinary-source-intake-request.test.js',
      'tests/ordinary-source-intake-catalogue.test.js',
      'tests/ordinary-source-intake-job.test.js',
      'tests/ordinary-source-intake-job-store.test.js',
      'tests/ordinary-source-intake-driver.test.js',
      'tests/ordinary-source-intake-completion.test.js',
      'tests/ordinary-source-intake-integration.test.js',
      'tests/ordinary-source-intake-migration.test.js',
      'tests/ordinary-assessment-partition-migration.test.js',
      'tests/ordinary-source-intake-coordinator.test.js',
      'tests/ordinary-source-intake-runtime.test.js',
      'tests/ordinary-source-intake-route.test.js',
      'tests/shared-source-body-storage.test.js',
      'tests/shared-source-registry-migration.test.js',
      'tests/shared-source-store.test.js',
      'tests/shared-source-record-codec.test.js',
      'tests/ordinary-source-scope.test.js',
      'tests/ordinary-source-structural-profile.test.js',
      'tests/ordinary-source-preparation-policy.test.js',
      'tests/ordinary-source-package-journal.test.js',
      'tests/ordinary-source-package-journal-store.test.js',
      'tests/ordinary-source-bundle-preparer.test.js',
      'tests/ordinary-source-execution-registry.test.js',
      'tests/ordinary-source-capture-runtime.test.js',
      'tests/ordinary-source-capture-process.test.js',
      'tests/run-ordinary-source-capture-child.test.js',
      'tests/storylines/span-window.test.js',
      'tests/storylines/context-clamp.test.js'
    ]
  },
  {
    name: 'Phase 1A extraction spine',
    prevents: 'an unproved quotation, unbounded model result, invalid linkage or lost partial run from becoming a Storylines candidate',
    files: [
      'tests/phase1a-analysis.test.js',
      'tests/phase1a-content-addressed-store.test.js',
      'tests/phase1a-candidate-exclusion.test.js',
      'tests/phase1a-mixed-reference-provenance.test.js',
      'tests/phase1a-continuation-evidence.test.js',
      'tests/phase1a-range-collection.test.js',
      'tests/phase1a-section-context.test.js',
      'tests/phase1a-section-provenance.test.js',
      'tests/phase1a-recent-context.test.js',
      'tests/phase1a-recent-context-resume.test.js',
      'tests/phase1c-process-profile.test.js',
      'tests/phase2-process-profile.test.js',
      'tests/phase2-disclosure-profile.test.js',
      'tests/phase2-clarified-profile.test.js',
      'tests/phase2-disclosure-integration.test.js',
      'tests/phase2-disclosure-occurrence.test.js',
      'tests/phase2-disclosure-source-regressions.test.js',
      'tests/phase2-process-runtime.test.js',
      'tests/process-same-unit-source-anchor.test.js',
      'tests/phase2-analysis-integration.test.js',
      'tests/phase2-recorded-fact-families.test.js',
      'tests/phase2-recorded-adviser-facts.test.js',
      'tests/phase2-recorded-secureworks-interest.test.js',
      'tests/phase2-recorded-secureworks-late-adviser.test.js',
      'tests/phase2-recorded-metsera-payment-timing.test.js',
      'tests/phase2-recorded-metsera-reported-calculations.test.js',
      'tests/phase2-recorded-metsera-negotiating-positions.test.js',
      'tests/phase2-recorded-metsera-historical-compensation.test.js',
      'tests/phase2-recorded-metsera-board-signing.test.js',
      'tests/phase1a-repeated-reference-recovery.test.js',
      'tests/phase1c-reconciliation-recovery.test.js',
      'tests/phase1c-reference-followup.test.js',
      'tests/revision-lineage.test.js',
      'tests/phase1c-reference-followup-store.test.js',
      'tests/phase1c-reference-followup-runner.test.js',
      'tests/phase1c-candidate-source-audit.test.js',
      'tests/phase2-source-audit.test.js',
      'tests/phase2-concept-fit-audit.test.js',
      'tests/phase2-concept-fit-live-probe.test.js',
      'tests/phase1c-candidate-source-audit-reference-planner.test.js',
      'tests/phase1c-candidate-source-audit-v1_1-integration.test.js',
      'tests/phase1c-candidate-source-audit-format.test.js',
      'tests/phase1c-candidate-source-audit-store.test.js',
      'tests/phase1c-candidate-source-audit-runner.test.js',
      'tests/candidate-source-audit-recovery.test.js',
      'tests/codex-cli-model-provider.test.js',
      'tests/codex-cli-response-journal.test.js',
      'tests/codex-cli-explicit-retry.test.js',
      'tests/local-analysis-runner.test.js',
      'tests/ordinary-analysis-job.test.js',
      'tests/ordinary-analysis-recovery.test.js',
      'tests/ordinary-analysis-recovery-migration.test.js',
      'tests/ordinary-analysis-saved-response-recovery.test.js',
      'tests/ordinary-analysis-coordinator.test.js',
      'tests/ordinary-analysis-job-store.test.js',
      'tests/ordinary-analysis-job-migration.test.js',
      'tests/ordinary-analysis-job-route.test.js',
      'tests/ordinary-analysis-worker.test.js',
      'tests/ordinary-analysis-worker-runtime.test.js',
      'tests/ordinary-analysis-profile-resolver.test.js',
      'tests/ordinary-source-worker-runtime.test.js',
      'tests/run-ordinary-analysis-worker-cli.test.js',
      'tests/ordinary-analysis-service.test.js',
      'tests/ordinary-analysis-service-reconciler.test.js',
      'tests/ordinary-analysis-service-integration.test.js',
      'tests/ordinary-analysis-service-runtime.test.js',
      'tests/ordinary-analysis-service-process.test.js',
      'tests/run-ordinary-analysis-service-cli.test.js',
      'tests/ordinary-analysis-result-storage.test.js',
      'tests/ordinary-analysis-result-package.test.js',
      'tests/ordinary-analysis-result-delivery.test.js',
      'tests/ordinary-analysis-result-runtime.test.js',
      'tests/ordinary-draft-diagnostics.test.js',
      'tests/ordinary-automation-assessment.test.js',
      'tests/ordinary-analysis-result-route.test.js',
      'tests/ordinary-analysis-result-publisher.test.js',
      'tests/phase2-local-runner-integration.test.js',
      'tests/local-analysis-status.test.js',
      'tests/local-audit-profile-cli.test.js'
    ]
  },
  {
    name: 'Phase 1B lawyer review and release',
    prevents: 'an unauthorised, stale, unsupported or non-durable review decision from entering an active Storylines release',
    files: [
      'tests/phase1b-review.test.js',
      'tests/phase1b-server.test.js',
      'tests/storyline-read-scope.test.js',
      'tests/storyline-read-scope-server.test.js',
      'tests/storyline-read-scope-cache.test.js',
      'tests/storyline-read-scope-render.test.js',
      'tests/ordinary-analysis-page.test.js',
      'tests/ordinary-source-intake-client.test.js',
      'tests/ordinary-source-intake-page.test.js',
      'tests/ordinary-selected-review-batch.test.js',
      'tests/ordinary-selected-review-decision.test.js',
      'tests/ordinary-selected-review-replacement-history.test.js',
      'tests/ordinary-selected-review-replacement-integration.test.js',
      'tests/ordinary-selected-review-store.test.js',
      'tests/ordinary-selected-review-runtime.test.js',
      'tests/ordinary-selected-review-route.test.js',
      'tests/ordinary-selected-review-client.test.js',
      'tests/ordinary-selected-review-controller.test.js',
      'tests/ordinary-selected-review-browser-flow.test.js',
      'tests/ordinary-draft-view.test.js',
      'tests/ordinary-disclosure-editor.test.js',
      'tests/storyline-release-locator-migration.test.js',
      'tests/phase1b-source-context.test.js',
      'tests/phase1c-saved-source-context.test.js',
      'tests/phase1c-saved-source-audit.test.js',
      'tests/prepare-process-source-package.test.js',
      'tests/install-process-review-child.test.js',
      'tests/phase1c-preview-tracing.test.js',
      'tests/metsera-bid-refinement.test.js',
      'tests/phase1b-review-render.test.js',
      'tests/phase1b-workspace-selection.test.js',
      'tests/phase1c-child-workspace-store.test.js',
      'tests/phase1c-process-review.test.js',
      'tests/phase2-process-review.test.js',
      'tests/phase2-recurring-process-evidence.test.js',
      'tests/phase1c-review-transport.test.js',
      'tests/phase1c-source-audit-review.test.js',
      'tests/phase1c-implied-attendance.test.js',
      'tests/phase1c-lifecycle-integration.test.js',
      'tests/phase1c-process-review-render.test.js',
      'tests/phase2-process-review-render.test.js',
      'tests/phase2-process-review-groups-render.test.js'
    ]
  },
  {
    name: 'Extraction execution',
    prevents: 'a failed or false extraction from appearing as complete and verified',
    files: [
      'tests/extract-pipeline.test.js',
      'tests/extract-resume.test.js',
      'tests/extract-retry.test.js',
      'tests/extract-parse.test.js',
      'tests/extract-guard.test.js',
      'tests/extract-actors.test.js'
    ]
  },
  {
    name: 'Correction and replay',
    prevents: 'a correction from mutating history or replaying onto the wrong evidence',
    files: [
      'tests/feedback-corrections.test.js',
      'tests/feedback-reextract.test.js',
      'tests/feedback-evalset.test.js'
    ]
  },
  {
    name: 'Resolution',
    prevents: 'source proposals from resolving to unstable dates, actors or deal identities',
    files: [
      'tests/resolve-canonical.test.js',
      'tests/resolve-dates.test.js',
      'tests/resolve-agreements.test.js',
      'tests/resolve-holdings.test.js',
      'tests/resolve-interests.test.js',
      'tests/resolve-positions.test.js'
    ]
  },
  {
    name: 'Source-to-review integration',
    prevents: 'a grounded source result from losing coverage, evidence or review warnings before release',
    files: ['tests/review-gate9.test.js', 'tests/review-units.test.js']
  },
  {
    name: 'Trust, coverage and release',
    prevents: 'an incomplete, orphaned or stale result from entering an active release',
    files: [
      'tests/publisher/coverage.test.js',
      'tests/publisher/release.test.js',
      'tests/publisher/replay.test.js',
      'tests/publisher/trust-report.test.js'
    ]
  }
];

for (const group of groups) {
  process.stdout.write(`\n${group.name}: prevents ${group.prevents}.\n`);
  const result = spawnSync(process.execPath, ['--test', ...group.files], {
    cwd: process.cwd(),
    env: process.env,
    stdio: 'inherit'
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
