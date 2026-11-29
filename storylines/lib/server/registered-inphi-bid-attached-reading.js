'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "inphi-bid-attached-background-20261019",
  "transaction_id": "abfdb4f5c776c89e00b5d2e2c669bada6951aaaec7d50aad0f3880da3d1e25df",
  "analysis_run_id": "analysis-run:f510d2da25eb9e7915d817a2ae464800d30c48e40274194ba265e420439d9a17",
  "analysis_snapshot_id": "analysis-snapshot:8136e3cb61d04b98da35ff86b32906c8b6694953b9bd8ee1fccba79bc2cf51c2",
  "source_bundle_id": "local-source-bundle:474379767ec0ece492bf038babc8409a90d29a71864590ade0294d4affb201dd",
  "reading_revision": "791c9499de43c600cb0043c3482fc9164ec347525abafcf61b6ab7e2bd7160bd",
  "preview_id": "combined-lawyer-reading-preview:61dae43bdd2427255ca6fb90812d0abe39a56afb09ef67038df9d3aeefb2ad26",
  "source_account_id": "ordinary-chronological-account:1eea324ae90caa4c61e4279872204a7feb0b3dea440beae7d869bc3f978bf191",
  "fact_account_id": "combined-fact-account:f1b5c7823addc8b16e465cd5f297beb866f7e46729c28a17d6dccbf426281f1f",
  "event_account_id": "combined-event-account:192e621e98235afe16f8ccaa94c859f96c8ffa8ce1fc2612113c511d42356702",
  "source_index_id": "combined-lawyer-reading-source-index:f59df9950996f9805422dd886cc6c918debd7ed2639d486544869afa8ec2730e",
  "layout_id": "combined-lawyer-reading-layout:974b06a418692d3f3072c5def9ab26cedda9d38fea392d3086220e78cacb60aa"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/inphi-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/inphi-bid-attached-preview-20261019",
  "dealName": "Inphi / Marvell",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/inphi-bid-attached-compiled-20261019/compiled.json",
    "sha256": "c91b191adbbe945bf2bfa50c93f45dfb6ad1a6affe540c767e374eaf31c85d35"
  }
},boardTopicReview:require('../../server-data/inphi-bid-attached-board-topic-review-20261019.json')};
artifact.ownedProposalHistory={"schema":"owned-proposal-history-selection/1","reading_revision":"791c9499de43c600cb0043c3482fc9164ec347525abafcf61b6ab7e2bd7160bd","entries":[{"event_id":"occurrence:6d8d7f72387d0d33f1ae83d2d12e8225deacda645f179a6d6de37657539b9e42","detail_id":"combined-event-detail:b482166847087c144758c65a236faac1651b4ac01462a7c0a6ba9238c23cbcfa","record_id":"draft-correction-record:3ac839f6f2188a3b9dfa05a8b8afb2f5d407efa27a9ece1ac42dbd3ba9c1389b"}]};
module.exports={registration,artifact};
