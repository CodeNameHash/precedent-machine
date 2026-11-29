'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "tiffany-meeting-discussion-background-20261019",
  "transaction_id": "bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa",
  "analysis_run_id": "analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc",
  "analysis_snapshot_id": "analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575",
  "source_bundle_id": "local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38",
  "reading_revision": "48402ff2e7803d2c513c1e75ecda9abade1323c88729b7d1716dcf1a3d5983e1",
  "preview_id": "combined-lawyer-reading-preview:28ca873e5ea69988291a1f7a251ec2bb83bbbcb64ac64aa4492b5eecc0b38538",
  "source_account_id": "ordinary-chronological-account:474dce4f45e3711effc9708e6a244fcf7a8f498f81b466ed64d8cdf6771391fd",
  "fact_account_id": "combined-fact-account:a591d963aebcf4c14a510a1fe667bff6f41bc0c2d8392c3120b6b50db1edfc07",
  "event_account_id": "combined-event-account:1b6d992100a512f5632978095e179a6d52ecf230fe104f6dbc2cfc2bd13b0e11",
  "source_index_id": "combined-lawyer-reading-source-index:9bfee4fd1085f6bddad01bc1f3927813f894f3334a1788a567f30ba52c37348f",
  "layout_id": "combined-lawyer-reading-layout:30215f285abb63bf5eaff9051cdda695c0f443cb75f86473cf3969d6705e1b23"
});
const artifact={...{
  "sourceDirectory": ".extract-runs/tiffany-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/tiffany-meeting-discussion-preview-20261019",
  "dealName": "Tiffany / LVMH",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/tiffany-meeting-discussion-compiled-20261019/compiled.json",
    "sha256": "1e59f82257315e41e5e3ba5d56905ba43cca49e91d926718da8435ad06393cf3"
  }
},
 boardTopicReview:require('../../server-data/tiffany-meeting-discussion-board-topic-review-20261019.json')};
module.exports={registration,artifact};
