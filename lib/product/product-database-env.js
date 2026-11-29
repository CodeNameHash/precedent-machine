'use strict';

// Which database the product uses, read from the environment in one place
// (work package 53, plan finding (291): the V2 tables live in their own
// Supabase project while the V1 corpus pages keep theirs). The product's own
// variables win; without them the product falls back to the deployment's
// server URL and then its public URL, and to the server service-role key.
//
// Every product reader of these variables comes here: the product client
// (lib/supabase.js getProductSupabase), the released index, the run and
// ablation routes that hand the database to the worker sandbox, and the
// health route that reports which project the product talks to. CommonJS so
// both ES-module and CommonJS callers load it alike.

function productDatabaseUrl(env = process.env) {
  return env.PRODUCT_SUPABASE_URL || env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || null;
}

function productServiceRoleKey(env = process.env) {
  return env.PRODUCT_SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY || null;
}

// Private snapshot retrieval requires a deliberately configured product pair.
function explicitProductDatabase(env = process.env) {
  return { url: env.PRODUCT_SUPABASE_URL || null, key: env.PRODUCT_SUPABASE_SERVICE_ROLE_KEY || null };
}

module.exports = { productDatabaseUrl, productServiceRoleKey, explicitProductDatabase };
