'use strict';

function dealParties(dealName='') {
  const [target='',buyer=''] = String(dealName).split('/').map(value=>value.trim());
  return {target:target||null,buyer:buyer||null};
}

function presentationPartyName(value,dealName,{boardAsEntity=true}={}) {
  if(typeof value!=='string'||!value.trim())return value;
  const clean=value.trim(),{target,buyer}=dealParties(dealName);
  const generic=clean.replace(/^the\s+/i,'').replace(/[’']s\s+/g,' ').trim();
  if(/^company(?: board| board of directors)?$/i.test(generic))return target||clean;
  if(/^(?:target|target board|board of directors|board)$/i.test(generic))return target||clean;
  if(/^(?:(?:an?\s+)?affiliate of parent|parent affiliate|parent|parent board|parent board of directors)$/i.test(generic))return buyer||clean;
  if(!boardAsEntity&&/\bboard(?: of directors)?$/i.test(clean))return clean;
  return clean;
}

function collapsePresentationParties(values,dealName) {
  return [...new Set((values||[]).map(value=>presentationPartyName(value,dealName)).filter(Boolean))];
}

module.exports={dealParties,presentationPartyName,collapsePresentationParties};
