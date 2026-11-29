'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-may21-collective-source-reviewed-draft-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "f1418d20209e7fc3b0ed71aaffa50a69f733bcd8693333ca3aabba9a37ddeb6a",
  "preview_id": "combined-lawyer-reading-preview:02999de6b441fc971b6a711c8ea4c17c08c15d9e23a1258f62eb807e383f84e2",
  "source_account_id": "ordinary-chronological-account:791fd7db68cecc6b642f90ab032fb60367bfb03c11c624b286ab1ab9d00b4829",
  "fact_account_id": "combined-fact-account:fb87e2c865aa03c49c06515b6add4c30bd6773f8f9c5dfd66f84e6612fbc0a1d",
  "event_account_id": "combined-event-account:29308cba99245ab077e7421fd6a4a4c2e8bafe994db747f760e983370d1ad1ec",
  "source_index_id": "combined-lawyer-reading-source-index:1698963eae338968f68734428cbe0e1c2496315c0e5253ffde8625684565d5de",
  "layout_id": "combined-lawyer-reading-layout:a5d5db0649738f7528b8ea4e0ead46414e559658e346f95846e77d45b22e560a"
});
const artifact={
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-may21-collective-preview-20261019",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-may21-collective-compiled-20261019/compiled.json",
    "sha256": "25220b2ecdc76073a63b58c36372a6c24f3438a970aeeac955093eb7d332753b"
  }
};
artifact.boardTopicReview=require('../../server-data/kcs-may21-board-topic-review.json');
module.exports={registration,artifact};
