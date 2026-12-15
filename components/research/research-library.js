import React from 'react';
import { LibraryEdition, SALE_PROCESS_LIBRARY } from '../../storylines/components/storylines/CompanyProfiles';

// The Sale Process company library as the research release serves it: its
// own company pages, no Sale Process site links, and coverage worded as
// filing backgrounds and deal records.
export const RESEARCH_LIBRARY = Object.freeze({
  ...SALE_PROCESS_LIBRARY,
  companiesBase: '/research/companies',
  siteNavigation: false,
  navigationLabel: 'Company and deal navigation',
  statusLabels: Object.freeze({ ...SALE_PROCESS_LIBRARY.statusLabels,
    directory: 'Deal record available', ready: 'Filing background available' }),
  roleColumn: 'Company role',
  coverageColumn: 'Filing backgrounds',
  coverageUnavailableCount: false,
  directoryNotice: 'The company directory covers the public deal records and supplemental acquisition research. Bid counts require a registered process reading.',
  readingKind: 'registered',
});

export function ResearchLibrary({ children }) {
  return <LibraryEdition.Provider value={RESEARCH_LIBRARY}>{children}</LibraryEdition.Provider>;
}
