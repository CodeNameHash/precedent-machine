'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "inphi-corrected-background-20261019",
  "transaction_id": "abfdb4f5c776c89e00b5d2e2c669bada6951aaaec7d50aad0f3880da3d1e25df",
  "analysis_run_id": "analysis-run:f510d2da25eb9e7915d817a2ae464800d30c48e40274194ba265e420439d9a17",
  "analysis_snapshot_id": "analysis-snapshot:8136e3cb61d04b98da35ff86b32906c8b6694953b9bd8ee1fccba79bc2cf51c2",
  "source_bundle_id": "local-source-bundle:474379767ec0ece492bf038babc8409a90d29a71864590ade0294d4affb201dd",
  "reading_revision": "bad78fd9c596d567951a584f9fda4ea6176c535e8951578653e2ec9acc952bf3",
  "preview_id": "combined-lawyer-reading-preview:98d2c8a9a694a1e52d063cdf079d0459669c45581d0da51779ae45ace94c2081",
  "source_account_id": "ordinary-chronological-account:63cea4f84a95991a760aaa99f43995bc5fc4c4f8a70b791d6cc22cdee0c21938",
  "fact_account_id": "combined-fact-account:95804f112effface3ded917302a5f83d08f94f4f195218e901287c1f3c19f7fe",
  "event_account_id": "combined-event-account:d47ba4831fce34aea84e12b7c1ee2a3ab608ba553fce339aae0531de57d60dd0",
  "source_index_id": "combined-lawyer-reading-source-index:a2d9cdfe2772e318601f63d3cbbca6a28fae1cb7404a4289589f177657755447",
  "layout_id": "combined-lawyer-reading-layout:581c944388e28976a5a22bbb437050d458a716529ae9948c59e53692bbe62e38"
});
const artifact={
  "sourceDirectory": ".extract-runs/inphi-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/inphi-corrected-preview-20261019",
  "dealName": "Inphi / Marvell",
  "searchAvailable": false,
  "compiled": {
    "path": ".extract-runs/inphi-corrected-compiled-20261019/compiled.json",
    "sha256": "406068db02e64d7b192b565807600b9acdf9866eed2e55f82b525fdacafe842e"
  }
};
module.exports={registration,artifact};
