'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "taleo-advice-restored-background-20261019",
  "transaction_id": "84f881bb76b43b842533c1cbf19b5d924e319e4a5c948bb04776b5ab4968694c",
  "analysis_run_id": "analysis-run:23a7ec9a788a5705bffc6ccaf75c963b974dcf0e6fff0e6dbe3610415be955db",
  "analysis_snapshot_id": "analysis-snapshot:51ea26da8518fb3cafb74e650311e8dcf4939ec6131ae486e84aa07f6318e01e",
  "source_bundle_id": "local-source-bundle:92aa9ff3d5f57f15967aa2dbc7af1835274fd3cd22a1f906c362e88db60df9d2",
  "reading_revision": "56d2e14139c0445c89d9aa80a87cff206f111d6e014b7abf2086ae6d53546dea",
  "preview_id": "combined-lawyer-reading-preview:4742641f64cacb0715d8257e14411ddee5f442c1f6bd34c3f22e010839a44571",
  "source_account_id": "ordinary-chronological-account:4c8836c81fc1bf36f67f5eee8bd4ed360e52c91f0b4662072e7e5211381f85ca",
  "fact_account_id": "combined-fact-account:fae33d082420737dd9e441e83943cf78d1b16b98978e87c91965ffc96e15120f",
  "event_account_id": "combined-event-account:949edcad2747f5d48b6f3b1d295be63d51ec44b13ddd1132626ee660ea3539b6",
  "source_index_id": "combined-lawyer-reading-source-index:7c45a6a5912c5d8607a673a32b5dc23cefa68161e934d58cfd9127baa4d9a8ba",
  "layout_id": "combined-lawyer-reading-layout:086933fd98d5684aeef528e70a9f023fef2354f1e50baa1657eef6cde57a3852"
});
const artifact={sourceDirectory:'.extract-runs/taleo-selected-audit-source-package-20261019',previewDirectory:'.extract-runs/taleo-advice-restored-preview-20261019',dealName:'Taleo / Oracle',searchAvailable:true,compiled:{path:'.extract-runs/taleo-advice-restored-compiled-20261019/compiled.json',sha256:'03cce3eaf8e106c91c29768f43f8c7ed3db0d724cce8675100fd53b3e9913fd9'}};
module.exports={registration,artifact};
