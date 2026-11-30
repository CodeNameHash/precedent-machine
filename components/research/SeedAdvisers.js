import styles from './SeedAdvisers.module.css';

const sides = ['Target', 'Buyer'];
const roles = [['bank', 'Financial advisers'], ['counsel', 'Legal counsel']];

function SourceButton({ row, selected, onRead, children, label }) {
  return <button type="button" className={styles.source} onClick={() => onRead(row)}
    aria-label={'Inspect source for ' + label} aria-pressed={selected?.id === row.id}>
    <span>{children}</span><span aria-hidden="true" className={styles.arrow}>›</span>
  </button>;
}

export default function SeedAdvisers({ rows, deal, selected, onRead }) {
  const roleLabels = sides.flatMap(side => roles.map(([role]) => side + ' ' + role));
  const fees = rows.filter(row => row.adviserFee);
  const notes = rows.filter(row => !roleLabels.includes(row.label) && !row.adviserFee);
  const action = { selected, onRead };
  return <div className={styles.root}>
    <table className={styles.matrix}>
      <caption>Advisers by party</caption>
      <thead><tr><th scope="col">Role</th>{sides.map(side => <th scope="col" key={side}>
        <span className={styles.side}>{side}</span>{deal?.[side.toLowerCase()] || side}
      </th>)}</tr></thead>
      <tbody>{roles.map(([role, title]) => <tr key={role}>
        <th scope="row">{title}</th>
        {sides.map(side => {
          const records = rows.filter(row => row.label === side + ' ' + role);
          return <td key={side}>{records.length ? records.map(row =>
            <SourceButton key={row.id} row={row} {...action} label={row.label}>
              {row.value.split(';').map((firm, index) => <span className={styles.firm} key={index}>{firm.trim()}</span>)}
              {row.status === 'conflict' && <small>Conflicting sources</small>}
            </SourceButton>) : <span className={styles.empty}>Not recorded</span>}</td>;
        })}
      </tr>)}</tbody>
    </table>
    {notes.map(row => <section key={row.id}><h3>{row.label}</h3>
      <SourceButton row={row} {...action} label={row.label}>{row.value}</SourceButton></section>)}
    <section className={styles.fees}><h3>Financial adviser fees</h3>
      {fees.length ? fees.map(row => <SourceButton key={row.id} row={row} {...action} label={row.label}>
        <span className={styles.side}>{row.adviserFee.side}</span>
        <strong>{row.adviserFee.firm}</strong><span className={styles.terms}>{row.value}</span>
      </SourceButton>) : <p className={styles.empty}>No financial adviser fee is recorded for this transaction.</p>}
    </section>
  </div>;
}
