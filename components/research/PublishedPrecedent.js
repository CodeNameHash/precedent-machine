import Link from 'next/link';
import styles from './AgreementTerms.module.css';

export default function PublishedPrecedent() {
  return <section className={styles.release} aria-label="Published agreement analysis">
    <h3>Published agreement analysis</h3>
    <Link prefetch={false} href="/research/apogee">Open the Corpus provision tables and source evidence →</Link>
  </section>;
}
