'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "qts-may12-regrouped-20261019-v2",
  "transaction_id": "45362c30ac48292dc103365c0e733f88110a55a99de22b5c8043b00888e63117",
  "analysis_run_id": "analysis-run:91403234ae54a8b2726490ecb3cc52515a54c9de89f0b637f5ad12412b2a3114",
  "analysis_snapshot_id": "analysis-snapshot:1d8b6ffb3e47f7cac9fc8935ea59001182d424732f2da6181275bcabbc614c28",
  "source_bundle_id": "local-source-bundle:af5368153cccb91fd6dd6de9a3fcb92dbe78b1f01335c76c73cfb28d974862a2",
  "reading_revision": "38d82c07e44a05dc9a23bebc76399949c87c8dd28f648d97e92513c442bd631b",
  "preview_id": "combined-lawyer-reading-preview:7e9c0619b9dfced64bdbceeccb9110956dd95c47c030a28d6d1f22b506d20625",
  "source_account_id": "ordinary-chronological-account:af00195aaa3c42da6782e89890f52f855171519e0872e02f74ff43b9ee01fcc9",
  "fact_account_id": "combined-fact-account:1fd1c7af0b1e5a51928b909d31d82778601af01a9907630a5ca7fddafbd89877",
  "event_account_id": "combined-event-account:4757c6ecb75f3093207864227029326f8e03198419e47d48df82a0a8b35e89ef",
  "source_index_id": "combined-lawyer-reading-source-index:82a283c9f7fd6559688e5bb82853763ba8d12b05eaaf002ecc4ec1e49554c864",
  "layout_id": "combined-lawyer-reading-layout:9b397cd13bc2d9c1a49d1d09f99c6501b37d11ee097abb7cdd1448c216d584e9"
});
const artifact={boardTopicReview:require('../../server-data/qts-may12-regrouped-board-topic-review-20261019.json'),...{
  "sourceDirectory": ".extract-runs/qts-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/qts-may12-regrouped-preview-20261019-v2",
  "dealName": "QTS / Blackstone",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/qts-may12-regrouped-compiled-20261019-v2/compiled.json",
    "sha256": "4a59658716bdd5e729cc9d7c3570d306da272d94de6fefd9bc0f66a9122dd82d"
  }
}};
module.exports={registration,artifact};
