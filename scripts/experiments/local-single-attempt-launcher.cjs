'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const CONFIG = 'model_providers.storylines_single_attempt={name="OpenAI single attempt",wire_api="responses",requires_openai_auth=true,request_max_retries=0,stream_max_retries=0,supports_websockets=false}';
function singleAttemptArguments(args) {
  if (!Array.isArray(args) || args.some(value => typeof value !== 'string')
    || args[0] !== 'exec' || args.at(-1) !== '-'
    || args.filter(value => value === '--output-last-message').length !== 1
    || !path.isAbsolute(args[args.indexOf('--output-last-message') + 1] || '')
    || args.some(value => /model_provider|request_max_retries|stream_max_retries/.test(value))) {
    throw Error('LOCAL_SINGLE_ATTEMPT_ARGUMENTS_INVALID');
  }
  return [args[0], '-c', 'model_provider="storylines_single_attempt"', '-c', CONFIG, ...args.slice(1)];
}
function launcherSource({ binary, binarySha256, nodeBinary = process.execPath } = {}) {
  if (!path.isAbsolute(binary || '') || !/^[a-f0-9]{64}$/.test(binarySha256 || '')
    || !path.isAbsolute(nodeBinary) || /[\r\n]/.test(nodeBinary)) throw Error('LOCAL_SINGLE_ATTEMPT_CONFIG_INVALID');
  return `#!${nodeBinary}
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawn}=require('node:child_process');
const binary=${JSON.stringify(binary)},expected=${JSON.stringify(binarySha256)},CONFIG=${JSON.stringify(CONFIG)};
const singleAttemptArguments=${singleAttemptArguments.toString()};
try {
 const stat=fs.lstatSync(binary);
 if(!stat.isFile()||stat.isSymbolicLink()||fs.realpathSync(binary)!==binary||crypto.createHash('sha256').update(fs.readFileSync(binary)).digest('hex')!==expected)throw Error('LOCAL_SINGLE_ATTEMPT_BINARY_CHANGED');
 const args=singleAttemptArguments(process.argv.slice(2)),child=spawn(binary,args,{stdio:'inherit',env:process.env});
 const handlers=new Map(['SIGTERM','SIGINT','SIGHUP'].map(signal=>{const handler=()=>child.kill(signal);process.on(signal,handler);return [signal,handler];}));
 child.on('error',error=>{console.error(error.message);process.exitCode=126;});
 child.on('exit',(code,signal)=>{for(const [name,handler] of handlers)process.removeListener(name,handler);if(signal)process.kill(process.pid,signal);else process.exitCode=code===null?126:code;});
}catch(error){console.error(error.message);process.exitCode=126;}
`;
}
function writeLauncher(file, binary) {
  binary = fs.realpathSync(binary);
  const binarySha256 = crypto.createHash('sha256').update(fs.readFileSync(binary)).digest('hex');
  fs.writeFileSync(file, launcherSource({ binary, binarySha256 }), { flag: 'wx', mode: 0o700 });
  return { binary, binary_sha256: binarySha256, launcher: file,
    launcher_sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') };
}
module.exports = { singleAttemptArguments, launcherSource, writeLauncher };
