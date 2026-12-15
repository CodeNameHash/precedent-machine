'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "inphi-oct7-contacts-20261019",
  "transaction_id": "abfdb4f5c776c89e00b5d2e2c669bada6951aaaec7d50aad0f3880da3d1e25df",
  "analysis_run_id": "analysis-run:f510d2da25eb9e7915d817a2ae464800d30c48e40274194ba265e420439d9a17",
  "analysis_snapshot_id": "analysis-snapshot:8136e3cb61d04b98da35ff86b32906c8b6694953b9bd8ee1fccba79bc2cf51c2",
  "source_bundle_id": "local-source-bundle:474379767ec0ece492bf038babc8409a90d29a71864590ade0294d4affb201dd",
  "reading_revision": "81bb584425e16cf208d37358942d09de66ce0aad23942239f1ff36949dac8ebe",
  "preview_id": "combined-lawyer-reading-preview:4341a35987718d497ac7893218f77271d35569dd6d62f15a48587481ae6ae3b8",
  "source_account_id": "ordinary-chronological-account:668dcdbbe2c49a5cb11bdb432e73889d7450f77aa2e4bf726331d1865ceb7a42",
  "fact_account_id": "combined-fact-account:c50800b0ed25dd57115d4bb66a4e91c7514e32058b62f5d35ee2e393e36b09ee",
  "event_account_id": "combined-event-account:b60ed492f323c4ac633b3aee2c012fe9e250bca53d0700fa804fb0ab3763e69e",
  "source_index_id": "combined-lawyer-reading-source-index:77e5f69e3db4201407f8b22490fde894e312654cda0d451cb66744ebf58302de",
  "layout_id": "combined-lawyer-reading-layout:7d9817107db7c7dddc5379723dbe9c021878e06befe5ff46db1fb0c6f0ad89c4"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/inphi-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/inphi-oct7-contacts-preview-20261019",
  "dealName": "Inphi / Marvell",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/inphi-oct7-contacts-compiled-20261019/compiled.json",
    "sha256": "62523738fb42fc04a5b203968977153e150e21c08e1f68cf14ab5b95276f0448"
  },
  "ownedProposalHistory": {
    "schema": "owned-proposal-history-selection/1",
    "reading_revision": "81bb584425e16cf208d37358942d09de66ce0aad23942239f1ff36949dac8ebe",
    "entries": [
      {
        "event_id": "occurrence:6d8d7f72387d0d33f1ae83d2d12e8225deacda645f179a6d6de37657539b9e42",
        "detail_id": "combined-event-detail:2dd504db78b28a5e93a42cfd32238b28d5039a6c62461c6fba567ad3dbf6457c",
        "record_id": "draft-correction-record:3ac839f6f2188a3b9dfa05a8b8afb2f5d407efa27a9ece1ac42dbd3ba9c1389b"
      }
    ]
  }
},boardTopicReview:require('../../server-data/inphi-oct7-contacts-board-topic-review-20261019.json')};
module.exports={registration,artifact};
