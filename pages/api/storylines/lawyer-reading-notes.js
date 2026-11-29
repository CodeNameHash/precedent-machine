const path=require('node:path');
const {createDraftNoteStore,knownDraftEvent,localNoteRequest}=require('../../../storylines/lib/server/lawyer-reading-notes');

export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  if(!localNoteRequest(req))return res.status(404).json({error:'Unavailable'});
  if(!['GET','PUT'].includes(req.method))return res.status(405).json({error:'Method not allowed'});
  const input=req.method==='GET'?req.query:req.body;
  if(!input||typeof input!=='object')return res.status(400).json({error:'Invalid request'});
  const {revision,eventId}=input;
  const fixture=input.fixture==='1';
  const source=input.source===undefined?'historical':input.source;
  if(!['historical','shared'].includes(source)||(source==='shared'&&fixture))return res.status(400).json({error:'Invalid request'});
  try {
    if(!await knownDraftEvent({revision,eventId,fixture,source}))return res.status(404).json({error:'Unknown draft event'});
    const store=createDraftNoteStore(source==='shared'
      ?path.join(require('../../../storylines/lib/root').storylinesRoot(),'.extract-runs/combined-product-metsera-20260913/lawyer-reading-notes')
      :path.join(require('../../../storylines/lib/root').storylinesRoot(),'.extract-runs/lawyer-reading-20260913',fixture?'test-notes':'notes'));
    const result=req.method==='GET'?await store.load({revision,eventId}):await store.save({revision,eventId,text:input.text,version:input.version});
    return res.status(result.conflict?409:200).json(result);
  } catch(error) {
    return res.status(error.message==='NOTE_INVALID'||error.message==='NOTE_ID_INVALID'?400:500).json({error:'Comment could not be saved or loaded. Your draft text has not been replaced.'});
  }
}
export const config={api:{bodyParser:{sizeLimit:'128kb'}}};
