'use strict';
const {buildCompiledRegisteredReadingPackage:build}=require('../../lib/server/compiled-registered-reading');
const {loadReviewedCorrectionContext}=require('./load-reviewed-correction-context.cjs');
function buildCompiledRegisteredReadingPackage(input){
 return build({...input,loadReviewedCorrectionContext});
}
module.exports={buildCompiledRegisteredReadingPackage};
