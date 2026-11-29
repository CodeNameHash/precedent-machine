# Precedent Machine

Read the four live documents in `docs/core` before product work:

1. `PLAN.md`: pointer to the single executable product checklist.
2. `OPERATING-RULES.md`: controls that prevent product, data, legal or security failure.
3. `LEGAL-RULES.md`: substantive legal rules used by the active schema.
4. `CODEBASE-GUIDE.md`: current source-to-screen map.

Dated notes and material under `archive/` are evidence. They are not active instructions, except `docs/codex-program/notes/PRODUCT-LAUNCH-IMPLEMENTATION-PLAN-2026-09-04.md`. That named plan is the single executable checklist.

Do not create programme authorities, registrations, receipts, phase allowlists or new status documents. Run only the checks required by section 9 of `docs/codex-program/notes/PRODUCT-LAUNCH-IMPLEMENTATION-PLAN-2026-09-04.md`.

## Two modules, one application

The application serves two modules over one set of deals. Deal Terms is what
the merger agreement provides, and is everything the documents above describe.
Sale Process is how the deal was negotiated. It was a separate application,
Deal Storylines, and now lives in `storylines/`, with its pages under
`pages/storylines/` and its API routes under `pages/api/storylines/`.

`storylines/docs/INTEGRATION.md` records how the two are joined and the rules
that keep them joined. `storylines/` has its own `CLAUDE.md` and its own core
documents under `storylines/docs/core/`; they govern work inside it. The rules
most easily broken from this side:

- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are the Deal Terms database.
  Sale Process has a different one, under `STORYLINES_SUPABASE_*`.
- The masthead's sections come from `lib/product-sections.js`. Do not add a
  section link to one masthead by hand.
- Sale Process tests run from inside `storylines/`: `npm run storylines:test`.

