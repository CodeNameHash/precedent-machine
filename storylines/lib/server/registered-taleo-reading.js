'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',
  registration_key:'taleo-reviewed-background-descendant-20261019',
  transaction_id:'84f881bb76b43b842533c1cbf19b5d924e319e4a5c948bb04776b5ab4968694c',
  analysis_run_id:'analysis-run:23a7ec9a788a5705bffc6ccaf75c963b974dcf0e6fff0e6dbe3610415be955db',
  analysis_snapshot_id:'analysis-snapshot:51ea26da8518fb3cafb74e650311e8dcf4939ec6131ae486e84aa07f6318e01e',
  source_bundle_id:'local-source-bundle:92aa9ff3d5f57f15967aa2dbc7af1835274fd3cd22a1f906c362e88db60df9d2',
  reading_revision:'40684b46e307b9879ade9d6300c591ba7cc0cd3cca186c32206705cc3088fd47',
  preview_id:'combined-lawyer-reading-preview:7a4381b10852ac9340a1e1f0e5ec0664c58bbed6016139a42193adada63be9bb',
  source_account_id:'ordinary-chronological-account:a3705e87b14395ec1236b7aaac0dbfd099ba2f4c18c2fac29de67898e1582f35',
  fact_account_id:'combined-fact-account:0c50a4e61f30de3b68303c0115f9eb8995d9248958c8cb8528b2947214821444',
  event_account_id:'combined-event-account:ef8ca803d6ee1a04982915f9756852339064fcb6381cd4b3ca67b7f33d7e9198',
  source_index_id:'combined-lawyer-reading-source-index:50b944879655e59b3546d114114d13f84a75488a1f52e8907820d71c482a27c9',
  layout_id:'combined-lawyer-reading-layout:f85aa4e718be388458800e0dd85de7141fd65d3b5c525ebed6b95402c1899091'
});
const artifact={sourceDirectory:'.extract-runs/taleo-selected-audit-source-package-20261019',
  previewDirectory:'.extract-runs/taleo-background-descendant-preview-20261019',dealName:'Taleo / Oracle',searchAvailable:true,
  compiled:{path:'.extract-runs/taleo-background-descendant-compiled-20261019/compiled.json',
    sha256:'2dbb0c79e012b76a411270a2b781d02fdd56c90a3bf61fcda95f6f509983ad37'}};
module.exports={registration,artifact};
