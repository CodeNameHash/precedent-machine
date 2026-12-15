'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "tiffany-centerview-background-20261019",
  "transaction_id": "bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa",
  "analysis_run_id": "analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc",
  "analysis_snapshot_id": "analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575",
  "source_bundle_id": "local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38",
  "reading_revision": "127d46631f2060e8109aebe55dbb5384d27b77176b8a0e6c9335bca991f6d5e7",
  "preview_id": "combined-lawyer-reading-preview:485671363a7ed5fd4bf13b5ac6a0a16150f8d0f95d7383c95fadd1d671fdd166",
  "source_account_id": "ordinary-chronological-account:55c9480e4abe14f1d8b619a718ba5be62851a71b56846350008843780c0d60bb",
  "fact_account_id": "combined-fact-account:dfe508b6cebc3565909bf1c7a0f61662ddb2f06809c68ba02e6be5a4d7b2502a",
  "event_account_id": "combined-event-account:d87de13e66a9d6ed8c59abd42d38ded5944ba16c58f921af0d420b1b9050d5ba",
  "source_index_id": "combined-lawyer-reading-source-index:afd3de3de91186e7cb9a0c114376fa2ef2cc99addc60fad65bad94cffae26f20",
  "layout_id": "combined-lawyer-reading-layout:03649092b4c733761bdc0950329eb28179de7a7e21b5c7d43996fa980b00e029"
});
const artifact={sourceDirectory:'.extract-runs/tiffany-selected-audit-source-package-20261019',previewDirectory:'.extract-runs/tiffany-centerview-preview-20261019',dealName:'Tiffany / LVMH',searchAvailable:true,compiled:{path:'.extract-runs/tiffany-centerview-compiled-20261019/compiled.json',sha256:'b4fe1e20ad9087a54ea66fce508579dbd318c7833b2c9c6a03b04cb787ed305e'},boardTopicReview:require('../../server-data/tiffany-centerview-board-topic-review-20261019.json')};
module.exports={registration,artifact};
