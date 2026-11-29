import Head from 'next/head';
import {CombinedReadingSearch} from '../../../../storylines/components/storylines/CombinedReadingSearch';
import sharedStyles from '../../../../storylines/components/storylines/prototype/EventConcepts.module.css';
import searchStyles from '../../../../storylines/components/storylines/CombinedReadingSearch.module.css';
import { storylinesRoot } from '../../../../storylines/lib/root.js';

export default function CombinedSearchPage({metadata}) {
  return <><Head><title>Search · Metsera / Pfizer</title><meta name="robots" content="noindex,nofollow"/></Head>
    <CombinedReadingSearch metadata={metadata} styles={{...sharedStyles,...searchStyles}}/>
  </>;
}
export async function getServerSideProps({req,res,query}) {
  if(process.env.NODE_ENV==='production')return {notFound:true};
  const {localSearchRequest,loadLocalSearchSelection,sameReading,metadata}=await import('../../../../storylines/lib/server/combined-reading-search');
  if(!localSearchRequest(req,process.env.NODE_ENV,false))return {notFound:true};
  res.setHeader('Cache-Control','private, no-store');
  try {
    const {prepared,preview}=await loadLocalSearchSelection(Object.hasOwn(query,'revision')?query.revision:null);
    const revision=sameReading(prepared.index,preview)?preview.revision:null;
    const {localMeaningMetadata}=await import('../../../../storylines/lib/server/local-combined-meaning-answer');
    const savedMeaningExample=Object.hasOwn(query,'revision')?localMeaningMetadata(revision,prepared.index.index_id):null;
    let savedQuestion=null,savedQuestions=[];
    const {createQuestionJobs}=await import('../../../../storylines/lib/server/combined-question-jobs');
    const path=await import('node:path');
    const jobs=savedMeaningExample?createQuestionJobs({directory:path.join(storylinesRoot(),'.extract-runs/combined-question-jobs')}):null;
    if(jobs)savedQuestions=jobs.list({index_id:prepared.index.index_id,reading_revision:revision});
    if(Object.hasOwn(query,'question_job')){
      if(!savedMeaningExample||typeof query.question_job!=='string'||!/^combined-question-job:[a-f0-9]{64}$/.test(query.question_job))return {notFound:true};
      savedQuestion=jobs.read({job_id:query.question_job,index_id:prepared.index.index_id,reading_revision:revision});
    }
    return {props:{metadata:{...metadata(prepared),readingRevision:revision,localRevision:revision,savedQuestions,...(savedMeaningExample?{savedMeaningExample}:{}),...(savedQuestion?{savedQuestion}:{})}}};
  }
  catch{return {notFound:true};}
}
