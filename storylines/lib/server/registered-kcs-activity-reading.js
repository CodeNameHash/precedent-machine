'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-sept2-activity-source-reviewed-draft-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "02d87e2c504536a8391f42306b59cd7fc723e3dab2b1734ceea2c9dc543cca65",
  "preview_id": "combined-lawyer-reading-preview:7f3465d1a2087ee0f01a7724f04beb59d95af0b67983f86888ab8266f8387f13",
  "source_account_id": "ordinary-chronological-account:3be6d96811ed66c42e60f7823b4052aabec5082d55704509503f150ef47c8f47",
  "fact_account_id": "combined-fact-account:331a0d8df5afa065da0f44843c814911238d421da72775a80eaff0428993094c",
  "event_account_id": "combined-event-account:3a21aaf67203d6bfcc84a0016382a63820e0598a6b412b3fa326e9dd1d1cda41",
  "source_index_id": "combined-lawyer-reading-source-index:8444140a7c04caf2b7a217dcfbab971d37c787187bfe2df492e4614ee322685f",
  "layout_id": "combined-lawyer-reading-layout:4671177828451b39a8feb2f8da8e71e9b71608713ca264d4002c3e5f43434d7f"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-sept2-activity-preview-20261019",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-sept2-activity-compiled-20261019/compiled.json",
    "sha256": "a065b931b2d04f4b55d2e86c999a9198bb18996360e20ae6db888d372cd9b3c2"
  }
},boardTopicReview:require('../../server-data/kcs-sept2-activity-board-topic-review.json')};
module.exports={registration,artifact};
