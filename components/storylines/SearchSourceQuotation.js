'use strict';
const React=require('react');
const {sourceExcerpt}=require('../../lib/storylines/search-excerpt');
const {searchTerms,wordingPattern,normal}=require('../../lib/storylines/search-wording');
const h=React.createElement;

function SearchSourceQuotation({text='',fullText=text,query='',styles:s}) {
  const quoteId=React.useId();
  const [expansion,setExpansion]=React.useState(null),[copied,setCopied]=React.useState(false);
  const complete=normal(fullText).includes(normal(text))?fullText:text;
  const expanded=expansion===complete;
  const excerpt=React.useMemo(()=>sourceExcerpt(text,query),[text,query]);
  const canExpand=excerpt.truncated||complete!==text;
  const shown=expanded?complete:excerpt.text;
  const terms=searchTerms(query);
  const parts=terms.length?shown.split(new RegExp(wordingPattern(terms),'giu')):[shown];
  async function copy(){
    try{await navigator.clipboard.writeText(complete);setCopied(true);}catch{setCopied(false);}
  }
  return h('div',{className:s.quotation},
    h('blockquote',{id:quoteId,'data-source-view':expanded?'full':'snippet'},
      !expanded&&excerpt.start>0&&h('span',{'aria-label':'Earlier text omitted'},'… '),
      parts.map((part,index)=>index%2?h('mark',{key:index},part):part),
      !expanded&&excerpt.end<text.length&&h('span',{'aria-label':'Later text omitted'},' …')),
    h('div',{className:s.quotationActions},
      canExpand&&h('button',{type:'button','aria-expanded':expanded,'aria-controls':quoteId,
        onClick:()=>setExpansion(expanded?null:complete)},expanded?'Show less':'Show full paragraph'),
      (!canExpand||expanded)&&h('button',{type:'button',onClick:copy},copied?'Copied':'Copy paragraph')));
}
module.exports=SearchSourceQuotation;
