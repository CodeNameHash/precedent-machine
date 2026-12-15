'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "tiffany-communicated-positions-draft-20261019",
  "transaction_id": "bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa",
  "analysis_run_id": "analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc",
  "analysis_snapshot_id": "analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575",
  "source_bundle_id": "local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38",
  "reading_revision": "cde7f9f9eea1f454360df2e3e5541e7164663a6ee5e328db8ec0a042c7f54a4f",
  "preview_id": "combined-lawyer-reading-preview:a1be92aad45900d9beaceb06126c9e967424449f2cfb87d6331cf441d1eb0164",
  "source_account_id": "ordinary-chronological-account:5797e128f5614441a20881e4ffbba357c49160692cbec657a255c026cf11f32e",
  "fact_account_id": "combined-fact-account:a114e931b32f133a6a2b41195af9026e67eba876ef9e0040e4aedad86fa3933f",
  "event_account_id": "combined-event-account:18b7801ab0a22d15c3f7620f0253a539ec96ae4b47a82346537e1b1f4752101e",
  "source_index_id": "combined-lawyer-reading-source-index:305749bc0d994970dd9037def34968e9bc971d15a258fd7d9acb5b70e3cc62ea",
  "layout_id": "combined-lawyer-reading-layout:dcf04f9e0443c5c3c5e9c0d1d7358e0f916ae4cd57a97c0f972fb425deac0a25"
});
const artifact={
  "sourceDirectory": ".extract-runs/tiffany-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/tiffany-communicated-position-preview-20261019",
  "dealName": "Tiffany / LVMH",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/tiffany-communicated-position-compiled-20261019/compiled.json",
    "sha256": "2a4bc130d3a5de2dbf83edfecec3eb537dbf9598e4bacc1940b40c91de71a7d3"
  }
};
artifact.boardTopicReview=require('../../server-data/tiffany-communicated-position-board-topic-review.json');
module.exports={registration,artifact};
