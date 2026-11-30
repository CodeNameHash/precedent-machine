'use strict';

const React=require('react');
const h=React.createElement;
const unsavedNotes=new Map();

function draftNoteKey(revision,eventId,sourceMode='historical') {
  return 'lawyer-reading-notes:'+(sourceMode==='shared'?'shared:':'')+revision+':'+eventId;
}

function DraftNoteEditor({revision,eventId,fixture=false,sourceMode='historical',
  endpoint='/api/storylines/lawyer-reading-notes',requestContext=null,
  registrationId=null,bindingId=null,storage='local'}) {
  const [text,setText]=React.useState('');
  const [version,setVersion]=React.useState(null);
  const [busy,setBusy]=React.useState(false);
  const [status,setStatus]=React.useState('Loading saved comment…');
  const [other,setOther]=React.useState(null);
  const value=React.useRef('');
  const key=draftNoteKey(revision,eventId,sourceMode);
  const scope=requestContext?{...requestContext,eventId}:
    {revision,eventId,fixture:fixture?'1':'0',source:sourceMode};
  const scopeKey=JSON.stringify(scope);
  const savedMessage=storage==='server'?'Saved for this event.':'Saved locally for this draft.';
  function responseNote(note) {
    if(!note||typeof note.text!=='string'||!Number.isInteger(note.version)||note.version<0
      ||(registrationId&&(note.registration_id!==registrationId||note.binding_id!==bindingId)))throw Error('Invalid response');
    return note;
  }
  React.useEffect(()=>{
    const controller=new AbortController();
    let cached=unsavedNotes.get(key)??null;
    try {cached=cached??sessionStorage.getItem(key);}catch {}
    if(cached!==null){value.current=cached;setText(cached);}
    fetch(endpoint+'?'+new URLSearchParams(scope),{
      headers:requestContext?{}:{'x-storylines-draft-note':'1'},credentials:'same-origin',signal:controller.signal}).then(async response=>{
        if(!response.ok)throw Error('Load failed');
        const note=responseNote(await response.json());
        value.current=cached??note.text;setText(value.current);setVersion(note.version);
        setStatus(cached!==null&&cached!==note.text?'Unsaved draft restored.':note.version?savedMessage:'No saved comment yet.');
      }).catch(error=>{if(error.name!=='AbortError')setStatus('Could not load the saved comment. Reopen Comments to try again.');});
    return()=>controller.abort();
  },[revision,eventId,fixture,sourceMode,endpoint,scopeKey,registrationId,bindingId,savedMessage]);
  function change(next) {
    value.current=next;setText(next);setStatus('Not saved yet.');
    unsavedNotes.set(key,next);
    try {sessionStorage.setItem(key,next);}catch {setStatus('Not saved yet. Save before closing this page.');}
  }
  async function save() {
    const submitted=value.current;setBusy(true);setStatus('Saving…');
    try {
      const response=await fetch(endpoint,{method:'PUT',credentials:'same-origin',
        headers:{'content-type':'application/json',...(requestContext?{}:{'x-storylines-draft-note':'1'})},body:JSON.stringify({...scope,text:submitted,version})});
      const result=responseNote(await response.json());
      if(response.status===409) {
        setOther(result.text);setVersion(result.version);
        setStatus('Another tab saved a newer comment, shown below. Your text is retained. Save again only to add your version.');return;
      }
      if(!response.ok)throw Error('Save failed');
      setVersion(result.version);setOther(null);
      if(value.current===submitted){
        if(unsavedNotes.get(key)===submitted)unsavedNotes.delete(key);
        try {if(sessionStorage.getItem(key)===submitted)sessionStorage.removeItem(key);}catch {}
        setStatus(savedMessage);
      }
      else setStatus('Earlier text saved. Your latest edits are not saved yet.');
    } catch {setStatus('Save failed. Your text is retained here. Try Save comment again.');}
    finally {setBusy(false);}
  }
  return h('div',null,h('label',null,'Comment on this event',h('textarea',{value:text,maxLength:20000,readOnly:version===null,onChange:event=>change(event.target.value)})),
    h('button',{type:'button',disabled:busy||version===null,onClick:save},busy?'Saving…':'Save comment'),
    h('p',{role:'status'},status),other!==null&&h('section',null,h('h3',null,'Newer saved comment'),h('blockquote',null,other||'(Empty comment)')),
    h('p',null,storage==='server'
      ?'Saved privately for this event and reading version. It does not change extracted facts or comments on older versions.'
      :'Saved on this machine for this exact draft. It does not change extracted facts or comments on older records.'));
}
module.exports={DraftNoteEditor,draftNoteKey};
