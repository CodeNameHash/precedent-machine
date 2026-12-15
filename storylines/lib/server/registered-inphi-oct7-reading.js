'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "inphi-oct7-response-20261019",
  "transaction_id": "abfdb4f5c776c89e00b5d2e2c669bada6951aaaec7d50aad0f3880da3d1e25df",
  "analysis_run_id": "analysis-run:f510d2da25eb9e7915d817a2ae464800d30c48e40274194ba265e420439d9a17",
  "analysis_snapshot_id": "analysis-snapshot:8136e3cb61d04b98da35ff86b32906c8b6694953b9bd8ee1fccba79bc2cf51c2",
  "source_bundle_id": "local-source-bundle:474379767ec0ece492bf038babc8409a90d29a71864590ade0294d4affb201dd",
  "reading_revision": "87b44aee7d2629a9998431b73faf8f31f63930b8ca7c2d6a6654bec1950506f3",
  "preview_id": "combined-lawyer-reading-preview:773517c11d0c7753f27610bffbef8fbcd24166cf2cc4c8b572a13c2f944cc0c7",
  "source_account_id": "ordinary-chronological-account:d19f7f3ed026449fe7b0171bfb70319411cb729a361fba190f3f0430cceaf091",
  "fact_account_id": "combined-fact-account:2fc958ec35375e5c89fe1a5de2510d9e7e5a387c03036624cc892b6146f76591",
  "event_account_id": "combined-event-account:4db038e88cee5b09f2a350cf04c9423a8cb696cb4f0d0a3961e1b9f41184f02c",
  "source_index_id": "combined-lawyer-reading-source-index:a8f9f7424ccd8b79fff29f4fc9b4543f4c4ab2940729d9e1f02e01415898d2b4",
  "layout_id": "combined-lawyer-reading-layout:f5e19b3cac153d402c934738e86dd0e8422ffa0134212ab0c16cf289b33a0787"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/inphi-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/inphi-oct7-response-preview-20261019",
  "dealName": "Inphi / Marvell",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/inphi-oct7-response-compiled-20261019/compiled.json",
    "sha256": "21c3e51b9a2940a46cb920d1b41f6b2f8a8a98abb68123e88771297b32d8481e"
  },
  "ownedProposalHistory": {
    "schema": "owned-proposal-history-selection/1",
    "reading_revision": "87b44aee7d2629a9998431b73faf8f31f63930b8ca7c2d6a6654bec1950506f3",
    "entries": [
      {
        "event_id": "occurrence:6d8d7f72387d0d33f1ae83d2d12e8225deacda645f179a6d6de37657539b9e42",
        "detail_id": "combined-event-detail:ca3dec822fc1545a9e4dd6a4f7df15208fb6678da4f56875d0c0172d7b4128a8",
        "record_id": "draft-correction-record:3ac839f6f2188a3b9dfa05a8b8afb2f5d407efa27a9ece1ac42dbd3ba9c1389b"
      }
    ]
  }
},boardTopicReview:require('../../server-data/inphi-oct7-response-board-topic-review-20261019.json')};
module.exports={registration,artifact};
