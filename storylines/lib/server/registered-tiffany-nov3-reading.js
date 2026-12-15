'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "tiffany-nov3-background-20261019",
  "transaction_id": "bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa",
  "analysis_run_id": "analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc",
  "analysis_snapshot_id": "analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575",
  "source_bundle_id": "local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38",
  "reading_revision": "4b6ca568cf62f89ea96561724648250f4b1fbec5f57a22a967e3481daa8a2b0c",
  "preview_id": "combined-lawyer-reading-preview:0af3f245878e00ff5ae087cb5febf3d09b113bc9efa73bbbbf699a656adaf69b",
  "source_account_id": "ordinary-chronological-account:a21265abc1f450a791703cc95f2b90356d01da1ebaf959620368fa43fec4095d",
  "fact_account_id": "combined-fact-account:4b5c697b14fb356eb47029914907f8841109ed2772aa9627dd2bcc416c8e450d",
  "event_account_id": "combined-event-account:46f463f9c47f04a07541de377520db45393ae1e92943d6b0f1c9b448ca83e825",
  "source_index_id": "combined-lawyer-reading-source-index:ee3bcea5508ebb17eebc3712eaa51a822d844e295949a7132e73f102fd82e8df",
  "layout_id": "combined-lawyer-reading-layout:67937d2545c8f4c82d6a98dbea1e941a80ab9b522d3e75d5816f0929a1ba2359"
});
const artifact={sourceDirectory:'.extract-runs/tiffany-selected-audit-source-package-20261019',previewDirectory:'.extract-runs/tiffany-nov3-preview-20261019',dealName:'Tiffany / LVMH',searchAvailable:true,compiled:{path:'.extract-runs/tiffany-nov3-compiled-20261019/compiled.json',sha256:'7a0224f31817388f2a43b8b01638f485628ede306c6dfbb0a0207b0a1e8df30c'},boardTopicReview:require('../../server-data/tiffany-nov3-board-topic-review-20261019.json')};
module.exports={registration,artifact};
