'use strict';
const saved=require('../../server-data/metsera-board-detail-consolidated-local-20261027.json');
const {registration_id,...body}=saved.registration;
const registration=require('./registered-combined-reading-binding').createRegisteredCombinedReadingRegistration(body);
if(registration.registration_id!==registration_id
  ||saved.search.registration_id!==registration_id
  ||saved.search.reading_revision!==registration.reading_revision)throw Error('LOCAL_BOARD_PRESENTATION_REGISTRATION_INVALID');
module.exports={registration,artifact:saved.artifact,search:saved.search};
