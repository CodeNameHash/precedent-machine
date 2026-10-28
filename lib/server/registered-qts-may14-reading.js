'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "qts-may14-restored-20261019",
  "transaction_id": "45362c30ac48292dc103365c0e733f88110a55a99de22b5c8043b00888e63117",
  "analysis_run_id": "analysis-run:91403234ae54a8b2726490ecb3cc52515a54c9de89f0b637f5ad12412b2a3114",
  "analysis_snapshot_id": "analysis-snapshot:1d8b6ffb3e47f7cac9fc8935ea59001182d424732f2da6181275bcabbc614c28",
  "source_bundle_id": "local-source-bundle:af5368153cccb91fd6dd6de9a3fcb92dbe78b1f01335c76c73cfb28d974862a2",
  "reading_revision": "e26ed4c343bec74def4b928281833161a2b8aa2a3e979725a5568276a27d2c04",
  "preview_id": "combined-lawyer-reading-preview:d323c36575fb67ad2394706b6b3a59f14fc9d28ad908493b3aa66b75e71e041d",
  "source_account_id": "ordinary-chronological-account:5d1496de3c26fcb9d40267eccb18f347c242f06c3ad3d93be68bbd732cc5e848",
  "fact_account_id": "combined-fact-account:bcc1a9a193e207e313e27eebe4a11f992db7926feb4bcb94ce572f60ebd54bcd",
  "event_account_id": "combined-event-account:c5f5dc905cc544a905fe6b043f774be4363a1222c124f6ecf27341b57f69fa68",
  "source_index_id": "combined-lawyer-reading-source-index:a5350c2803dce4d3d3b902162a4153bf11b574270af73523354a784036e71853",
  "layout_id": "combined-lawyer-reading-layout:b895d78ade64d432af038139d0004c92b1dd528078f0a6f38659d63aca2e3e0d"
});
const artifact={boardTopicReview:require('../../server-data/qts-may14-restored-board-topic-review-20261019.json'),...{
  "sourceDirectory": ".extract-runs/qts-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/qts-may14-restored-preview-20261019",
  "dealName": "QTS / Blackstone",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/qts-may14-restored-compiled-20261019/compiled.json",
    "sha256": "ab9e02342a0ee55fbd1397d5051bd65326d13bae66bc59fa8c1af2a13700b728"
  }
}};
module.exports={registration,artifact};
