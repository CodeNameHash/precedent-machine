'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "inphi-two-aggregate-activities-20261019",
  "transaction_id": "abfdb4f5c776c89e00b5d2e2c669bada6951aaaec7d50aad0f3880da3d1e25df",
  "analysis_run_id": "analysis-run:f510d2da25eb9e7915d817a2ae464800d30c48e40274194ba265e420439d9a17",
  "analysis_snapshot_id": "analysis-snapshot:8136e3cb61d04b98da35ff86b32906c8b6694953b9bd8ee1fccba79bc2cf51c2",
  "source_bundle_id": "local-source-bundle:474379767ec0ece492bf038babc8409a90d29a71864590ade0294d4affb201dd",
  "reading_revision": "3bdfa35cc6307c0678500e4c706d9410ee517950d9617873a7bfb21bf20caa78",
  "preview_id": "combined-lawyer-reading-preview:70216744b67fe90a0a943b4659ac16464a7827c4bcc1f5bbb28d654b83cbc31e",
  "source_account_id": "ordinary-chronological-account:dd19b1b50ce8236c9430e0e8220c1e169f253b9ce9cdb5d06f3bf097aaf14579",
  "fact_account_id": "combined-fact-account:6f1fd7dc45d24edddb3cd78bde7de005b4c8e21209f5e499ff2804c79a58d554",
  "event_account_id": "combined-event-account:cdfd7ce27e1cc5732a5c79299de92df94660a75a8e108827b0252572f27ca1f2",
  "source_index_id": "combined-lawyer-reading-source-index:9906abeca459e6ee56f97543bbf77674118a6f6e31f203d9131f30936c1b61e2",
  "layout_id": "combined-lawyer-reading-layout:08b43c4f6c5006b77b6d822836ae0207f73feabd808a3ce98a884b41bc9ab54f"
});
const artifact={
  "sourceDirectory": ".extract-runs/inphi-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/inphi-two-aggregate-final-preview-20261019",
  "dealName": "Inphi / Marvell",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/inphi-two-aggregate-compiled-20261019/compiled.json",
    "sha256": "f74d3566f7e2eea5fb2c03df05e5af591fdf1fb8340151007b09bf3bc1da64e5"
  }
};
artifact.boardTopicReview=require('../../server-data/inphi-two-aggregate-board-topic-review.json');
module.exports={registration,artifact};
