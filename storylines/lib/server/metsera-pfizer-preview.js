'use strict';
const {page,createHandler}=require('./lawyer-reading-e739-archive');
const API='/api/storylines/metsera-pfizer-preview';
const archiveConfig=Object.freeze({
  relative:'.extract-runs/metsera-pfizer-preview-20260914',
  revision:'86279ff10eaccaa57d9062510a41d48878052768814b66eb5d6d67850a8e582a',
  capture_sha256:'b6c491fed3a8f3da4b9fd40023719fd0d8f9b25e8be0310008335248f6cc5542'
});
function renderHtml(){return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Corpus - Metsera / Pfizer</title><link rel="stylesheet" href="'+API+'?asset=css"></head><body style="margin:0"><div id="archive-root"></div><script src="'+API+'?asset=js" defer></script></body></html>';}
const servePage=(context,options={})=>page(context,{...options,archiveConfig,renderHtml});
const handler=(options={})=>createHandler({...options,archiveConfig});
module.exports={API,archiveConfig,renderHtml,servePage,handler};
