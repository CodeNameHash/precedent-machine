'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "tiffany-negotiation-background-20261019",
  "transaction_id": "bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa",
  "analysis_run_id": "analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc",
  "analysis_snapshot_id": "analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575",
  "source_bundle_id": "local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38",
  "reading_revision": "85f9bf3b3ed64c20f443332753617159163bd99e70d754eb573cc1208dada073",
  "preview_id": "combined-lawyer-reading-preview:6693a33e38cd489c15a32d1e38e56f06218502009af8a83a087190b5f8358734",
  "source_account_id": "ordinary-chronological-account:7b27a6ae4b6a64070b932825082720ce28876e08302df01dec95f12a4e2f4725",
  "fact_account_id": "combined-fact-account:04e14859090816f63d0df56230abc191f393e4f6db48b3dbd7522aaa0cb0cc76",
  "event_account_id": "combined-event-account:642e25568c46ac9c8834c11d49e81828f4e6420abcec4f04e3b238ad1b41b94d",
  "source_index_id": "combined-lawyer-reading-source-index:37f1ada403adb578913ca06fcd4bf4ea4f21a015d3b157999a19aeec126cea4f",
  "layout_id": "combined-lawyer-reading-layout:874ab49382a10ed82931543b392261282ce145b4058602b4dff52909fb68d38b"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/tiffany-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/tiffany-negotiation-preview-20261019",
  "dealName": "Tiffany / LVMH",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/tiffany-negotiation-compiled-20261019/compiled.json",
    "sha256": "eae4d4b30c831d48e32713da86aee356db8c1a002b84db7c49bf41c1bfb62695"
  }
},boardTopicReview:require('../../server-data/tiffany-negotiation-board-topic-review-20261019.json')};
module.exports={registration,artifact};
