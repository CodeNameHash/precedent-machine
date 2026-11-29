'use strict';
const React=require('react');
const styles=require('./ConsiderationWordBadge.module.css');
const {considerationBadgeParts}=require('../../lib/storylines/reviewed-consideration-badge');
function ConsiderationWord({original,rendered,badge,eventId,revision}){
  const parts=considerationBadgeParts({original,rendered,badge,eventId,revision});
  return parts?React.createElement(React.Fragment,null,parts.before,
    React.createElement('span',{className:styles.badge,'data-consideration-word':true},parts.word),parts.after):rendered.text;
}
module.exports={ConsiderationWord};
