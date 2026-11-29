'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {loadCompletedDealCatalogue}=require('../lib/server/completed-deal-catalogue');
const {loadCompanyProfiles}=require('../lib/server/completed-company-profiles');
const {compile,sourceHashes,validate}=require('../lib/server/compiled-company-profiles');
const intake=require('../server-data/acquisition-intake.json');
async function main(){
  const [action,...extra]=process.argv.slice(2);assert(['write','check'].includes(action)&&!extra.length);
  const hashes=sourceHashes(),catalogue=await loadCompletedDealCatalogue();
  const profiles=await loadCompanyProfiles({useCompiled:false});
  assert.deepEqual(sourceHashes(),hashes,'Company source code changed during compilation');
  assert.deepEqual(await loadCompletedDealCatalogue(),catalogue,'Company catalogue changed during compilation');
  const snapshot=compile({catalogue,intake,profiles,hashes});
  assert.deepEqual(validate(snapshot,{catalogue,intake,hashes}),profiles);
  const file=path.join(process.cwd(),'server-data/compiled-company-profiles.json');
  if(action==='check')assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),snapshot);
  else fs.writeFileSync(file,JSON.stringify(snapshot)+'\n',{mode:0o644});
  console.log(JSON.stringify({action,companies:profiles.companies.length,available_deals:profiles.availableDeals,
    unavailable_deals:profiles.unavailableDeals.length,bytes:Buffer.byteLength(JSON.stringify(snapshot)),sha256:snapshot.sha256}));
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;});
