import Head from 'next/head';
import { useRouter } from 'next/router';
import ReviewWorkspace from '../../../components/product/ReviewWorkspace';
import ProvisionReview from '../../../components/product/ProvisionReview';
import { useUser } from '../../../lib/useUser';
import { useSessionUser } from '../../../lib/useSessionUser';
import { parseFocusSections } from '../../../lib/product/section-highlight';
import { briefForRun } from '../../../lib/product/review-briefs';
import { useEffect } from 'react';

// A run with a reviewer brief opens on the briefed provisions. `?focus=7.1,7.3`
// overrides the list; `?all=1` shows every section.
export function resolveFocus(query, brief) {
  if (query.all !== undefined) return [];
  const explicit = parseFocusSections(query.focus);
  if (explicit.length) return explicit;
  return (brief?.sections || []).map((item) => item.reference);
}

// The legacy workspace's "Show all sections" stays in the legacy workspace.
export function legacySectionsHref(id, focus) {
  return focus.length ? `/review/product/${id}?legacy=1&all=1` : null;
}

export default function ProductReviewPage() {
  useUser({ redirectTo: '/login' });
  const router = useRouter();
  const session = useSessionUser();
  useEffect(() => {
    if (!session.loading && !session.admin) router.replace('/');
  }, [router, session.admin, session.loading]);
  const id = Array.isArray(router.query.id) ? router.query.id[0] : router.query.id;
  const brief = id ? briefForRun(id) : null;
  const focus = id ? resolveFocus(router.query, brief) : [];
  const legacy = router.query.legacy === '1';
  return id ? (legacy
    ? <ReviewWorkspace key={id} runId={id} focus={focus} brief={brief} allSectionsHref={legacySectionsHref(id, focus)} />
    : <ProvisionReview key={id} runId={id} />) : null;
}
