'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "tiffany-negotiation-activity-background-20261019",
  "transaction_id": "bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa",
  "analysis_run_id": "analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc",
  "analysis_snapshot_id": "analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575",
  "source_bundle_id": "local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38",
  "reading_revision": "886b166a3cdb3911bb95ef77f94f3949f3a710e8a72f55d7b54461b989196eb7",
  "preview_id": "combined-lawyer-reading-preview:3494f0106e6a926f98dcb01e6882bcafca1c446b89bdb8d4d743b256c7d61e50",
  "source_account_id": "ordinary-chronological-account:8a91e452a367ba98d939186f9dcd0e6afee2f605b8de4676017f73b6dc34a868",
  "fact_account_id": "combined-fact-account:6c494fefa28fb0f70b437550b95ed7221be5cf8e91aef8318f88163b9358970e",
  "event_account_id": "combined-event-account:34c917b6b138d6dea012400068fd7359eb5696c8dd2e105d371ab709904df144",
  "source_index_id": "combined-lawyer-reading-source-index:f5b88376c9df86f79807b95858293f00c7f23f0b96deaa057ba26d7b4895dd02",
  "layout_id": "combined-lawyer-reading-layout:c40a525871ea333bcb11a234622f528e298227ae5e18bd21cad9ba83319500f8"
});
const artifact={sourceDirectory:'.extract-runs/tiffany-selected-audit-source-package-20261019',previewDirectory:'.extract-runs/tiffany-negotiation-activity-preview-20261019',dealName:'Tiffany / LVMH',searchAvailable:true,compiled:{path:'.extract-runs/tiffany-negotiation-activity-compiled-20261019/compiled.json',sha256:'b571ffd3b1223b5d4173c4b00eb8ee27b96fbf12480788b76e039faad5305a17'},boardTopicReview:require('../../server-data/tiffany-negotiation-activity-board-topic-review-20261019.json')};
module.exports={registration,artifact};
