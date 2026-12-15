'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-source10-reviewed-contact-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "ca71f9fc13949cf69825e9c702a4daf31dd3282549960bffe7e5efce3b579eb0",
  "preview_id": "combined-lawyer-reading-preview:54fba729ec0f432f1c91c8080fe736d7e8f9cec7f2b858204cf9db52ccfdd00b",
  "source_account_id": "ordinary-chronological-account:416be7538a8546de9e237e12fbb9cf36b69cbd39b49a1dadec442544a556819a",
  "fact_account_id": "combined-fact-account:6cf5079a12aa593fb449b8bf9175b55bd5309ff8999f967050526bbc036b0eff",
  "event_account_id": "combined-event-account:9d1278ddcb1db47d56fed259afd1ade139ab2c8b88268388e056a4d517267659",
  "source_index_id": "combined-lawyer-reading-source-index:74a52abc579a2047ee504cec02e26f84b92ade184dcb9a2210b59bf3514b0b21",
  "layout_id": "combined-lawyer-reading-layout:f56d3bd860a7b0e731e3ad866d1e0dfd96630dc4f7d4b8022199b116bc9d0c1a"
});
const artifact={
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-source10-final-preview-20261019",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-source10-reviewed-contact-compiled-20261019/compiled.json",
    "sha256": "bcce544895cd9b74c19e9d8920f0828a65bb0b71626588b9277130e007105b11"
  }
};
artifact.boardTopicReview=require('../../server-data/kcs-source10-reviewed-contact-board-topic-review.json');
module.exports={registration,artifact};
