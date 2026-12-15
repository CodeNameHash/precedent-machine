'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "tiffany-oct18-activities-draft-20261019",
  "transaction_id": "bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa",
  "analysis_run_id": "analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc",
  "analysis_snapshot_id": "analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575",
  "source_bundle_id": "local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38",
  "reading_revision": "937c3830d2cc1c4c7f59728f68986aacfed7e4802a4490cc9e33d54bad872bc3",
  "preview_id": "combined-lawyer-reading-preview:95b6a19e03ab4c6a343ba5cba9ade989c880adcc079bd47c4a4e741bfba4cbef",
  "source_account_id": "ordinary-chronological-account:ee4cdcc759fe10347995e0a044bd88f08a3c01559b0d168fff3f2393ba030b83",
  "fact_account_id": "combined-fact-account:3b807c5581c152d4d750818cba1899eeed7b06d01ac9b4ea5febfcc4608943b6",
  "event_account_id": "combined-event-account:f867f78e45367c6e303f8a853de06c8403314ca5bdd6494c49be99182550230a",
  "source_index_id": "combined-lawyer-reading-source-index:42d5af0dfb8346ec97dc6529cff8c5b4167400b14bde5838efa73e683fd37b0d",
  "layout_id": "combined-lawyer-reading-layout:92346352c3dac89c243eb2d69bc17c2e3bbc33efbd58b3faa0757b391a81b5da"
});
const artifact={
  "sourceDirectory": ".extract-runs/tiffany-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/tiffany-oct18-activity-preview-20261019",
  "dealName": "Tiffany / LVMH",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/tiffany-oct18-activity-compiled-20261019/compiled.json",
    "sha256": "59b33f0a0255d5a618312877b5a3b5c7c9c3d830833a186f8dd76aed1f373c19"
  }
};
artifact.boardTopicReview=require('../../server-data/tiffany-oct18-activity-board-topic-review.json');
module.exports={registration,artifact};
