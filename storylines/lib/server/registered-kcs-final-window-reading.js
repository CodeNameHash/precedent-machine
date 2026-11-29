'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-final-window-source-reviewed-draft-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "7a754dcf8c61b6ed67bd3dca1064887892184493a92b3bffef242c9cdc9f29a2",
  "preview_id": "combined-lawyer-reading-preview:caea6585fee41d66b3212fde4b9947b6bb0774483099baa0871816988341654f",
  "source_account_id": "ordinary-chronological-account:5d1164f3c35dfc4f83837e7a5088fa5e52a3299d39d2280579c6c9d541ceda31",
  "fact_account_id": "combined-fact-account:6c434ee3314156df6adcea6f8d82f45382bbb828b83ac1e799306b53b3d4845d",
  "event_account_id": "combined-event-account:cd3f8b64dafedb819cb1923605db084573b331b540bd6ccd67e08ddc5062e9e5",
  "source_index_id": "combined-lawyer-reading-source-index:b62c022da31a7b11097a09fdca1d28f726ddf7225223dfabcd3d84d92a07f471",
  "layout_id": "combined-lawyer-reading-layout:0faa761a8a98d0cd21d5d75cee8214b8a04a9bb5cb8fe13ff28d639e1550b5b1"
});
const artifact={
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-final-window-preview-20261019",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-final-window-compiled-20261019/compiled.json",
    "sha256": "5dc6f734655d9edcf5739a2ff2a78f8d7de492d3fd7489818b7068c1c3fc3124"
  }
};
artifact.boardTopicReview=require('../../server-data/kcs-final-window-board-topic-review.json');
module.exports={registration,artifact};
