'use strict';
const {createRegisteredCombinedReadingRegistration}=require('./registered-combined-reading-binding');
const prior=require('./registered-tiffany-drafting-document-reading');
const {registration_id:oldId,...body}=prior.registration;
const registration=createRegisteredCombinedReadingRegistration({...body,
 registration_key:'tiffany-activity-periods-background-20261019',
 reading_revision:'1fa23f955d03f43231e8d3c53ff2bcc367108649204b6e8d44e758f39e7b64ad',
 preview_id:'combined-lawyer-reading-preview:932ffc68f70c22e514b90545658bc7990c5d49131d03ef4663b956975e9ea724',
 layout_id:'combined-lawyer-reading-layout:2796d2cc4625af8415eba719e84d6b61f1c9b61bd5d5e85b9aba984fb0f6b2de'});
const artifact={...prior.artifact,previewDirectory:'.extract-runs/tiffany-activity-periods-preview-20261019',compiled:{path:'.extract-runs/tiffany-activity-periods-compiled-20261019/compiled.json',sha256:'3e67cf34ef7ab83b82baef92167481b28d5a59bc79ad20091a5634489b313601'},boardTopicReview:require('../../server-data/tiffany-activity-periods-board-topic-review-20261019.json')};
module.exports={registration,artifact};
