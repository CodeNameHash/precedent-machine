'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-march16-source-reviewed-draft-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "1a7af9c2693c3e1a57a0dc0fc492305b720aab71ca44ab3e5ee92c42bfaf2e98",
  "preview_id": "combined-lawyer-reading-preview:cf4a5551b611666f0393f24fdc88b11ae0158dc5bb693028c7716c770e20f43b",
  "source_account_id": "ordinary-chronological-account:77c2e10d172af251c4814920ee8f234fa41f8ac719103376b4ff41327fdfe5d6",
  "fact_account_id": "combined-fact-account:48986361452da5ffc2a17455b2c30d2efaf194f0ca764281cda2f2c1fe837264",
  "event_account_id": "combined-event-account:dbe887ea77a713d4a246726a2ba27caea300d9d1d128d3ec5eb715a747ca20d3",
  "source_index_id": "combined-lawyer-reading-source-index:36980f38b064543fa9f020ae4905de0c9e74a292d33c89a76c9092dc9522f96e",
  "layout_id": "combined-lawyer-reading-layout:c5cf549ab78da13f628f4ac354b35f403cff00243e11d5d839d1c17ca6dc44ce"
});
const artifact={
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-march16-preview-20261019",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-march16-compiled-20261019/compiled.json",
    "sha256": "fd608b814d6c2bbd2d9ef78308f9586bc5dd41f5e43cfd066d8fe1c3605c6154"
  }
};
artifact.boardTopicReview=require('../../server-data/kcs-march16-board-topic-review.json');
module.exports={registration,artifact};
