'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "tiffany-drafting-documents-background-20261019",
  "transaction_id": "bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa",
  "analysis_run_id": "analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc",
  "analysis_snapshot_id": "analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575",
  "source_bundle_id": "local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38",
  "reading_revision": "ec2268583db433e05780dd810bf597c79b50eb731d76e6d8a6b66046f050c960",
  "preview_id": "combined-lawyer-reading-preview:9deb13dcc1b3df08171db4b7420e7c501b2c919ab991efc20fe23b8a0a2b9cb3",
  "source_account_id": "ordinary-chronological-account:8a91e452a367ba98d939186f9dcd0e6afee2f605b8de4676017f73b6dc34a868",
  "fact_account_id": "combined-fact-account:6c494fefa28fb0f70b437550b95ed7221be5cf8e91aef8318f88163b9358970e",
  "event_account_id": "combined-event-account:34c917b6b138d6dea012400068fd7359eb5696c8dd2e105d371ab709904df144",
  "source_index_id": "combined-lawyer-reading-source-index:f5b88376c9df86f79807b95858293f00c7f23f0b96deaa057ba26d7b4895dd02",
  "layout_id": "combined-lawyer-reading-layout:5cc3ad435719dc5e7f436811078659b2938c6667c3f3cd2a2d0847f1e8f179e3"
});
const artifact={sourceDirectory:'.extract-runs/tiffany-selected-audit-source-package-20261019',previewDirectory:'.extract-runs/tiffany-drafting-document-preview-20261019',dealName:'Tiffany / LVMH',searchAvailable:true,compiled:{path:'.extract-runs/tiffany-drafting-document-compiled-20261019/compiled.json',sha256:'d50c4dc880d011dfb2fdebb52fa07a216ec5ab838c28b7d5476f9fd14d90438d'},boardTopicReview:require('../../server-data/tiffany-drafting-document-board-topic-review-20261019.json')};
module.exports={registration,artifact};
