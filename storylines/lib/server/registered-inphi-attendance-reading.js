'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "inphi-attendance-background-20261019",
  "transaction_id": "abfdb4f5c776c89e00b5d2e2c669bada6951aaaec7d50aad0f3880da3d1e25df",
  "analysis_run_id": "analysis-run:f510d2da25eb9e7915d817a2ae464800d30c48e40274194ba265e420439d9a17",
  "analysis_snapshot_id": "analysis-snapshot:8136e3cb61d04b98da35ff86b32906c8b6694953b9bd8ee1fccba79bc2cf51c2",
  "source_bundle_id": "local-source-bundle:474379767ec0ece492bf038babc8409a90d29a71864590ade0294d4affb201dd",
  "reading_revision": "fe8cb753800bf9f49ffdcc79d6e812e4171d64fdf71e80bb9c11789727e68e90",
  "preview_id": "combined-lawyer-reading-preview:6caf7d53f6e4bb2495272e40ff5d0aeba84e3220a06eb16b360ff51b8d31bb10",
  "source_account_id": "ordinary-chronological-account:7be67c252f22e68176cf47c1a34998e9756cb378c85e331e6f83183839a7ec9b",
  "fact_account_id": "combined-fact-account:ca2a2478c06717c99be317196eccc2eadc2b37214cc4ee443ee2a8b397b92bb0",
  "event_account_id": "combined-event-account:0849d438ecea50f5c0f5b9f33d31c3f01c572b7c823b422df3baba36612dc4a8",
  "source_index_id": "combined-lawyer-reading-source-index:4bab90935abdabb4c0aef2ad88b145f80ae24070515d51808199e00ed8d0a3bd",
  "layout_id": "combined-lawyer-reading-layout:972dc6158a99dcfb0ab44f3bf9b53720b89314132cbd67fb7e59e4a5f57699d4"
});
const artifact={
  boardTopicReview:require('../../server-data/inphi-attendance-board-topic-review-20261019.json'),
  "sourceDirectory": ".extract-runs/inphi-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/inphi-attendance-preview-20261019",
  "dealName": "Inphi / Marvell",
  "searchAvailable": false,
  "compiled": {
    "path": ".extract-runs/inphi-attendance-compiled-20261019/compiled.json",
    "sha256": "7ac2126d44308aa1739b04c7b13879915d8734c3f3920b680bdeadac135de674"
  }
};
module.exports={registration,artifact};
