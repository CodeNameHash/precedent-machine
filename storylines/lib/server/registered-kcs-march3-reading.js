'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-march3-reference-source-reviewed-draft-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "2cc85f03861e6b5c161b5b3d1d4ffd08f0a4304a49ab7ab115cd7c6a9d824da0",
  "preview_id": "combined-lawyer-reading-preview:bc9d7c1a3141151cf057736ad3a0d4b3bfdfa30e51ddb081d59534b936da6ad1",
  "source_account_id": "ordinary-chronological-account:cd7c648088a5009f7cf13088b63dac94b12b5700b0e251f25e1e7007c57c8d1f",
  "fact_account_id": "combined-fact-account:5d174b8ae92984bee3b721ca52738a4a6bc66642fda3a99b2edcd9b5f481d3a7",
  "event_account_id": "combined-event-account:0ba24d8746adcbcf963d5c2a92d65817595d3921342cb3a261558573a24b5324",
  "source_index_id": "combined-lawyer-reading-source-index:5277cb91aa440eb15247ac9d8a1ac59fe2828383e4d2658918d3e5816eb656af",
  "layout_id": "combined-lawyer-reading-layout:9e5593635255a08b5288fc9ef9e18ac8c63a4b601847fd75e3c71a5e4038aa66"
});
const artifact={
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-march3-reference-preview-20261019",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-march3-reference-compiled-20261019/compiled.json",
    "sha256": "08b85d67fb7a83658dd4309bb9a328073fd9bfcf06b81df07a1c69f33ecb514d"
  }
};
artifact.boardTopicReview=require('../../server-data/kcs-march3-board-topic-review.json');
module.exports={registration,artifact};
