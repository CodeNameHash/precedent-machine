'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "inphi-oct23-reports-20261019",
  "transaction_id": "abfdb4f5c776c89e00b5d2e2c669bada6951aaaec7d50aad0f3880da3d1e25df",
  "analysis_run_id": "analysis-run:f510d2da25eb9e7915d817a2ae464800d30c48e40274194ba265e420439d9a17",
  "analysis_snapshot_id": "analysis-snapshot:8136e3cb61d04b98da35ff86b32906c8b6694953b9bd8ee1fccba79bc2cf51c2",
  "source_bundle_id": "local-source-bundle:474379767ec0ece492bf038babc8409a90d29a71864590ade0294d4affb201dd",
  "reading_revision": "d2cbcd06bc0a8a080ba3110e9994763d004984b9e1f64f13ff5a4d67bbb18a17",
  "preview_id": "combined-lawyer-reading-preview:007659f97fa9d653bde7f62fd585622c8514b5a0604efb989d13cee87aeb8fd2",
  "source_account_id": "ordinary-chronological-account:c129d1fc1208de3d3ba6a66ed3a07ffeb5fd481d4588c1443ea32e3dc4b94675",
  "fact_account_id": "combined-fact-account:ab6f03631d7df5dab2652ec78a9ca169c82778237680cb7eef872c1722bba88c",
  "event_account_id": "combined-event-account:19efd014ee25050bd23b3190da512bedd7eb182dc851448778fd532644099a3d",
  "source_index_id": "combined-lawyer-reading-source-index:7895ea240adbbf735ce192c4ad9b012f4df5715b44533625bb32005063c10d69",
  "layout_id": "combined-lawyer-reading-layout:1525a969953353b684963261a1bcfa8cc779c33f38b921a588f34dae0ceca775"
});
const artifact={boardTopicReview:require('../../server-data/inphi-oct23-reports-board-topic-review-20261019.json'),...{
  "sourceDirectory": ".extract-runs/inphi-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/inphi-oct23-reports-preview-20261019",
  "dealName": "Inphi / Marvell",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/inphi-oct23-reports-compiled-20261019/compiled.json",
    "sha256": "b2ec4f28f8922c235257c46798986062081ff9780620882d7a87e73dd52e408f"
  },
  "ownedProposalHistory": {
    "schema": "owned-proposal-history-selection/1",
    "reading_revision": "d2cbcd06bc0a8a080ba3110e9994763d004984b9e1f64f13ff5a4d67bbb18a17",
    "entries": [
      {
        "event_id": "occurrence:6d8d7f72387d0d33f1ae83d2d12e8225deacda645f179a6d6de37657539b9e42",
        "detail_id": "combined-event-detail:a715f91330af0dc47be3ce9ec2b7dd1173238ab81f0cd7c5f66b679efec58d9d",
        "record_id": "draft-correction-record:3ac839f6f2188a3b9dfa05a8b8afb2f5d407efa27a9ece1ac42dbd3ba9c1389b"
      }
    ]
  }
}};
module.exports={registration,artifact};
