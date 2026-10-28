'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "taleo-reported-quotation-background-20261019",
  "transaction_id": "84f881bb76b43b842533c1cbf19b5d924e319e4a5c948bb04776b5ab4968694c",
  "analysis_run_id": "analysis-run:23a7ec9a788a5705bffc6ccaf75c963b974dcf0e6fff0e6dbe3610415be955db",
  "analysis_snapshot_id": "analysis-snapshot:51ea26da8518fb3cafb74e650311e8dcf4939ec6131ae486e84aa07f6318e01e",
  "source_bundle_id": "local-source-bundle:92aa9ff3d5f57f15967aa2dbc7af1835274fd3cd22a1f906c362e88db60df9d2",
  "reading_revision": "f5b7f6f4947034234e738caad63addde8cbc2c6b1d4c93bc223475fc9cbba373",
  "preview_id": "combined-lawyer-reading-preview:3325a49370c68bccc97b4ee18ddcc252f35c99a994f3d001710456a93c417712",
  "source_account_id": "ordinary-chronological-account:4c8836c81fc1bf36f67f5eee8bd4ed360e52c91f0b4662072e7e5211381f85ca",
  "fact_account_id": "combined-fact-account:fae33d082420737dd9e441e83943cf78d1b16b98978e87c91965ffc96e15120f",
  "event_account_id": "combined-event-account:248d46c731af78de23c06955f413a8b47c02dd2ada8dcdee97de7e6da16fd3a7",
  "source_index_id": "combined-lawyer-reading-source-index:7c45a6a5912c5d8607a673a32b5dc23cefa68161e934d58cfd9127baa4d9a8ba",
  "layout_id": "combined-lawyer-reading-layout:2243753a75657719efeab587e5ec4c649f952abb95f388b30c03b6daa9fce91c"
});
const artifact={sourceDirectory:'.extract-runs/taleo-selected-audit-source-package-20261019',previewDirectory:'.extract-runs/taleo-reported-quotation-preview-20261019',dealName:'Taleo / Oracle',searchAvailable:true,boardTopicReview:require('../../server-data/taleo-reported-quotation-board-topic-review-20261019.json'),compiled:{path:'.extract-runs/taleo-reported-quotation-compiled-20261019/compiled.json',sha256:'cefdbc32dc3797e99c289d42303ca5d1afdbc005cc28435972aac9e62f17a257'}};
module.exports={registration,artifact};
