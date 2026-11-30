import { seedAccessStatus } from '../../../lib/research/seed-access';
import { hasNativeReview } from '../../../lib/research/native-review-route';

export async function getServerSideProps({ req, res, params, query }) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (await seedAccessStatus(req) !== 200) return { notFound: true };
  const deal = params.id;
  if (!hasNativeReview(deal)) return { notFound: true };
  const target = new URLSearchParams({deal, section: 'agreement'});
  for (const key of ['view','claim','fact','card','evidence','family','component']) {
    if (typeof query[key] === 'string') target.set(key === 'fact' ? 'claim' : key,query[key]);
  }
  return {redirect: {destination: '/research/seed?' + target, permanent: false}};
}
export default function AgreementRedirect() { return null; }

AgreementRedirect.noLayout = true;
