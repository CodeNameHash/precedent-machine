'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {TextDecoder}=require('node:util');
const {requestFor,validateResult}=require('./run-metsera-full-background.cjs');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const SCHEMA='extraction-closing-brace-recovery/1';
const SUFFIXES=['.recovered-final.txt','.recovered-transport.json','.recovered-parsed.json','.result.json','.recovery.json'];

function insertClosingBraces({original,expectedOriginalSha256,offsets,expectedRepairedSha256}) {
  assert(Buffer.isBuffer(original),'RECOVERY_BYTES_REQUIRED');
  assert(/^[a-f0-9]{64}$/.test(expectedOriginalSha256)&&hash(original)===expectedOriginalSha256,'RECOVERY_ORIGINAL_HASH_MISMATCH');
  assert(/^[a-f0-9]{64}$/.test(expectedRepairedSha256),'RECOVERY_REPAIRED_HASH_REQUIRED');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(original);
  assert.throws(()=>JSON.parse(text),SyntaxError,'RECOVERY_ORIGINAL_ALREADY_VALID');
  assert(Array.isArray(offsets)&&offsets.length>0&&offsets.every((n,i)=>Number.isSafeInteger(n)
    &&n>=0&&n<original.length&&(i===0||n>offsets[i-1])),'RECOVERY_OFFSETS_INVALID');
  const wanted=new Set(offsets);let inString=false,escaped=false;
  for(let i=0;i<original.length;i++) {
    if(wanted.has(i)) {
      assert(!inString,'RECOVERY_INSERTION_INSIDE_STRING');
      const tail=original.subarray(i).toString('utf8');
      assert(/^,\s*\{"structural_group_id"\s*:/.test(tail)||/^\]\s*\}\s*$/.test(tail),'RECOVERY_GROUP_BOUNDARY_REQUIRED');
    }
    const byte=original[i];
    if(inString){if(escaped)escaped=false;else if(byte===92)escaped=true;else if(byte===34)inString=false;}
    else if(byte===34)inString=true;
  }
  const chunks=[];let prior=0;
  for(const offset of offsets){chunks.push(original.subarray(prior,offset),Buffer.from('}'));prior=offset;}
  chunks.push(original.subarray(prior));const repaired=Buffer.concat(chunks);
  assert.equal(hash(repaired),expectedRepairedSha256,'RECOVERY_REPAIRED_HASH_MISMATCH');
  JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(repaired));
  return repaired;
}

function repairedTransport(transport,original,repaired) {
  assert.equal(transport.exitCode,0,'RECOVERY_TRANSPORT_FAILED');
  assert.throws(()=>parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',
    nativeFinalResponse:original,nativeFinalRequired:true}),
  error=>error.message==='CODEX_CLI_FINAL_JSON_INVALID','RECOVERY_FAILURE_CLASS_MISMATCH');
  let matched=0;
  const stdout=transport.stdout.split(/(\r?\n)/).map(line=>{
    if(!line||/^\r?\n$/.test(line))return line;
    const event=JSON.parse(line);
    if(event.type==='item.completed'&&event.item?.type==='agent_message'&&event.item.text===original){
      matched++;return JSON.stringify({...event,item:{...event.item,text:repaired}});
    }
    return line;
  }).join('');
  assert.equal(matched,1,'RECOVERY_FINAL_MESSAGE_AMBIGUOUS');
  return {...transport,stdout};
}

function readFile(directory,name) {
  const file=path.join(directory,name),stat=fs.lstatSync(file);
  assert(stat.isFile()&&!stat.isSymbolicLink(),'RECOVERY_REGULAR_FILE_REQUIRED');
  return fs.readFileSync(file);
}

function prepareRecovery({directory,role,expectedOriginalSha256,offsets,expectedRepairedSha256}) {
  assert(/^source-\d+-\d+$/.test(role),'RECOVERY_ROLE_INVALID');
  const stat=fs.lstatSync(directory);assert(stat.isDirectory()&&!stat.isSymbolicLink(),'RECOVERY_DIRECTORY_INVALID');
  const names=['inputs.json',...['.request.json','.reservation.json','.transport.json','.final.txt','.failure.json'].map(s=>role+s)];
  const bytes=Object.fromEntries(names.map(name=>[name,readFile(directory,name)]));
  const json=name=>JSON.parse(bytes[name]);
  const input=json('inputs.json'),request=json(role+'.request.json'),reservation=json(role+'.reservation.json');
  assert.equal(hash(bytes['inputs.json']),reservation.source_inputs_sha256,'RECOVERY_INPUT_CHANGED');
  assert.equal(hash(bytes[role+'.request.json']),reservation.request_sha256,'RECOVERY_REQUEST_CHANGED');
  assert.deepEqual(request,requestFor(input,role),'RECOVERY_REQUEST_REBUILD_MISMATCH');
  assert.equal(json(role+'.failure.json').error,'CODEX_CLI_FINAL_JSON_INVALID','RECOVERY_FAILURE_CLASS_MISMATCH');
  const repaired=insertClosingBraces({original:bytes[role+'.final.txt'],expectedOriginalSha256,offsets,expectedRepairedSha256});
  const transport=repairedTransport(json(role+'.transport.json'),bytes[role+'.final.txt'].toString('utf8'),repaired.toString('utf8'));
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:repaired.toString('utf8'),nativeFinalRequired:true});
  const checked=validateResult(input,role,parsed.output,request);
  assert.equal(checked.fact_acceptance,false,'RECOVERY_FACT_ACCEPTANCE_REFUSED');
  const result={...parsed,...checked,elapsed_ms:transport.elapsed_ms,fact_acceptance:false};
  const artifacts={
    [role+'.recovered-final.txt']:repaired,
    [role+'.recovered-transport.json']:Buffer.from(JSON.stringify(transport)),
    [role+'.recovered-parsed.json']:Buffer.from(JSON.stringify(parsed)),
    [role+'.result.json']:Buffer.from(JSON.stringify(result))
  };
  const body={schema:SCHEMA,role,original_sha256:expectedOriginalSha256,repaired_sha256:expectedRepairedSha256,
    original_utf8_byte_offsets:offsets,inserted_ascii:'}',inserted_byte_count:offsets.length,semantic_bytes_changed:0,
    original_file_sha256:Object.fromEntries(names.map(name=>[name,hash(bytes[name])])),
    recovered_file_sha256:Object.fromEntries(Object.entries(artifacts).map(([name,value])=>[name,hash(value)])),
    validation:'UNCHANGED_VALIDATOR_PASS',provider_calls:0,fact_acceptance:false};
  const receipt={...body,receipt_sha256:hash(JSON.stringify(body))};
  artifacts[role+'.recovery.json']=Buffer.from(JSON.stringify(receipt));
  return {artifacts,receipt,parsed,checked,result};
}

function recover(options) {
  for(const suffix of SUFFIXES)assert(!fs.existsSync(path.join(options.directory,options.role+suffix)),'RECOVERY_OUTPUT_EXISTS');
  const prepared=prepareRecovery(options);
  for(const [name,bytes]of Object.entries(prepared.artifacts)) {
    const fd=fs.openSync(path.join(options.directory,name),'wx',0o400);
    try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  }
  const fd=fs.openSync(options.directory,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  return prepared.receipt;
}

function verifyRecovery({directory,role}) {
  assert(/^source-\d+-\d+$/.test(role),'RECOVERY_ROLE_INVALID');
  const receipt=JSON.parse(readFile(directory,role+'.recovery.json'));
  assert.equal(receipt.schema,SCHEMA,'RECOVERY_SCHEMA_INVALID');
  assert.equal(receipt.role,role,'RECOVERY_ROLE_MISMATCH');
  const prepared=prepareRecovery({directory,role,expectedOriginalSha256:receipt.original_sha256,
    offsets:receipt.original_utf8_byte_offsets,expectedRepairedSha256:receipt.repaired_sha256});
  assert.deepEqual(receipt,prepared.receipt,'RECOVERY_RECEIPT_CHANGED');
  for(const [name,expected]of Object.entries(prepared.artifacts)) {
    assert.equal(fs.lstatSync(path.join(directory,name)).mode&0o222,0,'RECOVERY_OUTPUT_NOT_IMMUTABLE');
    assert(readFile(directory,name).equals(expected),'RECOVERY_SAVED_OUTPUT_CHANGED');
  }
  return {receipt,parsed:prepared.parsed,checked:prepared.checked,result:prepared.result};
}

module.exports={insertClosingBraces,repairedTransport,prepareRecovery,recover,verifyRecovery};
if(require.main===module) {
  const [directory,role,expectedOriginalSha256,expectedRepairedSha256,offsets,...extra]=process.argv.slice(2);
  assert.equal(extra.length,0,'Use directory role original-sha256 repaired-sha256 offsets-json');
  const receipt=recover({directory:path.resolve(directory),role,expectedOriginalSha256,expectedRepairedSha256,offsets:JSON.parse(offsets)});
  console.log(JSON.stringify(receipt));
}
