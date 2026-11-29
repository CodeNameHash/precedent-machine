import Head from 'next/head';
import Link from 'next/link';
import {LawyerReadingAccount} from '../../../../storylines/components/storylines/LawyerReadingAccount';
import {VIEW_NAMES} from '../../../../storylines/lib/storylines/lawyer-reading-views';
import {GeneratedReadingNotice} from '../../../../storylines/components/storylines/GeneratedReadingNotice';
import styles from '../../../../storylines/components/storylines/prototype/EventConcepts.module.css';
import detailStyles from '../../../../storylines/components/storylines/LawyerEventDetails.module.css';

export default function LawyerTimeline({draft,sourceUnits,revision,fixture,issues,viewSelections,viewIssues,
  sourceMode='historical',view='timeline',initialEventId=null,demand=null,previewStatus=null}) {
  const dealName=fixture?'Example Company / Bidder':'Metsera / Pfizer';
  const title=VIEW_NAMES[view]||'Timeline';
  return <><Head><title>{`${title} · ${dealName}`}</title></Head>
    {draft&&previewStatus&&<GeneratedReadingNotice status={previewStatus}/>}
    {draft?<LawyerReadingAccount key={`${revision}:${demand?.preview_id||''}:${view}`} persistNotes {...{draft,sourceUnits,revision,dealName,styles,
      fixture,sourceMode,view,initialEventId,viewSelections,viewIssues,demand,detailStyles}}/>:
      <div className={styles.root}>
        <aside className={styles.navigation}><div className={styles.dealName}>{dealName}</div><div className={styles.currentNav}>Timeline</div></aside>
        <main className={styles.main}><h1>Timeline</h1><p>The full structured draft is not ready to review.</p>
          <p>The approved design sample remains available. This page will not substitute test content for the deal.</p>
          <Link href="/storylines/admin/prototype/lawyer-reading?variant=B">Open approved design sample</Link>
          {issues.length>0&&<details><summary>Draft file issues</summary><ul>{issues.map((issue,index)=><li key={index}>{issue.path}: {issue.message}</li>)}</ul></details>}
        </main>
      </div>}
  </>;
}

export async function getServerSideProps(context) {
  const {getLawyerReadingPageProps}=await import('../../../../storylines/lib/server/lawyer-reading-page');
  return getLawyerReadingPageProps(context);
}
