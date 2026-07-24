// WP-V5-018b + 018c (steps 17-18) — the deal page: masthead/banner, tracks
// chart, action inspector, TrustStrip. Server-rendered only (getServerSideProps
// + lib/server/deal-page-data.js's loadDealPage) — no client data library, no
// chart dependency, no client-side fetch; the click/focus -> inspector path
// is CSS :target (styles/deal-page.css), zero extra client JS. Builds on the
// WP-V5-017 shell (Shell/AppHeader/ViewModeContext) and IV.5 fidelity
// primitives (TypedNumber/CitationChip/TrustStrip) without forking them.

import Shell from '../../../components/chrome/Shell';
import EmptyState from '../../../components/chrome/EmptyState';
import { TrustStrip } from '../../../components/chrome/fidelity/TrustStrip';
import DealBannerConnected from '../../../components/storylines/deal/DealBannerConnected';
import { TracksChart } from '../../../components/storylines/deal/TracksChart';
import { ActionList } from '../../../components/storylines/deal/ActionList';
import { ActionInspector } from '../../../components/storylines/deal/ActionInspector';
import { loadDealPage } from '../../../lib/server/deal-page-data';

export async function getServerSideProps({ params, query }) {
  const dealId = params.dealId;
  const page = Number.parseInt(query.page, 10) > 0 ? Number.parseInt(query.page, 10) : 1;

  let result;
  try {
    result = await loadDealPage(dealId, { page });
  } catch (err) {
    return { props: { dealId, error: err.message || String(err) } };
  }

  if (!result.found) {
    return { props: { dealId, found: false } };
  }

  // Map instances (tracksVm.trackById) are an internal convenience for
  // future components on this page, not part of the render contract for
  // TracksChart — and not JSON-serializable, so they're stripped before
  // crossing the getServerSideProps -> props boundary.
  const { trackById, ...tracksVm } = result.tracksVm;

  return {
    props: {
      dealId,
      found: true,
      bannerVm: result.bannerVm,
      tracksVm,
      coverage: result.coverage,
      inspectorVms: result.inspectorVms,
      actionList: result.actionList,
      counts: result.counts,
    },
  };
}

export default function DealPage({ dealId, found, error, bannerVm, tracksVm, coverage, inspectorVms, actionList, counts }) {
  if (error) {
    return (
      <Shell title={dealId}>
        <h1 className="mtx-page-title">{dealId}</h1>
        <EmptyState
          title="Deal page could not load"
          reason="server_read_error"
          detail={error}
        />
      </Shell>
    );
  }

  if (!found) {
    return (
      <Shell title={dealId}>
        <h1 className="mtx-page-title">{dealId}</h1>
        <EmptyState
          title="No deal_local row for this id"
          reason="deal_not_in_deals_local"
          detail="This route exists but no deals_local row resolves to it — the deal id is wrong, or the deal has not been mapped onto this surface yet. No data renders here rather than inventing a deal (IV.5 rule 2)."
        />
      </Shell>
    );
  }

  return (
    <Shell title={bannerVm.deal.target || dealId}>
      <h1 className="mtx-page-title">
        {bannerVm.deal.target} / {bannerVm.deal.acquirer}
      </h1>

      <DealBannerConnected vm={bannerVm} />

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">Tracks</p>
        <TracksChart vm={tracksVm} />
      </section>

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">Actions ({counts.boundaryActions} track-boundary + paginated)</p>
        <ActionList dealId={dealId} actionVms={actionList.vms} page={actionList.page} pageSize={actionList.pageSize} total={actionList.total} />
      </section>

      <section className="mtx-deal-page-section">
        <p className="mtx-deal-page-section-title">Trust</p>
        <TrustStrip coverage={coverage} />
      </section>

      {/* Inspector panels for every action referenced on this page render
          here, once each (deduped upstream), revealed via CSS :target. */}
      <div className="mtx-action-inspectors">
        {inspectorVms.map((vm) => (
          <ActionInspector vm={vm} key={vm.id} />
        ))}
      </div>
    </Shell>
  );
}
