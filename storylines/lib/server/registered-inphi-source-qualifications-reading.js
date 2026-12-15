'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "inphi-source-qualifications-background-20261019",
  "transaction_id": "abfdb4f5c776c89e00b5d2e2c669bada6951aaaec7d50aad0f3880da3d1e25df",
  "analysis_run_id": "analysis-run:f510d2da25eb9e7915d817a2ae464800d30c48e40274194ba265e420439d9a17",
  "analysis_snapshot_id": "analysis-snapshot:8136e3cb61d04b98da35ff86b32906c8b6694953b9bd8ee1fccba79bc2cf51c2",
  "source_bundle_id": "local-source-bundle:474379767ec0ece492bf038babc8409a90d29a71864590ade0294d4affb201dd",
  "reading_revision": "3d6942a55b066ff298bf2a517fa7619e70b7098773669812b2db6d184bea1d71",
  "preview_id": "combined-lawyer-reading-preview:e0484a5b09f81cdd335ad3ced6bd1d3088847927c99aec0d10006305052402cc",
  "source_account_id": "ordinary-chronological-account:86115825fd22c7c7f9bf0880b97bffaa06e4b002a795a86e5a933676e40e49a3",
  "fact_account_id": "combined-fact-account:d331c8e5b871375bf529faa8c0bec678f41e3a8908cd365e963d42f42cc61bcc",
  "event_account_id": "combined-event-account:49dee8c96538d39e60a2d3c1d157f98c4a6e063d669deb359972c6027ecab7b5",
  "source_index_id": "combined-lawyer-reading-source-index:ac3c21ed1ecc2a09703d997a5baaa5d61ef756cf582bb03b9e9fe7348cfad3b8",
  "layout_id": "combined-lawyer-reading-layout:7dca00056b0a831a98bbd6c1c0f9075393dee8e916f80e1821558e5dd0811165"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/inphi-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/inphi-source-qualifications-preview-20261019",
  "dealName": "Inphi / Marvell",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/inphi-source-qualifications-compiled-20261019/compiled.json",
    "sha256": "d7f97082d02e51ba7aa1fae5d75bc39f6cb66d72cbea1903b253fda487f754d1"
  }
},boardTopicReview:require('../../server-data/inphi-source-qualifications-board-topic-review-20261019.json')};
artifact.ownedProposalHistory={"schema":"owned-proposal-history-selection/1","reading_revision":"3d6942a55b066ff298bf2a517fa7619e70b7098773669812b2db6d184bea1d71","entries":[{"event_id":"occurrence:6d8d7f72387d0d33f1ae83d2d12e8225deacda645f179a6d6de37657539b9e42","detail_id":"combined-event-detail:71676374d27e8cd204de2008c4d847f0c1db98351cbe6e72c0096a01349a1452","record_id":"draft-correction-record:3ac839f6f2188a3b9dfa05a8b8afb2f5d407efa27a9ece1ac42dbd3ba9c1389b"}]};
module.exports={registration,artifact};
