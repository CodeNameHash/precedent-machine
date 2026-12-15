'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
async function prepare(){
 const root=path.resolve(__dirname,'../..'),at=n=>path.join(root,'.extract-runs',n),pins={};
 const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
 const read=f=>{pins[f]=hash(f);return JSON.parse(fs.readFileSync(f));};
 const dir=at('tiffany-negotiation-context-extension-20261019'),basis=read(path.join(dir,'basis.json')),extension=read(path.join(dir,'extension.json')),previous=read(at('tiffany-reference-only-member-rebind-20261019/extension.json'));
 const inputHashes=read(path.join(dir,'input-hashes.json')),priorHashes=read(at('tiffany-reference-only-member-rebind-20261019/input-hashes.json'));
 assert.deepEqual(previous.changed_event_ids,['occurrence:796dc83aa3562d08bebb4595fae4393717c7962ccafbf6a777f6123bf6c4f6bb']);
 for(const id of previous.changed_event_ids){
  const old=previous.event_account.events.find(e=>e.event_id===id),next=extension.event_account.events.find(e=>e.event_id===id);assert(old&&next);
  for(const key of ['anchor','members','context','claims','membership_checks','presentation'])assert.deepEqual(next[key],old[key]);
 }
 const {extension_id,...body}=extension;assert.equal(extension_id,contentId('draft-correction-event-extension',body));
 const nextBody={...body,changed_event_ids:[...new Set([...previous.changed_event_ids,...extension.changed_event_ids])],reading_regeneration_predecessor:{extension_id,reference_rebind_file:at('tiffany-reference-only-member-rebind-20261019/extension.json'),reference_rebind_sha256:pins[at('tiffany-reference-only-member-rebind-20261019/extension.json')]}};
 assert.equal(nextBody.changed_event_ids.length,3);assert.equal(nextBody.event_account.events.length,192);assert.deepEqual(nextBody.deferred_record_ids,[]);
 const combined={extension_id:contentId('draft-correction-event-extension',nextBody),...nextBody},destination=at('tiffany-negotiation-combined-extension-20261019');assert(!fs.existsSync(destination));
 const hashes={...inputHashes,...priorHashes,...pins},verify=()=>{for(const [file,sha]of Object.entries(hashes))assert.equal(hash(file),sha);};verify();fs.mkdirSync(destination,{mode:0o700});
 for(const [name,value]of Object.entries({basis,extension:combined,'input-hashes':hashes}))fs.writeFileSync(path.join(destination,name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});verify();
 return require('./prepare-qts-material-reading.cjs').prepare({destination_name:'tiffany-negotiation-reading-preparation-20261019',extension_name:'tiffany-negotiation-combined-extension-20261019',changed_only:true,expected_event_count:3});
}
module.exports={prepare};if(require.main===module)prepare().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
