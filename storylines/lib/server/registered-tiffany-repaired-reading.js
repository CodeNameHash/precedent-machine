'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "tiffany-repaired-background-20261019",
  "transaction_id": "bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa",
  "analysis_run_id": "analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc",
  "analysis_snapshot_id": "analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575",
  "source_bundle_id": "local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38",
  "reading_revision": "71d638f8fc6e96a35232448a160c23a2935c0ef40c814c626262a051bce32add",
  "preview_id": "combined-lawyer-reading-preview:e9b23f5d1a28c8518f55780036e3b3ea61cdec2e7d1e61250444acd10f97190e",
  "source_account_id": "ordinary-chronological-account:26fc2f925fa55bdd41bed4d83b784df353eabfc727187ac484e7566e6d5741bf",
  "fact_account_id": "combined-fact-account:c83d3d49c4d77c6012bc7961f691dd40472a178eb9bb5c0901786cea3610c864",
  "event_account_id": "combined-event-account:717c8d3a86cff99896b23545ce3c43b63dec29c0ba519266cc141069adcbf45c",
  "source_index_id": "combined-lawyer-reading-source-index:6ef1a3d1a8a3f7883e85fd908c0a71fd400f01c820e12e276876b6c26c28926e",
  "layout_id": "combined-lawyer-reading-layout:1a3953dd84a647f141860b3c5617a3037b980f16938e7c4e4aeead0e6a9941e7"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/tiffany-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/tiffany-final-preview-20261019",
  "dealName": "Tiffany / LVMH",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/tiffany-final-compiled-20261019/compiled.json",
    "sha256": "da5cbd480395bd96abc6dbe47df1029da048cb9f335f26cf32c2f1b6007b1633"
  }
},
  boardTopicReview:require('../../server-data/tiffany-final-board-topic-review-20261019.json')};
module.exports={registration,artifact};
