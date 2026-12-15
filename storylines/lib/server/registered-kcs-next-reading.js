'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-next-seven-source-reviewed-draft-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "c458e33fb9fa7dd2ea18aa309eab63329c98ed1e98df1540dac9b9e4f587ace3",
  "preview_id": "combined-lawyer-reading-preview:455a5d72c592d39175fa55bc25cc5111ca0ebb7d23c5af61b2ecceb10de14cf8",
  "source_account_id": "ordinary-chronological-account:83f740781213f84f410fabfdf123194a6ea571e9f432a9bb9ed9cae277ac06c0",
  "fact_account_id": "combined-fact-account:cb93fdc2453e0d56a9a97b68e51bfe4c64509397e55118dd5a77833e561ea3c2",
  "event_account_id": "combined-event-account:d55d1f842b8380d0621ee0494ad3046f948009511b9041d9ddc5405c6b036530",
  "source_index_id": "combined-lawyer-reading-source-index:b9abb9de99813d0f98d69cdf4cf9238194b5c23a55d9f26433085853fe71ed27",
  "layout_id": "combined-lawyer-reading-layout:17700096bc4019595db6162b20e206b9f960090ac0441c9702185cec7a7b233d"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-next-seven-preview-20261019",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-next-seven-compiled-20261019/compiled.json",
    "sha256": "37f00e3177a6ea76ea356508bd5829656b351de1d959d7b9ab35fe911236b2b9"
  }
},boardTopicReview:require('../../server-data/kcs-next-seven-board-topic-review.json')};
module.exports={registration,artifact};
