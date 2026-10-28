'use strict';
const {RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE}=require('./phase2-recent-meeting-occurrence-profile');
const {DEDICATED_MEETING_OWNER_PROCESS_PROFILE}=require('./phase2-dedicated-meeting-owner-profile');
const fs=require('node:fs'),path=require('node:path');
const {isDeepStrictEqual}=require('node:util');
const {loadLocalSourceBundle,COMBINED_BUNDLE_FILENAME}=require('./local-source-bundle');
const {PROPOSAL_ORIGIN_PROCESS_PROFILE}=require('./phase2-proposal-origin-profile');
const {REPORTED_OCCURRENCE_PROCESS_PROFILE}=require('./phase2-reported-occurrence-profile');
const {EXPANDED_CONTEXT_PROCESS_PROFILE}=require('./phase2-expanded-context-profile');
const {PARENTHESISED_OCCURRENCE_PROCESS_PROFILE}=require('./phase2-parenthesised-occurrence-profile');
const {selectRoleSourceEvidence,SCHEMA,EXTENDED_SCHEMA}=require('./role-source-evidence-selection');
const VERSION='ordinary-role-source-selection/1';
const EXTENDED_VERSION='ordinary-role-source-selection/2';
function deriveOrdinaryRoleSourceSelection({directory,extractionProfile,extractionPromptVersion,assessmentPartition,selectionVersion=VERSION}={}){
 const oldPolicy=extractionPromptVersion==='1.3.0'&&isDeepStrictEqual(extractionProfile,PROPOSAL_ORIGIN_PROCESS_PROFILE);
 const occurrencePolicy=['1.4.0','1.5.0'].includes(extractionPromptVersion)&&selectionVersion===EXTENDED_VERSION
   &&(!['2.13.0','2.14.0'].includes(extractionProfile?.version)||extractionPromptVersion==='1.5.0')
   &&[REPORTED_OCCURRENCE_PROCESS_PROFILE,EXPANDED_CONTEXT_PROCESS_PROFILE,PARENTHESISED_OCCURRENCE_PROCESS_PROFILE,RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE,DEDICATED_MEETING_OWNER_PROCESS_PROFILE]
     .some(profile=>isDeepStrictEqual(extractionProfile,profile));
 if(![VERSION,EXTENDED_VERSION].includes(selectionVersion)||assessmentPartition!=='DEVELOPMENT'
   ||(!oldPolicy&&!occurrencePolicy))throw Error('ORDINARY_ROLE_SOURCE_POLICY_INVALID');
 if(typeof directory!=='string'||!path.isAbsolute(directory))throw Error('ORDINARY_ROLE_SOURCE_DIRECTORY_INVALID');
 if(fs.existsSync(path.join(directory,COMBINED_BUNDLE_FILENAME)))throw Error('ORDINARY_ROLE_SOURCE_COMBINED_UNSUPPORTED');
 const loaded=loadLocalSourceBundle({directory}),{bundle}=loaded;
 const input={transaction_id:bundle.transaction_id,admission_set_id:bundle.admission_set_id,
   ordered_section:bundle.ordered_section,extraction_prompt_version:extractionPromptVersion};
 const receipt=selectRoleSourceEvidence({input,profile:extractionProfile,retrievalVersion:selectionVersion===VERSION?SCHEMA:EXTENDED_SCHEMA,admission:{
   sourceUnits:bundle.source_units,documentBytes:new Map([[loaded.document.document_id,loaded.readCanonicalBytes()]])}});
 if(receipt.state==='OVERFLOW_REFUSED')throw Error('ORDINARY_ROLE_SOURCE_OVERFLOW_REFUSED');
 if(!['EVIDENCE_SELECTED','NO_MATCH_ROLE_UNKNOWN'].includes(receipt.state))throw Error('ORDINARY_ROLE_SOURCE_STATE_INVALID');
 return {binding:{version:selectionVersion,selection_id:receipt.selection_id,
   persistent_source_evidence:structuredClone(receipt.persistent_source_evidence)},receipt};
}
function verifyOrdinaryRoleSourceSelection({selection,...input}={}){
 if(!selection||![VERSION,EXTENDED_VERSION].includes(selection.version)
   ||(input.selectionVersion!==undefined&&input.selectionVersion!==selection.version))throw Error('ORDINARY_ROLE_SOURCE_SELECTION_CHANGED');
 const result=deriveOrdinaryRoleSourceSelection({...input,selectionVersion:selection.version});
 if(!isDeepStrictEqual(selection,result.binding))throw Error('ORDINARY_ROLE_SOURCE_SELECTION_CHANGED');
 return result;
}
module.exports={VERSION,EXTENDED_VERSION,deriveOrdinaryRoleSourceSelection,verifyOrdinaryRoleSourceSelection};
