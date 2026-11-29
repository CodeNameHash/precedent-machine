'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const registration=createRegisteredCombinedReadingRegistration({
  "schema": "storylines-registered-combined-reading/1.0.0",
  "selection_kind": "COMBINED_READING",
  "registration_key": "kcs-four-source-details-draft-20261019",
  "transaction_id": "56ca9940ad439c0da7ea6aafbd9d6a354bc091bafdbd904e72bee849d8cdf17b",
  "analysis_run_id": "analysis-run:4208eaec5b8a68f1da6f86896fca086842c4c2354c30ef31384815084356477e",
  "analysis_snapshot_id": "analysis-snapshot:d1371ae0b77e3fe3b102a3078358c4cc202babb77bd2ee7f74a6a1beea6a0294",
  "source_bundle_id": "local-source-bundle:dd87e4df886bb542d21f5b3bb86d6c35351fae50bce814e5eb8e7d89f51de9ac",
  "reading_revision": "b0d271cdab4575f2b16a3b25949eb1cfe42a2f48d789154c9e6d6d221ecb234f",
  "preview_id": "combined-lawyer-reading-preview:f6e4011f11ee497249add80bdf4e44bf048fe3097ab8a45be5a4f202a899a943",
  "source_account_id": "ordinary-chronological-account:53da17812ebf2f85f0c50b05523c87a991ad69aa6935895e5883c609a82a5d60",
  "fact_account_id": "combined-fact-account:271c01b3836a51fe9fa53986f40bf82d68c9bfea2315e7bf11fde5ad03cb4e54",
  "event_account_id": "combined-event-account:73d56ce5ba8fcb273ebbae621a5ff93914351594bfc348185d0939b421d286b9",
  "source_index_id": "combined-lawyer-reading-source-index:76d5788162310504d4f53f67487e3de07e9bff51066f11404eb3381953dbb5dc",
  "layout_id": "combined-lawyer-reading-layout:09763a1cc93329d3747fefbef374853e1e4e188fa519400c048327d15f18903a"
});
const artifact={
  "sourceDirectory": ".extract-runs/kcs-selected-audit-source-package-20261019",
  "previewDirectory": ".extract-runs/kcs-four-source-preview-20261019",
  "dealName": "Kansas City Southern / Canadian Pacific",
  "searchAvailable": true,
  "compiled": {
    "path": ".extract-runs/kcs-four-source-compiled-20261019/compiled.json",
    "sha256": "a2e348a26d3796d854f06aa716677ede0929189d33690ba6a4837dfed517ccf2"
  }
};
artifact.boardTopicReview=require('../../server-data/kcs-four-source-board-topic-review.json');
module.exports={registration,artifact};
