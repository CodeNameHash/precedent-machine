import { hasPartialAgreement, PartialAgreement, ReportedAgreementTerms } from './PartialAgreement';
import LegacyV1Precedents from './LegacyV1Precedents';
import PublishedPrecedent from './PublishedPrecedent';
import Link from 'next/link';
import { headings, legalGroup, legalRows, termName, wording } from '../../lib/research/legal-terms';
import styles from './AgreementTerms.module.css';

const publishedSections = {
  agreement: [['consideration-hero', 'Consideration'], ['structure-mechanics', 'Merger structure']],
  protections: [['nosol-noshop', 'No-shop'], ['termination-rights', 'Termination rights'], ['termination-fees', 'Termination fees']],
  regulatory: [['antitrust-regulatory', 'Antitrust']],
  closing: [['conditions', 'Closing conditions'], ['conditions-b', 'Material adverse effect']],
};

export function LegalTerms({active, rows, deal, selected, onRead, onShowStoryEvidence}) {
  if (hasPartialAgreement(deal, rows)) return <PartialAgreement {...{active,rows,deal,selected,onRead}}/>;
  if (!deal.precedent) return <ReportedAgreementTerms {...{active,rows,deal,selected,onRead}}/>;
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
    {reading && deal.precedent?.publishedCount > 0 && <PublishedPrecedent/>}
    {(reading || active === 'agreement') && <>
      {(terms.some(wording) || !deal.precedent) && <p className={styles.coverage}>{terms.some(wording)
        ? 'Draft readings cover selected clauses. Open a term to inspect its quotation and citation.'
        : deal.hasAgreement ? 'The filed agreement is available. No draft clause readings are recorded.' : 'No draft clause readings or locally indexed agreement are available for this deal.'}</p>}
      {deal.hasAgreement && <Link href={{pathname:'/research/agreement',query:{deal:deal.id}}}>Read the filed agreement →</Link>}
    </>}
    {deal.precedent?.publishedCount > 0 && publishedSections[active] && <nav aria-label="Published provision families" className={styles.familyLinks}>
      {publishedSections[active].map(([section,label]) => <Link key={section} prefetch={false}
        href={'/research/apogee#provision-section-' + section}>{label} provisions →</Link>)}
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
