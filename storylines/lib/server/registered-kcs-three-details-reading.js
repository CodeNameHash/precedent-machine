'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-three-source-details-draft-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "6fa68670ad218b026af86fae84d5f93a629f2f3b8665e2a2aba6ec8c15e0d76d",
  "preview_id": "combined-lawyer-reading-preview:2e211cd8f916402c61332929e175c5f00f1bf0898d9317f3e115fbf75225daf7",
  "source_account_id": "ordinary-chronological-account:7f8e8365063d9f7fbbda4123ffa1dc1509128122b350ccfc866721f3cfc92979",
  "fact_account_id": "combined-fact-account:15a8960ab54686a27bc83563c84f25876b406e5f978080a6c60860bdd8ab9d17",
  "event_account_id": "combined-event-account:d5ac650d3b80389d57b9e593edec14714c9654507ae992d9d05aa649bfd7a3f1",
  "source_index_id": "combined-lawyer-reading-source-index:bde1dcb9bb5db74acdb3d96b570c8e4e6f0bff9c1ae9fbacf1bf72b9f83edd73",
  "layout_id": "combined-lawyer-reading-layout:64aa496a688d380f6c0e7b7c02ce27acdc64c263f749f9d9ab95ee26e29a61a0"
});
const artifact={
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-three-details-preview-20261019",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-three-details-compiled-20261019/compiled.json",
    "sha256": "11fd3394dd06d253452483fe4c9a56734101eb2f3df263507fe057a736ae94fb"
  }
};
artifact.boardTopicReview=require('../../server-data/kcs-three-details-board-topic-review.json');
module.exports={registration,artifact};
