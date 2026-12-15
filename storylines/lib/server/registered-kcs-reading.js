'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-source-reviewed-draft-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "40513357d6cf12f31f039cc240b9d545ce766b3604300b33e112d5c3196bcc0f",
  "preview_id": "combined-lawyer-reading-preview:f544d012746442f04a6d97f99de40ada8eea4c0242b83b93b60a3743011960f8",
  "source_account_id": "ordinary-chronological-account:ffcaccd3c38226ddde026f085d72b5639d1ddf9cf90b665c6606ff1344324645",
  "fact_account_id": "combined-fact-account:2d30c6db07439cc93e4856860e846c9e0f7ebd92ca5bd8bcaf86c1ddce66ab23",
  "event_account_id": "combined-event-account:06921f599450069e3b7f203300320dcabcd2ab7ca33354a64e35a3bb562a692b",
  "source_index_id": "combined-lawyer-reading-source-index:1a9fcf18a26f8927a6760e011333edea05bc7515b4746f429feabf13fb104a42",
  "layout_id": "combined-lawyer-reading-layout:62be92e9dadd412e7c4fac4677599a86fc3ef3398c2dbbd8e2370f26c72cbc22"
});
const artifact={
  boardTopicReview:require('../../server-data/kcs-board-topic-review-20261019.json'),
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-private-preview-20261019",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-private-compiled-20261019/compiled.json",
    "sha256": "91d785b5d7127a151e8aa1e9e460c2ff301127a9b3d4491ce601fc9af2f97a27"
  }
};
module.exports={registration,artifact};
