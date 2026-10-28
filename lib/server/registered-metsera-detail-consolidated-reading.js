'use strict';
const saved=require('../../server-data/metsera-detail-consolidated-local-20261027.json');
const {registration_id,...body}=saved.registration;
const registration=require('./registered-combined-reading-binding').createRegisteredCombinedReadingRegistration(body);
if(registration.registration_id!==registration_id)throw Error('LOCAL_PRESENTATION_REGISTRATION_INVALID');
module.exports={registration,artifact:saved.artifact,search:saved.search};
