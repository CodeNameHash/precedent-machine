'use strict';
const fs=require('node:fs');
const path=require('node:path');

function node(file){try{const stat=fs.lstatSync(file);return{dev:stat.dev,ino:stat.ino};}catch{return null;}}
function same(file,owned){const current=node(file);return !!current&&current.dev===owned.dev&&current.ino===owned.ino;}
function removeOwned(directory,ownedFiles,ownedDirectory){
  for(const [file,owned]of [...ownedFiles].reverse())if(same(file,owned))fs.unlinkSync(file);
  if(same(directory,ownedDirectory)){try{fs.rmdirSync(directory);}catch(error){if(error.code!=='ENOTEMPTY')throw error;}}
}
function writeExclusive(file,bytes){
  const descriptor=fs.openSync(file,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o400);
  let owned,error;
  try{const stat=fs.fstatSync(descriptor);owned={dev:stat.dev,ino:stat.ino};fs.writeFileSync(descriptor,bytes);fs.fsyncSync(descriptor);}
  catch(cause){error=cause;}
  try{fs.closeSync(descriptor);}catch(cause){if(!error)error=cause;}
  if(error){if(owned&&same(file,owned))fs.unlinkSync(file);throw error;}
  return owned;
}
function publishImmutableDirectory({directory,files,receipt_name,receipt_bytes,fail}){
  if(!path.isAbsolute(directory)||fs.existsSync(directory)||!files||!Buffer.isBuffer(receipt_bytes)
    ||path.basename(receipt_name)!==receipt_name||Object.hasOwn(files,receipt_name))fail('OUTPUT_INVALID');
  const parent=path.dirname(directory);
  if(!fs.existsSync(parent)||fs.lstatSync(parent).isSymbolicLink()||!fs.lstatSync(parent).isDirectory()
    ||fs.realpathSync(parent)!==parent)fail('OUTPUT_INVALID');
  const names=Object.keys(files).sort();
  if(names.some(name=>path.basename(name)!==name||!Buffer.isBuffer(files[name])))fail('OUTPUT_INVALID');
  const stage=fs.mkdtempSync(path.join(parent,`.${path.basename(directory)}.stage-`));
  try{
    for(const name of names)writeExclusive(path.join(stage,name),files[name]);
    writeExclusive(path.join(stage,receipt_name),receipt_bytes);fs.chmodSync(stage,0o500);
    let ownedDirectory,ownedFiles=[];
    try{
      fs.mkdirSync(directory,{mode:0o700});ownedDirectory=node(directory);
      for(const name of names){const target=path.join(directory,name);ownedFiles.push([target,writeExclusive(target,fs.readFileSync(path.join(stage,name)))]);}
      const receiptFile=path.join(directory,receipt_name);
      ownedFiles.push([receiptFile,writeExclusive(receiptFile,fs.readFileSync(path.join(stage,receipt_name)))]);
      fs.chmodSync(directory,0o500);
    }catch(error){if(ownedDirectory)removeOwned(directory,ownedFiles,ownedDirectory);throw error;}
  }finally{if(fs.existsSync(stage)){fs.chmodSync(stage,0o700);fs.rmSync(stage,{recursive:true,force:true});}}
}
function readCommittedImmutableDirectory({directory,names,receipt_name,verify,fail}){
  if(!path.isAbsolute(directory)||!fs.existsSync(directory)||fs.lstatSync(directory).isSymbolicLink()
    ||!fs.lstatSync(directory).isDirectory()||fs.realpathSync(directory)!==directory)fail('COMMITTED_OUTPUT_INVALID');
  const expected=[...names,receipt_name].sort(),actual=fs.readdirSync(directory).sort();
  if(actual.length!==expected.length||actual.some((name,index)=>name!==expected[index]))fail('COMMITTED_OUTPUT_INVALID');
  const bytes={};
  for(const name of actual){const file=path.join(directory,name);
    if(fs.lstatSync(file).isSymbolicLink()||!fs.lstatSync(file).isFile()||fs.realpathSync(file)!==file)fail('COMMITTED_OUTPUT_INVALID');
    bytes[name]=fs.readFileSync(file);
  }
  return verify(bytes);
}
module.exports={publishImmutableDirectory,readCommittedImmutableDirectory};
