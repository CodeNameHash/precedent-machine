'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-complete-may8-source-reviewed-draft-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "f32d8b02dd69d87ad1af098822c4aec379c63250d5932757c91293761eb9c531",
  "preview_id": "combined-lawyer-reading-preview:6760452df5e18b01898c67bf40b62840b238e4336ac7f7d12b5bf250c8ee3b6a",
  "source_account_id": "ordinary-chronological-account:6449c704fc72acce9a498f241856bc47ece8494d633f93b0f7c6b39c93714148",
  "fact_account_id": "combined-fact-account:5f9fcc90e735adfe2f36f6809aff38b7f6988da8a6a9dccb17f1c155da8bb645",
  "event_account_id": "combined-event-account:a291706b435fbc532be36530ef21fb58cbc8a8c8071b94428bdbce673c4c473c",
  "source_index_id": "combined-lawyer-reading-source-index:5252113f00171be93823b84f2fe20789527cce5dbb632af362ffcf30dcf18645",
  "layout_id": "combined-lawyer-reading-layout:4dbb418934588e5173e9b34039d5125b76b8b78651129cd30a4ade5b26def4e1"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-complete-may8-preview-20261019",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-complete-may8-compiled-20261019/compiled.json",
    "sha256": "5b99b31462a24bce2456d2f6d7d0441148e0ae10116144d1459b5f42e06a6fe6"
  }
},
 boardTopicReview:require('../../server-data/kcs-complete-may8-board-topic-review.json')};
module.exports={registration,artifact};
