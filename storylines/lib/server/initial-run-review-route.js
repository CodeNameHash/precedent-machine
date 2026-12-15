'use strict';

const {authenticateReviewer}=require('./phase1b-review-route');
const {createInitialRunReviewReader,isInitialRunReviewKey}=require('./initial-run-review');

function createInitialRunReviewHandler({env=process.env,readerFactory=createInitialRunReviewReader}={}) {
  return async function handler(req,res) {
    res.setHeader('Cache-Control','private, no-store, max-age=0');
    res.setHeader('Pragma','no-cache');res.setHeader('Vary','Authorization');
    if(env.VERCEL_ENV||env.NODE_ENV!=='development')return res.status(404).json({error:'not_found'});
    try{authenticateReviewer(req,env);}catch{
      res.setHeader('WWW-Authenticate','Basic realm="Deal Storylines review", charset="UTF-8"');
      return res.status(401).json({error:'unauthorised'});
    }
    if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'method_not_allowed'});}
    const query=req.query||{},keys=Object.keys(query);
    if(!isInitialRunReviewKey(query.evaluation)||keys.some(key=>!['evaluation','cursor','evidence_span_id'].includes(key))
      ||(query.cursor!==undefined&&query.evidence_span_id!==undefined)
      ||(query.cursor!==undefined&&(typeof query.cursor!=='string'||!/^ordinary-analysis-draft-page-cursor:[a-f0-9]{64}$/.test(query.cursor)))
      ||(query.evidence_span_id!==undefined&&(typeof query.evidence_span_id!=='string'||!/^evidence-span:[a-f0-9]{64}$/.test(query.evidence_span_id)))) {
      return res.status(400).json({error:'invalid_request'});
    }
    try{return res.status(200).json(await readerFactory().read({key:query.evaluation,
      cursor:query.cursor??null,evidence_span_id:query.evidence_span_id??null}));}
    catch{return res.status(503).json({error:'saved_initial_run_unavailable'});}
  };
}
module.exports={createInitialRunReviewHandler};
