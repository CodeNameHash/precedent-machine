'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "tiffany-oct28-detail-background-20261019",
  "transaction_id": "bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa",
  "analysis_run_id": "analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc",
  "analysis_snapshot_id": "analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575",
  "source_bundle_id": "local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38",
  "reading_revision": "900c268cdd6005465af601e0609335b175593d2a9dfffd03a8c58c54c01f4a58",
  "preview_id": "combined-lawyer-reading-preview:f2c24dbcf2ae5075d7fcf88b4db9a9abc6e61ad74bdb6d8596999240fa7a7535",
  "source_account_id": "ordinary-chronological-account:4f809a5f928016d81f3702fbe407adbea1b100d4f37649019c87ffe9521f7199",
  "fact_account_id": "combined-fact-account:68815321a0e2e11f68cfff378095e60c47dfe38e13ca3d20324a0fad39a20157",
  "event_account_id": "combined-event-account:f3b5f1299f944b04d4a6586e0ec0a11a7961e9255cf16db5d169ead99b93f98d",
  "source_index_id": "combined-lawyer-reading-source-index:c197a49494fc8073dc123d3484dc14ece21909afa9ccfc894d514dfa309c5e4f",
  "layout_id": "combined-lawyer-reading-layout:7f3a4256eb9cc59ff7a296bb83aee2c80371144abe18742721aae92e5467fcbe"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/tiffany-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/tiffany-oct28-detail-preview-20261019",
  "dealName": "Tiffany / LVMH",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/tiffany-oct28-detail-compiled-20261019/compiled.json",
    "sha256": "499a9c5c22f856319644c5801663f0239493a39ba66c18f219b858060b300e2a"
  }
},boardTopicReview:require('../../server-data/tiffany-oct28-detail-board-topic-review-20261019.json')};
module.exports={registration,artifact};
