/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
  // lib/query-nl/registry.js and lib/server/phrasebook-data.js load these at
  // runtime via a dynamic (non-webpack) require keyed off process.cwd(), so
  // Next's automatic output file tracing never sees the dependency and drops
  // db/seeds/vocab/*.json from the deployed serverless bundle (confirmed live
  // on Vercel: "ENOENT ... /var/task/db/seeds/vocab/action_types.json" on
  // /storylines). Additive-only include, does not change any runtime path.
  experimental: {
    outputFileTracingIncludes: {
      '/**': ['db/seeds/vocab/**'],
    },
  },
};
