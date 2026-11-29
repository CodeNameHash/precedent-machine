'use strict';

const grammar=new Set('a an and are as at be been being between by for from had has have he her his in into is it its mr ms dr of on or respective she that the their them they this to was were with regarding relating about'.split(' '));
const procedural=new Set('certain each itself later member members representative representatives various'.split(' '));
const forms={
  discussed:'discuss',discusses:'discuss',discussions:'discuss',discussion:'discuss',
  delivered:'deliver',delivers:'deliver',delivery:'deliver',
  sent:'deliver',send:'deliver',sends:'deliver',sending:'deliver',
  declined:'decline',declines:'decline',declining:'decline',
  negotiated:'negotiate',negotiates:'negotiate',negotiating:'negotiate',negotiations:'negotiate',
  continued:'continue',continues:'continue',continuing:'continue',
  executed:'execute',executes:'execute',execution:'execute',
  provided:'give',provides:'give',gave:'give',gives:'give',
  announced:'announce',announces:'announce',announcement:'announce',
  notified:'notify',notifies:'notify',notification:'notify',
  contacted:'contact',contacts:'contact',
  updated:'update',updates:'update',
  added:'add',adds:'add',adding:'add',
  reviewed:'review',reviews:'review',reviewing:'review',
  received:'receive',receives:'receive',
  requested:'request',requests:'request',
  shared:'share',shares:'share',
  ended:'end',ends:'end',ceased:'end',cease:'end',discontinued:'end',
  met:'meet',meets:'meet',meeting:'meet',
  held:'hold',holds:'hold',
  told:'tell',tells:'tell',
  became:'become',becomes:'become',
  periodically:'periodic',regularly:'regular',
  businesses:'business',parties:'party',companies:'company',analyses:'analysis',
  possible:'potential',possibility:'potential'
};
const months='January|February|March|April|May|June|July|August|September|October|November|December';
const calendar=new RegExp('\\b(?:'+months.replace('May','May(?=\\s+\\d)')+')(?:\\s+\\d{1,2},?)?(?:\\s+(?:19|20)\\d{2})?\\b','g');

function comparableWords(text,title) {
  let value=String(text||'');
  value=value.replace(/^\s*(?:parties|participants)\s*:\s*/i,'');
  const transactionParties=/strategic transaction between ([A-Z][\w’'-]*(?: [A-Z][\w’'-]*)*) and ([A-Z][\w’'-]*(?: [A-Z][\w’'-]*)*)(?=[.,;]|$)/g;
  if(/strategic transaction/i.test(title))value=value.replace(transactionParties,
    (phrase,left,right)=>{
      const namedLeft=title.includes(left),namedRight=title.includes(right);
      return namedLeft&&namedRight?'strategic transaction':phrase;
    });
  value=value.replace(calendar,' ').replace(/[’']/g,'').toLowerCase();
  // These expansions only describe the same act of discussing a transaction.
  if(/strategic transaction/i.test(title))value=value
    .replace(/their respective businesses and the possibility of a strategic transaction between [a-z][\w’'-]*(?: [a-z][\w’'-]*)* and [a-z][\w’'-]*(?: [a-z][\w’'-]*)*/g,'a strategic transaction')
    .replace(/their respective businesses and the possibility of a strategic transaction/g,'a strategic transaction');
  value=value.replace(/\b(?:on the |later on the )?morning of\b/g,' ')
    .replace(/\b(?:mutual )?non[- ]disclosure agreement\b/g,'nda')
    .replace(/\bmutual nda\b/g,'nda')
    .replace(/\b(?:met|meet) to discuss\b/g,'discuss')
    .replace(/\bmanagement teams?\b/g,'management')
    .replace(/\bdue diligence (?:investigation|sessions?)\b/g,'diligence')
    .replace(/\bdue diligence\b/g,'diligence')
    .replace(/\b(?:final )?versions? of\b/g,match=>match.startsWith('final')?'final ':'')
    .replace(/\bmerger (?:agreement )?draft\b/g,'merger draft')
    .replace(/\bmet with (?=.+\bdiscuss)/g,'');
  if(/\bdiligence\b/i.test(title))value=value
    .replace(/\b(?:met|meet|conduct|conducted)\b/g,'')
    .replace(/\b(?:relating to )?([a-z]+)s business\b/g,'$1');
  if(/disclosure schedule/i.test(title))value=value
    .replace(/\bto the merger agreement\b/g,'')
    .replace(/\b(revised|final) draft\b/g,'$1');
  if(/\bdeclines?[.!]?$/i.test(title))value=value
    .replace(/^further (?:discussions|participation) declined[.!]?$/i,'decline');
  if(/\b(?:end|ends|ended|cease|ceased|discontinued)\b.*\bdiscussions?\b/i.test(title))value=value
    .replace(/\bfurther (?=discussions?\b)/g,'');
  if(/\bupdates?\b.*\bboard\b/i.test(title))value=value
    .replace(/\bregarding preceding events\b/g,'');
  if(/\bstandstill\b/i.test(title))value=value
    .replace(/\bstandstill provision\b/g,'standstill');
  if(/\bdraft|\bdocument|\bagreement|\bschedule|\brequest list/i.test(title))value=value
    .replace(/\b(?:shared|shares|share|circulated|circulates|circulate|provided|provides|provide)\b/g,'deliver');
  return (value.match(/[a-z0-9]+(?:\.[0-9]+)?|[$%]/g)||[])
    .filter(word=>!grammar.has(word)&&!procedural.has(word))
    .map(word=>forms[word]||(/(?:ss|sis|us)$/.test(word)?word:word.replace(/s$/,''))||word);
}

function sentences(text) {
  return String(text||'').replace(/\b(?:Mr|Mrs|Ms|Dr|Prof)\.|\b(?:[A-Z]\.)+/g,
    value=>value.replace(/\./g,'\uE000'))
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map(value=>value.replace(/\uE000/g,'.').trim()).filter(Boolean);
}

function sameDirection(title,sentence) {
  if(!/\b(?:deliver|send|request|notify|give|tell|offer|propose|pay)\b/.test(comparableWords(title,title).join(' ')))return true;
  const names=value=>[...new Set((value.match(/\b[A-Z][a-zA-Z’'-]*(?:\s+(?:\d+|[A-Z](?![a-z])))?\b/g)||[])
    .filter(word=>!new RegExp('^(?:'+months+'|The|In|On|Later|Following|Mr|Ms|Dr|Board|Merger|Agreement)$').test(word)))];
  const titleNames=names(title),bodyNames=names(sentence);
  return titleNames.filter(name=>bodyNames.includes(name)).join('|')===bodyNames.filter(name=>titleNames.includes(name)).join('|');
}

function sameQualifications(titleWords,words) {
  const material=new Set(['not','no','never','without','only','unless','subject','conditional','conditionally',
    'may','might','could','would','will','should','must','shall']);
  const qualifiers=values=>[...new Set(values.filter(word=>material.has(word)))].sort().join('|');
  const amounts=values=>values.filter(word=>/^\d/.test(word)).join('|');
  return qualifiers(titleWords)===qualifiers(words)&&(!amounts(words)||amounts(titleWords)===amounts(words));
}

function informativePoints(card) {
  if(Array.isArray(card.display_points))return card.display_points;
  const titleWords=comparableWords(card.title,card.title),title=new Set(titleWords);
  return (card.points||[]).flatMap(point=>{
    const remaining=sentences(point.text).filter(sentence=>{
      const words=comparableWords(sentence,card.title);
      return words.length>0&&(!words.every(word=>title.has(word))||!sameDirection(card.title,sentence)
        ||!sameQualifications(titleWords,words));
    });
    if(!remaining.length)return [];
    const text=remaining.join(' ');
    return [text===point.text?point:{...point,text}];
  });
}

module.exports={informativePoints};
