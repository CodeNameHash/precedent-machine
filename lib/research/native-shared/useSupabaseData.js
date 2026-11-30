import { useState, useEffect, useCallback } from 'react';

function useFetch(url, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const refetch = useCallback(() => {
    if (!url) return;
    setLoading(true);
    setError(null);
    fetch(url)
      .then(async (r) => {
        // E4 (2026-07-19 pre-demo audit): this used to resolve r.json() and
        // hand it straight to setData() regardless of HTTP status — fetch()
        // only rejects on a network failure, never on a 4xx/5xx response, so
        // a 404 (e.g. /api/deals?id=<unknown-uuid>) landed here as SUCCESS
        // with data = { error: "..." }. Every useDeal()/useProvision()/etc.
        // caller reads data?.deal ?? null, so that shape silently produced
        // deal: null with loading: false and error: null — indistinguishable
        // from "still loading" to a caller that only checks `loading` before
        // `error`, which is exactly why pages/review/[id].js's unknown-deal
        // case rendered empty chrome forever instead of a not-found state.
        const body = await r.json().catch(() => null);
        if (!r.ok) {
          const message = (body && body.error) || `HTTP ${r.status}`;
          throw new Error(message);
        }
        return body;
      })
      .then((d) => { setData(d); setLoading(false); })
      .catch((e) => { setData(null); setError(e); setLoading(false); });
  }, [url]);

  useEffect(() => { refetch(); }, [refetch, ...deps]);

  return { data, loading, error, refetch };
}

export function useDeals() {
  const { data, loading, error, refetch } = useFetch('/api/deals');
  return { deals: data?.deals || [], loading, error, refetch };
}

// Q3 (perf quick-wins): `view` is additive — pass { view: 'header' } to hit
// the slim /api/deals?id=<id>&view=header response (no
// full_text/classified_sections/extraction_runs) for masthead-only reads.
// Omit it (the default, used by every other caller) to keep the unchanged
// full-metadata response that EditPanel/admin flows depend on.
export function useDeal(id, options = {}) {
  const view = options && options.view;
  const url = options.url || (id ? `/api/deals?id=${id}${view ? `&view=${encodeURIComponent(view)}` : ''}` : null);
  const { data, loading, error, refetch } = useFetch(url);
  return { deal: data?.deal || data?.deals?.[0] || null, loading, error, refetch };
}

export function useProvisions(filters = {}) {
  // If any filter key was provided but resolved to null/undefined, skip the fetch
  // entirely. Otherwise an in-flight render with filters.deal_id=undefined would
  // fall through to /api/provisions (no filter) and return ALL provisions.
  const filterKeys = Object.keys(filters);
  const unresolved = filterKeys.some(k => filters[k] === undefined || filters[k] === null || filters[k] === '');
  const params = new URLSearchParams();
  if (filters.deal_id) params.set('deal_id', filters.deal_id);
  if (filters.type) params.set('type', filters.type);
  const qs = params.toString();
  const url = unresolved ? null : `/api/provisions${qs ? `?${qs}` : ''}`;
  const { data, loading, error, refetch } = useFetch(url, [qs]);
  return { provisions: data?.provisions || [], loading, error, refetch };
}

export function useProvision(id) {
  const { data, loading, error, refetch } = useFetch(id ? `/api/provisions?id=${id}` : null);
  return { provision: data?.provision || data?.provisions?.[0] || null, loading, error, refetch };
}

export function useAnnotations(provisionId) {
  const url = provisionId ? `/api/annotations?provision_id=${provisionId}` : null;
  const { data, loading, error, refetch } = useFetch(url);
  return { annotations: data?.annotations || [], loading, error, refetch };
}

export function useComments(annotationId) {
  const url = annotationId ? `/api/comments?annotation_id=${annotationId}` : null;
  const { data, loading, error, refetch } = useFetch(url);
  return { comments: data?.comments || [], loading, error, refetch };
}

export function useUsers() {
  const { data, loading, error, refetch } = useFetch('/api/users');
  return { users: data?.users || [], loading, error, refetch };
}

export function useSignoffs(entityType, entityId) {
  const url = entityType && entityId ? `/api/signoffs?entity_type=${entityType}&entity_id=${entityId}` : null;
  const { data, loading, error, refetch } = useFetch(url);
  return { signoffs: data?.signoffs || [], loading, error, refetch };
}
