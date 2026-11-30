import Link from 'next/link';
import { useState } from 'react';
import EvidenceDrawer from './EvidenceDrawer';
import { headings, legalGroup, legalRows, clauseAndReportedRows, termName, wording } from '../../lib/research/legal-terms';
import { displayValue } from '../../lib/research/seed-deal-financials';
import { safeExternal } from '../../lib/research/seed-deal-sections';
import styles from './PartialAgreement.module.css';

export const isAgreementReading = row => wording(row) || row.sourceId === 'precedent';
const citation = value => (value || '').replace(/\s*·\s*UTF-8 bytes [\d–-]+$/, '').trim();

export function hasPartialAgreement(deal, rows) {
  return !deal.precedent?.publishedCount && !deal.precedent?.legacyCount && deal.precedent?.coverage !== 'historical' &&
    rows.some(isAgreementReading);
}

function AgreementRow({ row, onRead, selected, related = [] }) {
  const sources = row.evidence.filter(entry => entry.quote);
  return <tr data-selected={selected?.id === row.id || undefined}>
    <th scope="row"><button type="button" onClick={() => onRead(row)} aria-expanded={selected?.id === row.id}>
      {termName(row)}<span>{sources.length ? 'See provision' : 'See record'} →</span>
    </button></th>
    <td><button className={styles.cell} type="button" onClick={() => onRead(row)} aria-label={'Read ' + termName(row)}>
      {row.value}
    </button>
      {related.length > 0 && <div className={styles.relatedChecks}>{related.map(source =>
        <button type="button" key={source.id} onClick={() => onRead(source)}>
          {sourceLabels[source.sourceId] || 'Recorded source'} · {termName(source)} · {displayValue(source)}
          {source.status === 'conflict' && ' · Conflicting values'} →
        </button>)}</div>}
    </td>
  </tr>;
}

const sourceLabels = { workbook:'Workbook', backup:'Database backup', independent:'Independent research' };

export function ReportedAgreementTerms({active, rows, deal, selected, onRead}) {
  const terms = legalRows(active, rows);
  return <div className={styles.workspace}>
    <header className={styles.lead}>
      <div><span className={styles.eyebrow}>Reported deal terms</span>
        <p>{terms.length ? 'No signed-agreement reading is recorded for this deal.' : 'No reported terms or agreement readings are recorded for this section.'}</p></div>
      {deal.hasAgreement && <Link prefetch={false} href={{pathname:'/research/seed',query:{section:'sources',document:'agreement',deal:deal.id}}}>Read filed agreement →</Link>}
    </header>
    {Object.entries(headings).map(([key,title]) => {
      const group = terms.filter(row => legalGroup(row) === key);
      if (!group.length) return null;
      return <section key={key} className={styles.group}>
        <h3>{title}<span>{group.length}</span></h3>
        <table aria-label={title}><thead><tr><th scope="col">Reported deal term</th><th scope="col">Reported value and source</th></tr></thead>
          <tbody>{group.map(row => <tr key={row.id} data-selected={selected?.id === row.id || undefined}>
            <th scope="row"><button type="button" onClick={() => onRead(row)} aria-expanded={selected?.id === row.id}>
              {termName(row)}<span>See source →</span>
            </button></th>
            <td><button type="button" className={styles.cell} onClick={() => onRead(row)}>
              {displayValue(row)}<small className={styles.reportedSource} title={row.sourceName || undefined}>
                {sourceLabels[row.sourceId] || row.sourceName || 'Source unrecorded'}{row.status === 'conflict' && ' · Conflicting values'}
              </small>
            </button></td>
          </tr>)}</tbody></table>
      </section>;
    })}
  </div>;
}

function ReportedCheck({row,onRead,selected}) {
  return <div><dt>{termName(row)}</dt><dd><button type="button" aria-pressed={selected?.id === row.id} onClick={() => onRead(row)}>
    {displayValue(row)} <small>{sourceLabels[row.sourceId] || row.sourceName || 'Recorded source'}{row.status === 'conflict' && ' · Conflicting values'} →</small>
  </button></dd></div>;
}

export function NativeTermSupplement({active = 'legal-summary',rows,selected,onRead}) {
  const supplied = legalRows(active,rows).filter(row => !isAgreementReading(row));
  if (!supplied.length) return null;
  const surfaced = supplied.filter(row => row.status === 'conflict' || /% of equity value|announcement to .*\(days\)/i.test(row.label));
  return <section className={styles.nativeChecks} aria-label="Supplied term checks">
    <h3>Supplied term checks</h3>
    {surfaced.length > 0 && <dl className={styles.checks}>{surfaced.map(row=><ReportedCheck key={row.id} {...{row,onRead,selected}}/>)}</dl>}
    <label>Source records
      <select value="" onChange={event => {const row=supplied.find(item=>String(item.id)===event.target.value);if(row)onRead(row);}}>
        <option value="">Inspect a reported term ({supplied.length})</option>
        {supplied.map(row=><option key={row.id} value={row.id}>{termName(row)} · {sourceLabels[row.sourceId] || row.sourceName || 'Recorded source'}</option>)}
      </select>
    </label>
  </section>;
}

export function PartialAgreement({active, rows, deal, selected, onRead}) {
  const available = legalRows(active,rows);
  return <div className={styles.workspace} id="original-precedent-analysis">
    <header className={styles.lead}>
      <span className={styles.eyebrow}>{deal.precedent ? 'Selected agreement analysis' : 'Draft agreement readings'}</span>
      {deal.hasAgreement && <Link prefetch={false} href={{pathname:'/research/seed',query:{section:'sources',document:'agreement',deal:deal.id}}}>Read filed agreement →</Link>}
    </header>
    {Object.entries(headings).map(([key,title]) => {
      const group=available.filter(row=>legalGroup(row)===key);
      if (!group.length) return null;
      const {clauses,paired,remaining}=clauseAndReportedRows(group);
      return <section key={key} id={'provision-section-' + key} className={styles.group}>
        <h3>{title}</h3>
        {clauses.length > 0 && <table aria-label={title}><thead><tr><th scope="col">Provision</th><th scope="col">Agreement outcome</th></tr></thead>
          <tbody>{clauses.map(row => <AgreementRow key={row.id} related={paired.get(row.id)} {...{row,onRead,selected}}/>)}</tbody>
        </table>}
        {remaining.length > 0 && <details className={styles.supplied} open={!clauses.length || remaining.some(row=>row.status === 'conflict')}>
          <summary>Reported terms <span>{remaining.length}</span></summary>
          <dl>{remaining.map(row=><ReportedCheck key={row.id} {...{row,onRead,selected}}/>)}</dl>
        </details>}
      </section>;
    })}
    {!available.length && <p className={styles.muted}>No clause reading or reported term is recorded for this family.</p>}
  </div>;
}

export function PartialAgreementEvidence({row,dealId,onClose,fieldUrl}) {
  const sources = row.evidence || [];
  const [index,setIndex] = useState(0);
  const [copyStatus,setCopyStatus] = useState('');
  const source = sources[index];
  const url = source && safeExternal(source.url);
  const legalSource = citation(source?.location);
  const isOriginal = row.sourceId === 'precedent';
  return <EvidenceDrawer title="Agreement evidence" onClose={onClose}><article className={styles.evidence}>
    <span className={styles.eyebrow}>{isOriginal ? 'Selected agreement analysis' : 'Draft clause reading'}</span>
    <h3>{termName(row)}</h3>
    <p className={styles.outcome}>{row.value}</p>
    {source && <section aria-label="Selected agreement passage">
      <div className={styles.sourceHead}><h4>Agreement wording</h4><span>{index + 1} of {sources.length}</span></div>
      {sources.length > 1 && <label className={styles.picker}>Filing passage
        <select value={index} onChange={e=>setIndex(Number(e.target.value))}>
          {sources.map((entry,i) => <option key={i} value={i}>{citation(entry.location) || entry.label || 'Source ' + (i + 1)}</option>)}
        </select></label>}
      <div className={styles.locator}>{legalSource || source.label}</div>
      {source.quote && <blockquote>{source.quote}</blockquote>}
      {source.note && <details><summary>Source note</summary><p>{source.note}</p></details>}
      <div className={styles.sourceLinks}>
        {Number.isSafeInteger(source.clauseOffset) && <Link prefetch={false} href={{pathname:'/research/seed',query:{section:'sources',document:'agreement',deal:dealId,at:source.clauseOffset}}}>Open highlighted clause →</Link>}
        {url && <a href={url} target="_blank" rel="noopener noreferrer">Open filing →</a>}
      </div>
    </section>}
    {!source && <p className={styles.muted}>No citation is attached to this reading.</p>}
    <details className={styles.origin}><summary>Reading record</summary>
      <p>{row.sourceName || row.sourceId}{row.location && <><br/>{row.location}</>}</p>
      {row.origin && <p>{row.origin}</p>}
      {!row.dossierOnly && <Link prefetch={false} href={{pathname:'/research/seed',query:{view:'fields',field:row.sourceLabel || row.label}}}>Find this field across deals →</Link>}
    </details>
    <button type="button" className={styles.copy} onClick={async () => {
      try { await navigator.clipboard.writeText(fieldUrl()); setCopyStatus('Link copied'); }
      catch { setCopyStatus('Copy the address from your browser.'); }
    }}>Copy reading link</button>
    {copyStatus && <span role="status" className={styles.copied}>{copyStatus}</span>}
  </article></EvidenceDrawer>;
}
