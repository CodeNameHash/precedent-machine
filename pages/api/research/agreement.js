import { seedAccessStatus } from '../../../lib/research/seed-access';
import { resolveSeedDatabase } from '../../../lib/research/seed-database';
import { readAgreement, readerQuery } from '../../../lib/research/agreement-reader';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  const access=await seedAccessStatus(req);
  if(access!==200) return res.status(access).json({error:'Access denied'});
  if(req.method!=='GET') {res.setHeader('Allow','GET');return res.status(405).end();}
  const query=readerQuery(req.query);
  if(!query) return res.status(400).json({error:'Invalid filing selection'});
  try {
    const path=await resolveSeedDatabase();
    const record=path && readAgreement(path,query);
    if(!record) return res.status(404).json({error:'Filing or passage unavailable'});
    return res.json(record);
  } catch { return res.status(503).json({error:'Filing temporarily unavailable'}); }
}
