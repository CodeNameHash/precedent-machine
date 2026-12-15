'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const SCHEMA='compiled-company-profiles/1';
const SOURCE_FILES=[
  'lib/server/compiled-company-profiles.js','lib/server/completed-company-profiles.js',
  'lib/server/completed-deal-catalogue.js','lib/server/completed-reading-packages.js',
  'lib/server/combined-event-detail.js','lib/server/lawyer-process-view-summary.js',
  'lib/server/combined-proposal-source-context.js','lib/server/combined-calculation-associations.js',
  'lib/server/combined-semantic-review.js','lib/storylines/phase2-reported-calculation-profile.js',
  'lib/storylines/lawyer-reading-demand-contract.js',
  'lib/server/combined-event-proposal-selection.js','lib/server/compiled-registered-reading.js',
  'lib/server/registered-combined-reading-runtime.js',
  'lib/storylines/company-identity.js','lib/storylines/presentation-party-name.js',
  'lib/storylines/acquisition-proposal-scope.js','lib/storylines/process-bid-movement.js',
  'lib/storylines/process-bid-evidence.js','lib/storylines/process-bid-sequence.js',
  'lib/storylines/process-upfront-price.js',
  'lib/storylines/lawyer-proposal-chart.js','lib/storylines/consideration-breakdown.js',
  'lib/storylines/negotiation-display.js',
  'server-data/completed-reading-packages.json','server-data/completed-deal-catalogue.json',
  'server-data/inphi-compiled-reader-pin.json'
];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const digest=value=>sha(JSON.stringify(value));
function sourceHashes(root=require('../root').storylinesRoot()){
  return Object.fromEntries(SOURCE_FILES.map(file=>[file,sha(fs.readFileSync(path.join(root,file)))]));
}
function inputs(catalogue,intake,hashes){return {catalogue,intake_sha256:digest(intake),source_hashes:hashes};}
function validProfiles(profiles){
  return profiles?.humanReview==='NOT_REVIEWED'&&Number.isSafeInteger(profiles.availableDeals)&&profiles.availableDeals>=0
    &&Array.isArray(profiles.unavailableDeals)&&Array.isArray(profiles.companies)
    &&new Set(profiles.companies.map(row=>row.id)).size===profiles.companies.length
    &&profiles.companies.every(row=>typeof row.id==='string'&&typeof row.name==='string'&&Array.isArray(row.deals)
      &&row.counts?.rivalToppings===null&&Object.entries(row.counts).every(([key,n])=>key==='rivalToppings'||Number.isSafeInteger(n)&&n>=0));
}
function compile({catalogue,intake,profiles,hashes=sourceHashes()}){
  if(!validProfiles(profiles))throw Error('COMPANY_SNAPSHOT_PROFILES_INVALID');
  const ready=catalogue.deals.filter(row=>row.state==='ready');
  if(profiles.availableDeals!==ready.length||profiles.unavailableDeals.some(row=>ready.some(deal=>deal.key===row.key)))
    throw Error('COMPANY_SNAPSHOT_READY_DEAL_UNAVAILABLE');
  const body={schema:SCHEMA,inputs:inputs(catalogue,intake,hashes),profiles};
  return {...body,sha256:digest(body)};
}
function validate(snapshot,{catalogue,intake,hashes=sourceHashes()}){
  if(!snapshot||Object.keys(snapshot).sort().join(',')!=='inputs,profiles,schema,sha256'||snapshot.schema!==SCHEMA
    ||!validProfiles(snapshot.profiles)||!isDeepStrictEqual(snapshot.inputs,inputs(catalogue,intake,hashes)))return null;
  const {sha256,...body}=snapshot;
  if(!/^[a-f0-9]{64}$/.test(sha256||'')||digest(body)!==sha256)return null;
  try{if(!isDeepStrictEqual(compile({catalogue,intake,profiles:snapshot.profiles,hashes}),snapshot))return null;}catch{return null;}
  return structuredClone(snapshot.profiles);
}
// The parsed snapshot stays private. Re-read the bytes and source hashes so a
// long-lived worker also detects edits and replacements between requests.
let cachedSnapshot = null;

function load({ catalogue, intake }) {
  try {
    const root = require('../root').storylinesRoot();
    const bytes = fs.readFileSync(path.join(root, 'server-data/compiled-company-profiles.json'));
    const hashes = sourceHashes(root);
    if (cachedSnapshot && bytes.equals(cachedSnapshot.bytes)
      && isDeepStrictEqual(cachedSnapshot.inputs, inputs(catalogue, intake, hashes))) {
      return structuredClone(cachedSnapshot.profiles);
    }
    cachedSnapshot = null;
    const snapshot = JSON.parse(bytes.toString('utf8'));
    const result = validate(snapshot, { catalogue, intake, hashes });
    if (result) cachedSnapshot = { bytes, inputs: snapshot.inputs, profiles: snapshot.profiles };
    return result;
  } catch {
    cachedSnapshot = null;
    return null;
  }
}
module.exports={SOURCE_FILES,sourceHashes,compile,validate,load};
