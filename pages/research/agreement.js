import {seedAccessStatus} from '../../lib/research/seed-access';
import {readerQuery} from '../../lib/research/agreement-reader';

export async function getServerSideProps({req,res,query}) {
  res.setHeader('Cache-Control','private, no-store');
  if (await seedAccessStatus(req) !== 200 || !readerQuery(query)) return {notFound:true};
  const params = new URLSearchParams({deal:query.deal,section:'sources',document:'agreement'});
  for (const key of ['at','end','q']) if (typeof query[key]==='string') params.set(key==='q'?'documentQuery':key,query[key]);
  return {redirect:{destination:'/research/seed?'+params,permanent:false}};
}
export default function AgreementBookmark(){return null;}

AgreementBookmark.noLayout = true;
