/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // A source file becomes an externally reachable route only through a live entry.
  // The mixed-industry application is retained for future releases.
  pageExtensions: ['live.js'],
  experimental: {
    outputFileTracingIncludes: {
      '/research/review/*': ['./lib/research/private/native-v1/*.json.gz'],
      '/api/research/review/*': ['./lib/research/private/native-v1/*.json.gz','./lib/research/private/apogee-release.json.gz'],
      '/api/research/deal-search': ['./lib/research/private/native-v1/*.json.gz','./lib/research/private/apogee-release.json.gz','./lib/research/private/storylines/*.json.gz','./lib/research/private/storyline-search/*.json.gz'],
      '/research/storyline': ['./lib/research/private/storylines/*-page.json.gz'],
      '/api/research/storyline': ['./lib/research/private/storylines/*.json.gz','./lib/research/private/storyline-search/*.json.gz'],
      '/research/storyline-search': ['./lib/research/private/storyline-search/*.json.gz'],
      '/api/research/storyline-search': ['./lib/research/private/storyline-search/*.json.gz'],
      '/research/companies': ['./lib/research/private/storyline-terms.json.gz','./lib/research/private/apogee-release.json.gz'],
      '/research/companies/*': ['./lib/research/private/storyline-terms.json.gz','./lib/research/private/apogee-release.json.gz'],
      '/research/terms': ['./lib/research/private/native-v1/*.json.gz','./lib/research/private/storyline-terms.json.gz','./lib/research/private/apogee-release.json.gz'],
      '/storylines/terms/*': ['./lib/research/private/storyline-terms.json.gz','./lib/research/private/apogee-release.json.gz'],
      '/research/process-search': ['./lib/research/private/apogee-release.json.gz','./lib/research/private/storyline-search/*.json.gz','./lib/research/private/storyline-terms.json.gz'],
      '/research/apogee': ['./lib/research/private/apogee-release.json.gz'],
      '/api/research/agreement': ['./lib/research/private/apogee-release.json.gz'],
      '/research/agreement': ['./lib/research/private/apogee-release.json.gz'],
      '/api/research/published-agreement': ['./lib/research/private/apogee-release.json.gz'],
      '/api/admin/review-queue': [
        './docs/review-queue/*.json',
      ],
      '/api/admin/review-queue/[id]/resolve': [
        './docs/review-queue/*.json',
        './HANDOFF.md',
      ],
      // NOTE: this used to also force-include the QXO termination-fee excerpt
      // for '/api/review/[id]/cards' (production incident, 2026-08-05: the
      // route read that .txt at REQUEST time via a runtime-assembled path,
      // which Next's tracer could not see). That entry was confirmed correctly
      // written and STILL failed to fix the route in production. The real fix
      // was to stop reading a file at request time at all -- see
      // lib/canonical-v2/termination-fee-serving-source.js's QXO_EXCERPTS_TEXT,
      // which now reaches the excerpt through an ordinary literal require() of
      // a generated module instead. No outputFileTracingIncludes entry is
      // needed for that route any more.
    },
  },
  async redirects() {
    return [
      { source: '/newhome', destination: '/', permanent: true },
      { source: '/newhome/library', destination: '/library', permanent: true },
      { source: '/newhome/query/:kind/:id', destination: '/query/:kind/:id', permanent: true },
      // pages/deals/index.js (legacy Tailwind deals index) is deleted —
      // DEALS-INDEX-SPEC-2026-07-18 item 0. `/` is the one canonical index.
      { source: '/deals', destination: '/', permanent: false },
    ];
  },
};

module.exports = nextConfig;
