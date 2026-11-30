'use strict';

function ndaSummaryDisplay(value) {
  const text=typeof value==='string'?value.trim():'';
  const stated=Boolean(text&&/\bstand[- ]?stills?\b/i.test(text));
  return {stated,label:stated||!text?'Standstill':'Recorded detail',text:text||'Not stated',
    standstill:stated?text:'Not stated in this summary',other:!stated&&text?text:null};
}

module.exports={ndaSummaryDisplay};
