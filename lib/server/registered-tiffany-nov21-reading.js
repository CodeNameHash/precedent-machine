'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "tiffany-nov21-background-20261019",
  "transaction_id": "bb45e1fbb3160dfd941cd0ddb898d30909e65d5e2ea54a4245791ae836e707aa",
  "analysis_run_id": "analysis-run:bdc7f6f3c53b2a67e44ddc1abeb3fdbf6fe225c1d50dbda199da055d7ed9ecdc",
  "analysis_snapshot_id": "analysis-snapshot:d47ab3209aac662dc5fc7b20a5811d96dfbfbadfe7555b37e6c066437579b575",
  "source_bundle_id": "local-source-bundle:510c564b63b72bb5d34331bf4490cb472147e6c07e24ac88e6682d4d01c68c38",
  "reading_revision": "31216a24fe7108f2e198ab04bdfd0b590f8892c5e1b2705ba7327e1e5323469f",
  "preview_id": "combined-lawyer-reading-preview:dda1ea22763be79c929474c98317738c07e9f8878c220bf20ddfb5c367ba4bb4",
  "source_account_id": "ordinary-chronological-account:fa82f590ad0629ffd99d7e1192bfd9cd4e6861ac77c8f621b00541075973c0d7",
  "fact_account_id": "combined-fact-account:ec459acecd005c143cab946ebdb9128da41b2a5df48f684732a5bc7ceb37f664",
  "event_account_id": "combined-event-account:7a1491f65d58a4319dcad8bef25b6c304e3a9a7a2c339818aa73c3aaec042ab1",
  "source_index_id": "combined-lawyer-reading-source-index:9c66b6211d736d72884abfd59264882c506aa8d7976c28a9547e85ad5fa56d64",
  "layout_id": "combined-lawyer-reading-layout:dc72f678a50846b0a9bf0794be9baa5c702e13326f1b47384eeba242c2bbf2c9"
});
const artifact={sourceDirectory:'.extract-runs/tiffany-selected-audit-source-package-20261019',previewDirectory:'.extract-runs/tiffany-nov21-preview-20261019',dealName:'Tiffany / LVMH',searchAvailable:true,compiled:{path:'.extract-runs/tiffany-nov21-compiled-20261019/compiled.json',sha256:'94d9bcc167ea534def37506ac32408ae1fb180fead6698b0cbd524f977ededdd'},boardTopicReview:require('../../server-data/tiffany-nov21-board-topic-review-20261019.json')};
module.exports={registration,artifact};
