import Link from 'next/link';
import {hasPartialAgreement, PartialAgreement, ReportedAgreementTerms, NativeTermSupplement} from './PartialAgreement';

export {NativeTermSupplement};

export function LegalTerms({active, rows, deal, selected, onRead}) {
  const props = {active,rows,deal,selected,onRead};
  if (hasPartialAgreement(deal,rows)) return <PartialAgreement {...props}/>;
  if (!deal.precedent) return <ReportedAgreementTerms {...props}/>;
  // Native readers own the complete agreement. Preserve a direct path if this
  // component is used without the record's native agreement mount.
  const href = deal.precedent.publishedCount ? '/research/apogee' : '/research/review/' + encodeURIComponent(deal.id);
  return <><Link href={href}>Open agreement analysis →</Link><NativeTermSupplement {...props}/></>;
}
