'use strict';
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
const {LawyerEventBody}=require('../../components/storylines/LawyerEventBody');
const {cardWords}=require('../../lib/storylines/lawyer-reading-draft');
const styles=new Proxy({},{get:(_,key)=>String(key)});
function measure(preview){
 const events=preview.draft.events.map(event=>{
  const presentation=preview.presentation?.events?.[event.id];
  const markup=renderToStaticMarkup(React.createElement(LawyerEventBody,{card:event.card,presentation,eventId:event.id,styles}));
  const $=cheerio.load(markup);$('svg').remove();
  const chunks=[];
  const visit=node=>{if(node.type==='text')chunks.push(node.data);else (node.children||[]).forEach(visit);};
  visit($('body')[0]);
  const text=chunks.join(' ').replace(/\s+/g,' ').trim();
  return {event_id:event.id,kind:event.card.kind,stored_card_words:cardWords(event.card),
   rendered_text_words:text?text.split(/\s+/).length:0};
 });
 return {reading_revision:preview.revision,event_count:events.length,
  stored_card_words:events.reduce((n,e)=>n+e.stored_card_words,0),
  rendered_text_words:events.reduce((n,e)=>n+e.rendered_text_words,0),events,
  scope:'STATIC_CARD_TEXT_EXCLUDING_DATES_AND_NAVIGATION_NOT_BROWSER_LAYOUT'};
}
module.exports={measure};
