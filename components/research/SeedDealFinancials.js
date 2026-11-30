import { financialView, displayValue } from '../../lib/research/seed-deal-financials';
import styles from './SeedDealFinancials.module.css';

const labels = {
  'Price per share ($)': 'Reported price per share',
  'Equity value ($M)': 'Equity value',
  'Enterprise value ($M)': 'Enterprise value',
  'Break fee ($M)': 'Break fee',
  'Reverse fee ($M)': 'Reverse fee',
  CVR: 'Contingent value right',
};

function SourceValue({ row, selected, onRead, children }) {
  if (!row) return <span className={styles.absent}>Not recorded</span>;
  return <button type="button" className={styles.value} aria-label={`Read evidence for ${labels[row.label] || row.label}: ${row.value}`}
    aria-pressed={selected?.id === row.id} onClick={() => onRead(row)}>
    {children || displayValue(row)}{row.status === 'conflict' && <small>Conflicting sources</small>}
  </button>;
}

export default function SeedDealFinancials({ active, all, selected, onRead }) {
  const { consideration, metrics, groups } = financialView(all, active);
  const actions = { selected, onRead };
  return <div className={styles.financials}>
    <dl className={styles.figures}>{metrics.map(({ label, row }) =>
      <div key={label}><dt>{labels[label] || label}</dt><dd><SourceValue row={row} {...actions}/></dd></div>
    )}</dl>
    <section className={styles.terms}><h3>Consideration</h3>
      {consideration ? <><p>{consideration.value}</p>
        <SourceValue row={consideration} {...actions}>Read consideration source →</SourceValue></> : <p>No consideration terms recorded.</p>}
    </section>
    {groups.map(({ title, rows }) => <section key={title} className={styles.group}>
      <h3>{title}</h3><dl>{rows.map(row => <div key={row.id}>
        <dt>{labels[row.label] || row.label}</dt><dd><SourceValue row={row} {...actions}/></dd>
      </div>)}</dl>
    </section>)}
  </div>;
}
