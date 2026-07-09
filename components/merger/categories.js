// Event-category taxonomy for the Precedent IQ timeline (ported verbatim from
// merger-trace-flow src/data/dealData.js — the exported deal objects use the
// same keys via lib/export/deal-object.js eventCategory()).

export const categories = {
  bid: { label: "Bid", color: "#0A2D6B", major: true },
  exclusivity: { label: "Exclusivity", color: "#121212", major: true },
  board: { label: "Board", color: "#1f5fae", major: false },
  document: { label: "Document", color: "#6e6e6e", major: false },
  conflict: { label: "Conflict", color: "#0f6b5f", major: false },
  other: { label: "Other", color: "#9a9a9a", major: false },
};
