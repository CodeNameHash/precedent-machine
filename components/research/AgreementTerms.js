import LegacyV1Precedents from './LegacyV1Precedents';
import PublishedPrecedent from './PublishedPrecedent';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { headings, legalGroup, legalRows, termName, wording } from '../../lib/research/legal-terms';
import styles from './AgreementTerms.module.css';

const publishedFamilies = {
  agreement:[['CONSIDERATION','Consideration'],['MERGER_STRUCTURE_CLOSING','Merger structure']],
  protections:[['NO_SHOP','No-shop'],['TERMINATION','Termination rights'],['TERMINATION_FEE','Termination fees']],
  regulatory:[['ANTITRUST_REGULATORY','Antitrust']],
  closing:[['CLOSING_CONDITIONS','Closing conditions'],['CLOSING_CONDITIONS','Material adverse effect','material adverse effect']],
};

export function LegalTerms({active, rows, deal, selected, onRead, onShowStoryEvidence}) {
  const router = useRouter();
  const initialFamily = typeof router.query.family === 'string' ? router.query.family : '';
  const initialQuery = typeof router.query.publishedQuery === 'string' ? router.query.publishedQuery : '';
  const terms = legalRows(active, rows);
  const reading = active === 'legal-summary';
  const groups = reading || active === 'agreement' ? Object.entries(headings) : [[active, headings[active]]];
  const ordered = [...terms.filter(row => row.sourceId === 'precedent'), ...terms.filter(row => row.sourceId !== 'precedent')];
  return <div className={styles.terms}>
    {deal.precedent && (reading || active === 'agreement') && <header id="original-precedent-analysis">
      <h3>Original Precedent Machine analysis</h3>
      <p className={styles.coverage}>{deal.precedent.scope} {deal.precedent.coverage !== 'historical' && deal.precedent.count + ' selected source-linked terms.'}</p>
    </header>}
    {reading && deal.precedent?.legacyCount > 0 && <LegacyV1Precedents deal={deal} selected={selected} clearSelection={onShowStoryEvidence}/>}
    {reading && deal.precedent?.publishedCount > 0 && <PublishedPrecedent key={initialFamily + ':' + initialQuery} initialFamily={initialFamily} initialQuery={initialQuery} deal={deal} selected={selected} clearSelection={onShowStoryEvidence}/>}
    {(reading || active === 'agreement') && <>
      {(terms.some(wording) || !deal.precedent) && <p className={styles.coverage}>{terms.some(wording)
        ? 'Draft readings cover selected clauses. Open a term to inspect its quotation and citation.'
        : deal.hasAgreement ? 'The filed agreement is available. No draft clause readings are recorded.' : 'No draft clause readings or locally indexed agreement are available for this deal.'}</p>}
      {deal.hasAgreement && <Link href={{pathname:'/research/agreement',query:{deal:deal.id}}}>Read the filed agreement →</Link>}
    </>}
    {deal.precedent?.publishedCount > 0 && publishedFamilies[active] && <nav aria-label="Published provision families" className={styles.familyLinks}>
      {publishedFamilies[active].map(([family,label,publishedQuery])=><Link key={label} prefetch={false} shallow
        href={{pathname:'/research/seed',query:{deal:deal.id,section:'legal-summary',family,...(publishedQuery ? {publishedQuery} : {})},hash:'original-precedent-analysis'}}>
        {label} findings →</Link>)}
    </nav>}
    {groups.map(([key,title]) => {
      const group = ordered.filter(row => legalGroup(row) === key);
      if (!group.length) return null;
      return <section key={key}>{groups.length > 1 && <h3>{title}</h3>}
        {group.map(row => <button type="button" key={row.id} onClick={()=>onRead(row)}
          aria-expanded={selected?.id === row.id} className={styles.term}>
          <span className={styles.kind}>{row.sourceId === 'precedent' ? 'Original analysis · ' + row.location : wording(row) ? 'Draft clause reading' : row.sourceId === 'independent' ? 'Independent research' : 'Supplied deal term'}{row.status === 'conflict' && ' · Conflicting sources'}</span>
          <strong>{termName(row)}</strong><span className={styles.value}>{row.value}</span>
        </button>)}</section>;
    })}
    {!terms.length && active !== 'agreement' && <p className={styles.coverage}>No terms are recorded for this section.</p>}
  </div>;
}
