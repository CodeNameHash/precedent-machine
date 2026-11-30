import Link from 'next/link';
import { useState } from 'react';
import ProvisionRail from './native/product/ProvisionRail';
import EvidenceDrawer from './EvidenceDrawer';
import { headings, legalGroup, reportedGroup, legalRows, termName, wording } from '../../lib/research/legal-terms';
import { displayValue } from '../../lib/research/seed-deal-financials';
import { safeExternal } from '../../lib/research/seed-deal-sections';
import styles from './PartialAgreement.module.css';

const economicLabels = ['Price per share ($)', 'Equity value ($M)', 'Premium to unaffected price'];
const economicTitles = ['Price per share', 'Equity value', 'Unaffected premium'];
export const isAgreementReading = row => wording(row) || row.sourceId === 'precedent';
const citation = value => (value || '').replace(/\s*·\s*UTF-8 bytes [\d–-]+$/, '').trim();
const allSections = active => active === 'agreement' || active === 'legal-summary';

export function hasPartialAgreement(deal, rows) {
  return !deal.precedent?.publishedCount && !deal.precedent?.legacyCount && deal.precedent?.coverage !== 'historical' &&
    rows.some(isAgreementReading);
}

function clauseGroups(rows) {
  return Object.entries(headings).map(([key, title]) => ({
    key, title, records: rows.filter(row => isAgreementReading(row) && legalGroup(row) === key),
  })).filter(group => group.records.length);
}

export function PartialAgreementRail({ rows, deal, onReturn }) {
  const sections = clauseGroups(rows).map(({key,title}) => ({section_key:key,title}));
  return <div className={styles.rail}>
    <ProvisionRail sections={sections} title={deal.target} topOffset={48}/>
    <nav className={styles.mobileRail} aria-label="Provision sections">
      <label>Provision family
        <select defaultValue="" onChange={event => {
          if (event.target.value) document.getElementById('provision-section-' + event.target.value)?.scrollIntoView({block:'start'});
        }}>
          <option value="">Jump to a section</option>
          {sections.map(section => <option key={section.section_key} value={section.section_key}>{section.title}</option>)}
        </select>
      </label>
    </nav>
    <button className={styles.overview} type="button" onClick={onReturn}>← Deal overview</button>
  </div>;
}

function AgreementRow({ row, onRead, selected }) {
  const sources = row.evidence.filter(entry => entry.quote);
  return <tr data-selected={selected?.id === row.id || undefined}>
    <th scope="row"><button type="button" onClick={() => onRead(row)} aria-expanded={selected?.id === row.id}>
      {termName(row)}<span>{sources.length ? 'See provision' : 'See record'} →</span>
    </button></th>
    <td><button className={styles.cell} type="button" onClick={() => onRead(row)} aria-label={'Read ' + termName(row)}>
      {row.value}
    </button></td>
  </tr>;
}

const sourceLabels = { workbook:'Workbook', backup:'Database backup', independent:'Independent research' };

export function ReportedAgreementTerms({active, rows, deal, selected, onRead}) {
  const terms = legalRows(active, rows);
  return <div className={styles.workspace}>
    <header className={styles.lead}>
      <div><span className={styles.eyebrow}>Reported deal terms</span>
        <p>{terms.length ? 'No signed-agreement reading is recorded for this deal.' : 'No reported terms or agreement readings are recorded for this section.'}</p></div>
      {deal.hasAgreement && <Link prefetch={false} href={{pathname:'/research/agreement',query:{deal:deal.id}}}>Read filed agreement →</Link>}
    </header>
    {Object.entries(headings).map(([key,title]) => {
      const group = terms.filter(row => reportedGroup(row) === key);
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

export function PartialAgreement({active, rows, deal, selected, onRead}) {
  const groups = clauseGroups(rows);
  const shown = groups.filter(group => allSections(active) || group.key === active);
  const excerpts = groups.flatMap(group => group.records);
  const supplied = rows.filter(row => !isAgreementReading(row) && legalGroup(row) && (allSections(active) || legalGroup(row) === active));
  const metrics = economicLabels.map((label, index) => ({row:rows.find(row => row.label === label),title:economicTitles[index]})).filter(item => item.row);
  return <div className={styles.workspace} id="original-precedent-analysis">
    <header className={styles.lead}>
      <div><span className={styles.eyebrow}>{deal.precedent ? 'Selected agreement analysis' : 'Draft agreement readings'}</span>
        <p>{excerpts.length} {excerpts.length === 1 ? 'provision' : 'provisions'} with a recorded reading</p></div>
      {deal.hasAgreement && <Link prefetch={false} href={{pathname:'/research/agreement',query:{deal:deal.id}}}>Read filed agreement →</Link>}
    </header>
    {allSections(active) && metrics.length > 0 && <dl className={styles.metrics} aria-label="Reported deal economics">
      {metrics.map(({row,title}) => <div key={row.id}><dt>{title}</dt><dd>
        <button type="button" onClick={() => onRead(row)}>{displayValue(row)}</button>
      </dd></div>)}
    </dl>}
    {shown.map(({key,title,records}) => <section key={key} id={'provision-section-' + key} className={styles.group}>
      <h3>{title}<span>{records.length}</span></h3>
      <table aria-label={title}><thead><tr><th scope="col">Provision</th><th scope="col">Agreement outcome</th></tr></thead>
        <tbody>{records.map(row => <AgreementRow key={row.id} {...{row,onRead,selected}}/>)}</tbody>
      </table>
    </section>)}
    {!shown.length && <p className={styles.muted}>No signed-agreement reading is recorded for this section.</p>}
    {supplied.length > 0 && <details className={styles.supplied} open={!shown.length}>
      <summary>Other recorded deal terms <span>{supplied.length}</span></summary>
      <dl>{supplied.map(row => <div key={row.id}><dt><button onClick={() => onRead(row)} type="button">{termName(row)}</button></dt>
        <dd><button onClick={() => onRead(row)} type="button">{displayValue(row)}</button></dd></div>)}</dl>
    </details>}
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
        {Number.isSafeInteger(source.clauseOffset) && <Link prefetch={false} href={{pathname:'/research/agreement',query:{deal:dealId,at:source.clauseOffset}}}>Open highlighted clause →</Link>}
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
